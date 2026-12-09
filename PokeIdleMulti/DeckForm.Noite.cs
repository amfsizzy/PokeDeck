using System.Runtime.InteropServices;

namespace PokeIdleMulti;

/// <summary>
/// O diário do deck e o resumo da noite (<see cref="Noite"/>), e a BANDEJA do Windows: o X pode mandar o deck para lá,
/// farmando, com o mínimo de custo (janelas escondidas, HUD parada), sem parar o jogo, as lives, os baús e os resgates.
/// </summary>
internal sealed partial class DeckForm
{
    private Noite _noite = new(null);
    private NotifyIcon? _tray;
    private bool _inTray, _exiting;
    private int _noiteNonce, _wakesLast = -1;
    private object? _noiteState;
    private DateTime _noiteStateAt;
    private readonly Dictionary<string, double> _ptsLast = new();

    // ---------- Início ----------

    private void InitNoite()
    {
        _noite = new Noite(_selfTest ? null : Path.Combine(_root, "noite.log"));
        _redeemLog.Added += OnRedeemLine;
    }

    /// <summary>Uma linha nova do registro dos resgates (qualquer thread): bônus resgatado e baú vão para o diário.</summary>
    private void OnRedeemLine(int account, LiveSite site, string text)
    {
        if (text.Contains(": resgatou "))
            _noite.Add("bonus", $"{_config.AccountNames[account]} · {site}", text);
        else if (System.Text.RegularExpressions.Regex.Match(text, @"^(.+?): pegou o baú \(\+(\d+)") is { Success: true } chest)
            _noite.Add("bau", chest.Groups[1].Value, "", double.Parse(chest.Groups[2].Value));
    }

    // ---------- A cada 5 s e a cada minuto ----------

    /// <summary>A cada 5 s: soma o tempo farmando e o tempo com o deck em uso, e a RAM do minuto.</summary>
    private void NoiteTick()
    {
        if (_selfTest)
            return;
        bool farming = _panes.Any(p => !p.Off);
        bool inUse = !_inTray && Atencao.InUse();
        _noite.Tick(DateTime.Now, farming, inUse, Usage.Sum(p => p.Bytes) / 1048576.0);
        if (AppPaths.CdpPort > 0)
            TestTrayCommand();
    }

    /// <summary>A cada minuto: os pontos que subiram em cada canal aberto, e quantas vezes o player leve abriu.</summary>
    private void NoiteSample()
    {
        if (_selfTest)
            return;
        for (int i = 0; i < Accounts; i++)
        {
            if (_lives[i] is not LivesWindow window)
                continue;
            foreach (var site in new[] { LiveSite.Twitch, LiveSite.Kick })
            {
                var redeemer = site == LiveSite.Twitch ? _redeemTwitch[i] : _redeemKick[i];
                foreach (var (channel, _, _) in window.Playback(site).ToList())
                {
                    string balance = redeemer.Balance(channel);
                    if (balance.Length == 0 || !double.TryParse(balance.Split(' ')[0].Split('/')[0], out double now))
                        continue;
                    string key = $"{i}|{site}|{channel}";
                    if (_ptsLast.TryGetValue(key, out double before) && now > before)
                        _noite.Add("pts", site.ToString(), "", now - before);
                    _ptsLast[key] = now;
                }
            }
        }
        int wakes = _lives.OfType<LivesWindow>().Sum(w => w.Wakes);
        if (_wakesLast >= 0 && wakes > _wakesLast)
            _noite.Add("ev", b: $"player leve abriu {wakes - _wakesLast}×");
        _wakesLast = wakes;
        _noiteState = null;
    }

    // ---------- O resumo na HUD ----------

    /// <summary>O estado do resumo e do gráfico de RAM para a página (refeito a cada 20 s no máximo).</summary>
    private object BuildNoiteState()
    {
        var now = DateTime.Now;
        if (_noiteState is not null && (now - _noiteStateAt).TotalSeconds < 20)
            return _noiteState;
        var recs = _noite.Snapshot();
        var resumo = Noite.Build(recs, _noite.Since(now), now);
        long Ms(DateTime d) => new DateTimeOffset(d).ToUnixTimeMilliseconds();
        _noiteStateAt = now;
        return _noiteState = new
        {
            nonce = _noiteNonce,
            lines = Noite.Linhas(resumo),
            semUso = Math.Round(resumo.SemUsoSeg),
            chart = Noite.Serie(recs, now).Select(s => new[] { Ms(s.At), s.Mb }).ToList(),
            marks = Noite.Marcas(recs, now).Select(m => new object[] { Ms(m.At), m.Mb, m.Evento }).ToList(),
            events = Noite.Eventos(recs, now).Select(m => new object[] { Ms(m.At), m.Mb, m.Evento }).ToList(),
            tray = _config.TrayClose,
        };
    }

    /// <summary>Abre o resumo na HUD (ao abrir o app, ao voltar da bandeja).</summary>
    private void ShowNoite()
    {
        _noiteNonce++;
        _noiteState = null;
        PushHud(true);
        PostHud(new { t = "open", id = "noite" });
    }

    /// <summary>As linhas do resumo para o assistente (só leitura) e para os testes.</summary>
    internal List<string> NoiteLinhas()
    {
        var now = DateTime.Now;
        return Noite.Linhas(Noite.Build(_noite.Snapshot(), _noite.Since(now), now));
    }

    // ---------- Bandeja ----------

