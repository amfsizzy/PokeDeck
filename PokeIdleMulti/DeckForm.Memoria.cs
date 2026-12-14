using Microsoft.Web.WebView2.Core;

namespace PokeIdleMulti;

/// <summary>
/// Memória leve (ramo memoria-leve): o registro dos eventos que mexem na memória (consumo.log e noite.log), a conta que
/// ninguém mexe voltando ao modo leve (ULTRA) e a renovação automática da sessão da conta parada que cresceu.
/// As regras puras ficam em <see cref="MemoriaLeve"/>.
/// </summary>
internal sealed partial class DeckForm
{
    private readonly DateTime[] _lastUse = Enumerable.Repeat(DateTime.Now, Accounts).ToArray();
    private readonly DateTime[] _lastChestAt = new DateTime[Accounts];
    private readonly DateTime[] _lastWakeAt = new DateTime[Accounts];
    private readonly int[] _wakesSeen = new int[Accounts];
    private readonly DateTime[] _renewedAt = new DateTime[Accounts];
    private readonly string?[] _ultraSeen = new string?[Accounts];
    private readonly bool[] _lowSeen = new bool[Accounts];

    /// <summary>A memória do jogo da conta logo depois de abrir a sessão (a de partida) e de qual sessão ela é (StartedAt).</summary>
    private readonly (long Bytes, DateTime Session)?[] _memBase = new (long, DateTime)?[Accounts];

    private bool _memTickBusy;

    /// <summary>A medição local da abertura (tempo e pico de memória), contada desde que o processo do deck começou.</summary>
    private readonly MedicaoAbertura _abertura = new(AberturaInicio());

    private static DateTime AberturaInicio()
    {
        try { using var self = System.Diagnostics.Process.GetCurrentProcess(); return self.StartTime; }
        catch (Exception e) when (e is InvalidOperationException or System.ComponentModel.Win32Exception or NotSupportedException) { return DateTime.Now; }
    }

    /// <summary>Os eventos registrados no autoteste (nele nada vai para o disco).</summary>
    private readonly List<string> _memEvents = new();

    /// <summary>Quando a conta foi usada pela última vez (um clique dentro dela, escolher a aba, ampliar, ligar).</summary>
    private void MarkUse(int index)
    {
        if (index >= 0 && index < Accounts)
            _lastUse[index] = DateTime.Now;
    }

    /// <summary>Uma linha no consumo.log e no diário (noite.log); em qualquer thread.</summary>
    private void MemLog(string text)
    {
        if (IsDisposed)
            return;
        if (InvokeRequired)
        {
            try { BeginInvoke(() => MemLog(text)); }
            catch (Exception e) when (e is InvalidOperationException or ObjectDisposedException) { }
            return;
        }
        if (_selfTest)
        {
            _memEvents.Add(text);
            return;
        }
        _noite.Add("ev", b: text);
        AppendUsage(new[] { $"{DateTime.Now:dd/MM/yy HH:mm}  {text}" });
    }

    /// <summary>Há quanto tempo ninguém mexe nesta conta (o mouse parado em cima dela com o deck na frente conta como uso).</summary>
    private TimeSpan IdleOf(int index)
    {
        var idle = DateTime.Now - _lastUse[index];
        if (!_inTray && ActiveForm == this && WindowState != FormWindowState.Minimized && _panes[index].Visible
            && _panes[index].RectangleToScreen(_panes[index].ClientRectangle).Contains(Cursor.Position))
            idle = TimeSpan.FromSeconds(Math.Min(idle.TotalSeconds, Atencao.IdleSeconds()));
        return idle;
    }

    /// <summary>
    /// Entre baús: nenhum player leve aberto ou abrindo na conta, nenhuma conferência dos pontos rodando e nem a próxima
    /// nos próximos segundos, e nada de baú ou player leve há pouco (ver a memória "ajustes-entre-baus").
    /// </summary>
    internal bool EntreBaus(int index)
    {
        var now = DateTime.Now;
        if (_lives[index] is LivesWindow { TwitchAwake: > 0 })
            return false;
        if (_lives[index] is LivesWindow w && w.TwitchChannels.Any()
            && (_twitchPointsBusy || (_twitchPointsAt > now && _twitchPointsAt - now < TimeSpan.FromSeconds(30))))
            return false;
        return now - _lastChestAt[index] >= MemoriaLeve.EntreBaus && now - _lastWakeAt[index] >= MemoriaLeve.EntreBaus;
    }

