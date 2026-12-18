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
    private bool _inTray, _exiting, _askingClose;
    private FormWindowState _lastShownState = FormWindowState.Normal, _trayState = FormWindowState.Normal;
    private int _noiteNonce, _wakesLast = -1;
    private DateTime? _noiteVoltou;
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
            _noite.Add("bau", site.ToString(), "", double.Parse(chest.Groups[2].Value)); // a plataforma, nunca o nome do canal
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
        var noite = Noite.ResumoDaNoite(recs, now, NoiteRegras(), _noiteVoltou);
        var resumo = noite ?? Noite.Build(recs, _noite.Since(now), now);
        long Ms(DateTime d) => new DateTimeOffset(d).ToUnixTimeMilliseconds();
        _noiteStateAt = now;
        return _noiteState = new
        {
            nonce = _noiteNonce,
            lines = Noite.Linhas(resumo),
            night = noite is null ? null : NoiteParaHud(noite),
            semUso = Math.Round(resumo.SemUsoSeg),
            chart = Noite.Serie(recs, now).Select(s => new[] { Ms(s.At), s.Mb }).ToList(),
            marks = Noite.Marcas(recs, now).Select(m => new object[] { Ms(m.At), m.Mb, m.Evento }).ToList(),
            events = Noite.Eventos(recs, now).Select(m => new object[] { Ms(m.At), m.Mb, m.Evento }).ToList(),
            tray = _config.TrayClose,
        };
    }

    /// <summary>As regras da noite do deck.json (valores absurdos voltam ao padrão).</summary>
    internal Noite.Regras NoiteRegras()
    {
        var padrao = new Noite.Regras();
        return new Noite.Regras(
            _config.NoiteHoraInicio is >= 0 and <= 23 ? _config.NoiteHoraInicio : padrao.HoraInicio,
            _config.NoiteInatividadeMin is >= 1 and <= 600 ? _config.NoiteInatividadeMin : padrao.InatividadeMin,
            _config.NoiteMinimoHoras is >= 0 and <= 24 ? _config.NoiteMinimoHoras : padrao.MinimoHoras,
            _config.NoiteJanelaHoras is >= 1 and <= 23 ? _config.NoiteJanelaHoras : padrao.JanelaHoras);
    }

    /// <summary>A noite que vale mostrar sozinha agora: a que terminou e ainda não foi vista (null = não mostrar nada).</summary>
    internal Noite.Resumo? NoiteParaMostrar(DateTime now) => Noite.ResumoDaNoite(_noite.Snapshot(), now, NoiteRegras(), now, true);

    /// <summary>O resumo da noite para a página: números grandes no topo e a lista curta agrupada embaixo (sem nome de conta; o canal só no detalhe recolhível).</summary>
    private static object NoiteParaHud(Noite.Resumo r) => new
    {
        de = r.From.ToString("dd/MM HH:mm"),
        ate = r.To.ToString("dd/MM HH:mm"),
        duracao = Noite.Duracao((r.To - r.From).TotalSeconds),
        farm = Noite.Duracao(r.FarmSeg),
        semUso = Noite.Duracao(r.SemUsoSeg),
        pontos = Math.Round(r.Pontos.Values.Sum()),
        pontosPor = r.Pontos.OrderBy(p => p.Key, StringComparer.Ordinal).Select(p => $"{p.Key} +{p.Value:0}").ToList(),
        bonus = r.Bonus.Count,
        plataformas = Noite.PlataformasTexto(r),
        bonusHoras = Noite.BonusPorHora(r).Select(h => new { hora = h.Hora, n = h.N, canais = h.Canais }).ToList(),
        baus = r.Baus,
        bausPontos = Math.Round(r.BausPontos),
        pausas = Noite.PausasPorConta(r),
        pausasTotal = r.Pausas.Count,
        pico = r.PicoMb <= 0 ? "" : $"{(r.PicoMb / 1024).ToString("0.0", System.Globalization.CultureInfo.GetCultureInfo("pt-BR"))} GB às {r.PicoAt:HH:mm}",
        tomadas = r.Tomadas,
    };

    /// <summary>Abre o resumo na HUD (ao abrir o app, ao voltar da bandeja).</summary>
    private void ShowNoite(DateTime? voltouEm = null)
    {
        _noiteVoltou = voltouEm ?? _noiteVoltou;
        _noiteNonce++;
        _noiteState = null;
        PushHud(true);
        PostHud(new { t = "open", id = "noite" });
    }

    /// <summary>As linhas do resumo para o assistente (só leitura) e para os testes.</summary>
    internal List<string> NoiteLinhas()
    {
        return Noite.Linhas(ResumoParaAssistente());
    }

    /// <summary>O resumo da noite em frases (IA local 0.9: modelo de texto fixo com os mesmos números das linhas).</summary>
    internal List<string> NoiteNarrativa()
    {
        return IaLocal.NarrativaNoite(ResumoParaAssistente());
    }

    /// <summary>A última noite de verdade; sem nenhuma ainda, o período antigo (até 24 h) para a consulta nunca voltar vazia.</summary>
    private Noite.Resumo ResumoParaAssistente()
    {
        var now = DateTime.Now;
        return Noite.ResumoDaNoite(_noite.Snapshot(), now, NoiteRegras(), _noiteVoltou) ?? Noite.Build(_noite.Snapshot(), _noite.Since(now), now);
    }

    /// <summary>medicao-conta-N.json da pasta do assistente (só números e slug); sumiu, grande demais ou quebrado = null.</summary>
    private static System.Text.Json.Nodes.JsonNode? LerMedicaoDisco(int conta)
    {
        try
        {
            string arq = Path.Combine(Assistente.Folder, $"medicao-conta-{conta}.json");
            return File.Exists(arq) && new FileInfo(arq).Length <= 2_000_000 ? System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllText(arq)) : null;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Text.Json.JsonException)
        {
            return null;
        }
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
            int pick;
            bool remember;
            _askingClose = true; // com a pergunta aberta, minimizar é ignorado (a janela fica onde está)
            try
            {
                pick = DeckBox.ChooseRemember(this, "Fechar o PokeDeck?\n\nNa bandeja, o deck continua farmando. Ao sair, as contas são desligadas e o farm para.",
                    "PokeDeck", "Continuar farmando na bandeja", "Sair do PokeDeck", "Não perguntar mais", out remember, "Voltar ao PokeDeck");
            }
            finally
            {
                _askingClose = false;
            }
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

    [DllImport("user32.dll")] private static extern IntPtr SendMessage(IntPtr hWnd, int msg, int wParam, int lParam);

    private const int WmSysCommand = 0x0112, ScMinimize = 0xF020;

    /// <summary>
    /// Minimizar (botão, barra de tarefas, Alt+Espaço) manda o deck para a bandeja, inclusive em tela cheia: o botão da
    /// barra de tarefas não faz sentido para quem deixa o deck farmando. O autoteste continua minimizando de verdade.
    /// </summary>
    protected override void WndProc(ref Message m)
    {
        if (m.Msg == WmSysCommand && (m.WParam.ToInt64() & 0xFFF0) == ScMinimize && !_selfTest && !_exiting)
        {
            if (!_askingClose)
                BeginInvoke(() => { if (!IsDisposed && !_exiting) GoTray(true); });
            return;
        }
        base.WndProc(ref m);
    }

    /// <summary>Minimizou por outro caminho (Win+D, Win+Seta): também vai para a bandeja, em vez de ficar na barra de tarefas.</summary>
    protected override void OnSizeChanged(EventArgs e)
    {
        base.OnSizeChanged(e);
        if (WindowState != FormWindowState.Minimized)
            _lastShownState = WindowState; // o estado a que a janela volta (Maximized ou Normal)
        else if (IsHandleCreated && !_inTray && !_selfTest && !_exiting && !_askingClose)
            BeginInvoke(() => { if (!IsDisposed && !_exiting) GoTray(true); });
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
    internal void GoTray() => GoTray(false);

    /// <summary>
    /// <paramref name="fromMinimize"/>: veio do botão de minimizar (que no deck manda para a bandeja, em vez da barra de
    /// tarefas). Nesse caso o aviso "continua farmando" sai só na 1ª vez; quem vem do X mantém o aviso de sempre.
    /// </summary>
    internal void GoTray(bool fromMinimize)
    {
        if (_inTray)
            return;
        EnsureTray();
        _inTray = true;
        _trayState = WindowState == FormWindowState.Minimized ? _lastShownState : WindowState;
        _noite.Flush();
        _noite.Add("ev", b: "deck foi para a bandeja");
        SaveWindowBounds();
        bool firstMinimize = fromMinimize && !_config.MinimizeHintShown;
        if (firstMinimize)
            _config.MinimizeHintShown = true;
        SaveConfig();
        Hide();
        _tray!.Visible = true;
        if (!fromMinimize)
            TrayToast.Popup("PokeDeck na bandeja", "Continua farmando. Clique aqui para abrir.", () => LeaveTray(false));
        else if (firstMinimize)
            TrayToast.Popup("PokeDeck na bandeja", "O PokeDeck continua farmando na bandeja.", () => LeaveTray(false));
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
        if (WindowState == FormWindowState.Minimized || WindowState != _trayState)
            WindowState = _trayState; // volta como estava (maximizada continua maximizada)
        Activate();
        _noite.Add("ev", b: "deck voltou da bandeja");
        if (_tray is not null)
            _tray.Visible = false;
        PushHud(true);
        if (summary || NoiteParaMostrar(DateTime.Now) is not null)
            ShowNoite(DateTime.Now);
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
        else if (cmd == "min")
            SendMessage(Handle, WmSysCommand, ScMinimize, 0); // o mesmo caminho do clique no botão de minimizar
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