    /// <summary>
    /// O X: com "bandeja" (ou "perguntar" e a pessoa escolhendo a bandeja) o deck some da tela e fica na bandeja do Windows,
    /// farmando. Retorna verdadeiro se o fechamento foi trocado por isso.
    /// </summary>
    private bool InterceptClose(FormClosingEventArgs e)
    {
        if (_exiting || _selfTest || e.CloseReason != CloseReason.UserClosing)
            return false;
        string mode = _config.TrayClose;
        if (mode == "")
        {
            int pick = DeckBox.ChooseRemember(this, "Ao fechar o deck, quer mandá-lo para a bandeja do Windows (ele continua farmando, " +
                "gastando menos) ou desligar as contas e sair de vez?\n\nSe marcar a caixinha, a escolha fica lembrada. Dá para voltar a perguntar no menu ⋯.",
                "PokeDeck", "Ir pra bandeja", "Desligar contas e sair", "Não perguntar de novo", out bool remember);
            if (pick == 0)
            {
                e.Cancel = true;
                return true;
            }
            mode = pick == 1 ? "tray" : "exit";
            if (remember)
            {
                _config.TrayClose = mode;
                SaveConfig();
            }
        }
        if (mode != "tray")
            return false;
        e.Cancel = true;
        GoTray();
        return true;
    }

    private void EnsureTray()
    {
        if (_tray is not null)
            return;
        var menu = new ContextMenuStrip();
        menu.Items.Add("Abrir", null, (_, _) => LeaveTray(false));
        menu.Items.Add("Resumo", null, (_, _) => LeaveTray(true));
        menu.Items.Add("Desligar contas e sair", null, (_, _) => { _exiting = true; Close(); });
        _tray = new NotifyIcon { Icon = Theme.AppIcon, Text = "PokeDeck (farmando)", ContextMenuStrip = menu };
        _tray.MouseClick += (_, ev) => { if (ev.Button == MouseButtons.Left) LeaveTray(false); };
    }

    /// <summary>
    /// Vai para a bandeja: a janela some (o WebView2 de cada conta e o da HUD ficam invisíveis, o navegador para de
    /// desenhar), a HUD é suspensa e para de receber estado. O jogo NÃO é suspenso: continua rodando (socket, caça, baús,
    /// lives e resgates seguem), só não é pintado na tela.
    /// </summary>
    internal void GoTray()
    {
        if (_inTray)
            return;
        EnsureTray();
        _inTray = true;
        _noite.Flush();
        _noite.Add("ev", b: "deck foi para a bandeja");
        SaveWindowBounds();
        SaveConfig();
        Hide();
        _tray!.Visible = true;
        TrayToast.Popup("PokeDeck na bandeja", "Continua farmando. Clique aqui para abrir.", () => LeaveTray(false));
        if (_hud?.CoreWebView2 is { } core)
            _ = SuspendHudAsync(core);
    }

    private static async Task SuspendHudAsync(Microsoft.Web.WebView2.Core.CoreWebView2 core)
    {
        try
        {
            await core.TrySuspendAsync();
        }
        catch (Exception e) when (e is InvalidOperationException or COMException or ObjectDisposedException)
        {
            // Não suspendeu: a HUD só fica parada por não receber estado.
        }
    }

    /// <summary>Volta da bandeja (com <paramref name="summary"/>: já com o resumo aberto).</summary>
    internal void LeaveTray(bool summary)
    {
        if (!_inTray)
            return;
        _inTray = false;
        TrayToast.Clear();
        _hud?.CoreWebView2?.Resume();
        Show();
        if (WindowState == FormWindowState.Minimized)
            WindowState = FormWindowState.Normal;
        Activate();
        _noite.Add("ev", b: "deck voltou da bandeja");
        if (_tray is not null)
            _tray.Visible = false;
        PushHud(true);
        if (summary || Noite.Build(_noite.Snapshot(), _noite.Since(DateTime.Now), DateTime.Now).SemUsoSeg >= 300)
            ShowNoite();
    }

    /// <summary>Só nos testes (porta de depuração): o arquivo tray.cmd na pasta do deck manda "tray" ou "open" (e é apagado).</summary>
    private void TestTrayCommand()
    {
        string file = Path.Combine(_root, "tray.cmd");
        if (!File.Exists(file))
            return;
        string cmd;
        try
        {
            cmd = File.ReadAllText(file).Trim();
            File.Delete(file);
        }
        catch (IOException)
        {
            return;
        }
        if (cmd == "tray")
            GoTray();
        else if (cmd == "open")
            LeaveTray(true);
    }

    private void DisposeTray()
    {
        _noite.Flush();
        TrayToast.Clear();
        if (_tray is null)
            return;
        _tray.Visible = false;
        _tray.Dispose();
        _tray = null;
    }
}

/// <summary>Se alguém está mexendo no deck agora: o deck é a janela da frente e o mouse ou o teclado foram usados há pouco.</summary>
internal static class Atencao
{
    [StructLayout(LayoutKind.Sequential)]
    private struct LastInput { public uint Size; public uint Time; }

    [DllImport("user32.dll")] private static extern bool GetLastInputInfo(ref LastInput info);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);

    /// <summary>Segundos desde o último mouse ou teclado no Windows (todo o sistema).</summary>
    public static double IdleSeconds()
    {
        var info = new LastInput { Size = (uint)Marshal.SizeOf<LastInput>() };
        return GetLastInputInfo(ref info) ? unchecked((uint)Environment.TickCount - info.Time) / 1000.0 : double.MaxValue;
    }

    public static bool InUse(double withinSeconds = 120)
    {
        var front = GetForegroundWindow();
        if (front == IntPtr.Zero)
            return false;
        GetWindowThreadProcessId(front, out uint pid);
        return pid == (uint)Environment.ProcessId && IdleSeconds() < withinSeconds;
    }
}