    /// <summary>
    /// A cada ~15 s: vê o estado do ULTRA de cada conta (registra quando alguém abre uma), devolve ao modo leve a conta que
    /// ninguém mexe há 5 min, põe o navegador dela em memória baixa enquanto parada e, se ligado, renova a sessão da conta
    /// parada que cresceu. Uma só renovação por vez.
    /// </summary>
    internal async Task MemoriaTickAsync()
    {
        if (_memTickBusy || _exiting || (_selfTest && !_memTest))
            return;
        _memTickBusy = true;
        try
        {
            var now = DateTime.Now;
            for (int i = 0; i < Accounts; i++)
            {
                if (_lives[i] is LivesWindow window && window.Wakes != _wakesSeen[i])
                {
                    _wakesSeen[i] = window.Wakes;
                    _lastWakeAt[i] = now;
                }
                var pane = _panes[i];
                if (pane is null || pane.Off || pane.Core is null || pane.Status != PaneStatus.Ok || pane.LoginParked)
                    continue;
                _config.EnsureEconomy();
                var idle = IdleOf(i);
                // Deck escondido (bandeja ou minimizado) ou sem o foco / conta fora da tela: ninguém está jogando nela, o leve volta antes.
                bool hidden = _inTray || WindowState == FormWindowState.Minimized;
                // Uma janela filha do deck na frente (lives, voto, recompra) ainda é o deck em uso.
                bool deckAtivo = ActiveForm is Form af && (af == this || af.Owner == this);
                bool awayOrOff = !deckAtivo || !pane.Visible;
                var prazo = MemoriaLeve.Prazo(_memLeveAfter, hidden, awayOrOff);
                // Resgate, voto, recompra, PvP ou baú/player leve em andamento: a conta espera terminar (com limite) antes de ir ao leve.
                bool segura = MemoriaLeve.SegurarOcupada(ContaOcupada(i) || pane.PvpOn || pane.PvpGame || !EntreBaus(i), idle, prazo);
                bool inUse = idle < prazo || segura;
                string? state = await pane.GetUltraAsync();
                if (state is "normal" && _ultraSeen[i] is "ligado" or "escolhido" && _config.UltraBy![i])
                    MemLog($"abriu conta {i + 1} (saiu do modo leve)");
                _ultraSeen[i] = state;

                // O navegador da conta poupa memória enquanto ninguém usa a conta; voltou a usar, volta ao normal.
                bool wantLow = _config.LeveFora && !inUse;
                if (pane.MemoryLow != wantLow)
                {
                    pane.MemoryLow = wantLow;
                    if (pane.MemoryLow != _lowSeen[i])
                    {
                        _lowSeen[i] = pane.MemoryLow;
                        MemLog($"conta {i + 1}: memória do navegador {(pane.MemoryLow ? "baixa (parada)" : "normal (em uso)")}");
                    }
                }

                if (_config.LeveFora && MemoriaLeve.VoltarAoLeve(_config.UltraBy![i], state, inUse, true))
                {
                    if (await pane.SetUltraAsync(true))
                    {
                        _ultraSeen[i] = "ligado";
                        MemLog($"conta {i + 1} voltou ao leve (parada há {idle.TotalMinutes:0} min)");
                    }
                }

                await MemoriaRenovarAsync(i, idle, now);
            }
        }
        catch (Exception e) when (e is InvalidOperationException or System.Runtime.InteropServices.COMException or ObjectDisposedException)
        {
            // Uma conta está sendo recriada: a próxima conferência acerta.
        }
        finally
        {
            _memTickBusy = false;
        }
    }

    private async Task MemoriaRenovarAsync(int i, TimeSpan idle, DateTime now)
    {
        var pane = _panes[i];
        var bytes = _acctUse[i].Bytes;
        if (pane.StartedAt is not DateTime session || bytes <= 0)
            return;
        var up = now - session;
        if (up < _memBaseAfter)
            return;
        // A memória de partida: a primeira leitura depois de a sessão abrir e assentar (vale para a conta em uso também,
        // para quem ligar a renovação depois já ter a conta medida).
        if (_memBase[i] is not { } start || start.Session != session)
        {
            _memBase[i] = (bytes, session);
            return;
        }
        if (!_config.RenovarParadas || idle < _memRenewAfter || pane.PvpOn || pane.PvpGame
            || now - _renewedAt[i] < MemoriaLeve.EntreRenovacoes || !EntreBaus(i))
            return;
        if (MemoriaLeve.MotivoRenovar(bytes - start.Bytes, up, _config.RenovarMb, _config.RenovarHoras) is not string reason)
            return;
        if (ContaOcupada(i))
            return;
        _renewedAt[i] = now;
        bool ok = await NovaSessaoAsync(i, $"automática, {reason}; parada há {idle.TotalMinutes:0} min");
        _memBase[i] = null;
        if (!ok)
            MemLog($"conta {i + 1}: a nova sessão automática não abriu (conta desligada ou login descarregado)");
    }

    // Os prazos (o autoteste encurta).
    private TimeSpan _memLeveAfter = MemoriaLeve.LeveDepois;
    private TimeSpan _memRenewAfter = MemoriaLeve.RenovarParadaDepois;
    private TimeSpan _memBaseAfter = MemoriaLeve.BaseDepois;
    private bool _memTest;

    // ---------- Nova sessão: fecha o navegador da conta e mede o que devolveu ----------

    /// <summary>A memória medida da conta e do deck num instante (para o "liberou X MB" da Nova sessão).</summary>
    internal sealed record MedidaSessao(int Pid, long Jogo, long Total, long Gpu);

    /// <summary>Quanto esperar depois da Nova sessão para medir de novo (o jogo novo precisa abrir e assentar; o autoteste encurta).</summary>
    internal TimeSpan NovaSessaoMedirApos { get; set; } = TimeSpan.FromSeconds(20);

    /// <summary>Último relato de uma Nova sessão (para o autoteste e a prova).</summary>
    internal string? UltimoRelatoSessao { get; private set; }

    /// <summary>Mede o processo do jogo da conta (o do quadro principal), o total do deck e a placa de vídeo.</summary>
    internal async Task<MedidaSessao> MedirContaAsync(int index)
    {
        int pid = 0;
        long game = 0, total = 0, gpu = 0;
        try
        {
            if (_env is not null)
            {
                uint frame = _panes[index].MainFrameId;
                foreach (var info in await _env.GetProcessExtendedInfosAsync())
                {
                    try
                    {
                        using var process = System.Diagnostics.Process.GetProcessById(info.ProcessInfo.ProcessId);
                        long bytes = process.PrivateMemorySize64;
                        total += bytes;
                        if (info.ProcessInfo.Kind == CoreWebView2ProcessKind.Gpu)
                            gpu += bytes;
                        else if (frame != 0 && PartOf(info) == "jogo" && info.AssociatedFrameInfos.Any(f => f.FrameId == frame))
                        {
                            pid = process.Id;
                            game = bytes;
                        }
                    }
                    catch (Exception e) when (e is ArgumentException or InvalidOperationException or System.ComponentModel.Win32Exception) { }
                }
            }
            using var self = System.Diagnostics.Process.GetCurrentProcess();
            total += self.PrivateMemorySize64;
        }
        catch (Exception e) when (e is InvalidOperationException or System.Runtime.InteropServices.COMException or ObjectDisposedException) { }
        return new MedidaSessao(pid, game, total, gpu);
    }

    /// <summary>Tem algo da conta em andamento (resgate, voto, recompra, PvP) que a Nova sessão não pode interromper?</summary>
    internal bool ContaOcupada(int index) =>
        _guard.SlotOf(index, LiveSite.Kick).Busy || _guard.SlotOf(index, LiveSite.Twitch).Busy
        || _restockBusy[index] || _pvpBusy[index] || _voteBusy[index];

    /// <summary>Fecha as janelas filhas da conta (popups de extensão e voto) que pertencem ao navegador que vai sair.</summary>
    private void CloseAccountChildWindows(int index)
    {
        foreach (var (key, window) in _extensionWindows.Where(w => w.Key.Pane == index).ToList())
        {
            try { window.Close(); } catch (Exception e) when (e is InvalidOperationException or ObjectDisposedException) { }
            _extensionWindows.Remove(key);
        }
        try { _voteWindows[index]?.Close(); } catch (Exception e) when (e is InvalidOperationException or ObjectDisposedException) { }
        _votes[index] = null;
    }

    /// <summary>
    /// Nova sessão da conta de verdade (novo navegador, processo novo do jogo) e, depois de uns 20 s, o aviso do que liberou.
    /// A memória, o PID do jogo antes e depois e o total do deck vão para o registro (consumo.log).
    /// </summary>
    internal async Task<bool> NovaSessaoAsync(int index, string origem)
    {
        var pane = _panes[index];
        if (pane.Off)
            return false;
        var antes = await MedirContaAsync(index);
        bool ok = await pane.NewSessionAsync();
        if (!ok)
            return false;
        _memBase[index] = null;
        try { await RefreshExtensionButtonsAsync(); }
        catch (Exception e) when (e is InvalidOperationException or System.Runtime.InteropServices.COMException or ObjectDisposedException) { }
        MemLog($"Nova sessão ({origem}): conta {index + 1}; jogo antes: processo {antes.Pid}, {antes.Jogo / 1048576} MB; total do deck {antes.Total / 1048576} MB (placa de vídeo {antes.Gpu / 1048576} MB)");
        _ = RelatarSessaoAsync(index, antes);
        return true;
    }

    private async Task RelatarSessaoAsync(int index, MedidaSessao antes)
    {
        try
        {
            await Task.Delay(NovaSessaoMedirApos);
            if (IsDisposed || _exiting)
                return;
            var depois = await MedirContaAsync(index);
            long ganho = (antes.Jogo - depois.Jogo) / 1048576;
            string aviso = ganho >= 20 ? $"Conta {index + 1}: liberou {ganho} MB" : $"Conta {index + 1}: sem ganho agora";
            string detalhe = $"{aviso}; jogo: processo {antes.Pid} ({antes.Jogo / 1048576} MB) para {depois.Pid} ({depois.Jogo / 1048576} MB); total do deck {antes.Total / 1048576} para {depois.Total / 1048576} MB; placa de vídeo {antes.Gpu / 1048576} para {depois.Gpu / 1048576} MB";
            UltimoRelatoSessao = detalhe;
            MemLog("Nova sessão, depois de " + NovaSessaoMedirApos.TotalSeconds.ToString("0") + " s: " + detalhe);
            HudToast(aviso);
        }
        catch (Exception e) when (e is InvalidOperationException or System.Runtime.InteropServices.COMException or ObjectDisposedException)
        {
            // O deck está fechando ou a conta foi recriada: sem relato.
        }
    }
}
