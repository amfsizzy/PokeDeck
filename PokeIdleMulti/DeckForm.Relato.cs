namespace PokeIdleMulti;

/// <summary>"Reportar bug / sugestão" (menu ⋯): monta o diagnóstico limpo (allowlist) e abre a janela de relato.</summary>
internal sealed partial class DeckForm
{
    private bool _relatoOpen;
    private readonly System.Threading.SemaphoreSlim _medicaoTrava = new(1, 1);

    /// <summary>Envia as medições do dia e baixa o agregado, se a opção estiver ligada (senão não faz nada, nem monta o lote).</summary>
    private async Task EnviarMedicoesAsync()
    {
        try
        {
            if (!_config.MedicaoEnvio)
                return;
            // Uma de cada vez: ligar a opção perto da hora do laço de 2 h não duplica o envio.
            if (!await _medicaoTrava.WaitAsync(0))
                return;
            try
            {
                await MedicaoEnvio.EnviarAsync(_config, SaveConfig, Assistente.Folder);
                await MedicaoEnvio.BaixarAgregadoAsync(_config, SaveConfig, Assistente.Folder);
            }
            finally
            {
                _medicaoTrava.Release();
            }
        }
        catch (Exception e)
        {
            Diag.Write("medições: " + e.Message);
        }
    }

    /// <summary>
    /// Contador anônimo: se ainda não avisou, mostra o aviso UMA vez (com o caminho para desligar) e só então conta.
    /// O aviso é só um recado na HUD (não trava nada); desligado ou sem servidor, nada é enviado.
    /// </summary>
    private async Task IniciarContadorAsync()
    {
        try
        {
            if (!Servidor.Configurado)
                return;
            // O aviso só vale se a HUD já carregou; senão espera ela (o ping só sai depois do aviso).
            for (var i = 0; i < 60 && !_hudReady && !_exiting && !IsDisposed; i++)
                await Task.Delay(500);
            // D4: instalação nova mostra o aviso de privacidade na HUD (botão "Entendi") e o primeiro ping só sai depois que ele é fechado.
            // Quem já usa (ContadorAvisado verdadeiro) não vê o aviso e o ping sai como sempre. O resto (medições) não espera o aviso.
            if (!_config.ContadorAvisado)
                PushHud(true);
            _ = PingarQuandoAvisadoAsync();
            // Medições (opt-in, desligado por padrão): 1 envio e 1 download por dia, só com a opção ligada; de tempos em tempos tenta de novo.
            while (!_exiting && !IsDisposed)
            {
                await EnviarMedicoesAsync();
                await Task.Delay(TimeSpan.FromHours(2));
            }
        }
        catch (Exception e)
        {
            Diag.Write("contador: " + e.Message);
        }
    }

    /// <summary>Espera a pessoa fechar o aviso de privacidade (se ainda não fechou) e então faz o aviso diário.</summary>
    private async Task PingarQuandoAvisadoAsync()
    {
        try
        {
            while (ContadorUso.AindaEsperaAviso(_config.UsageCount, _config.ContadorAvisado) && !_exiting && !IsDisposed)
                await Task.Delay(500);
            if (_exiting || IsDisposed)
                return;
            await ContadorUso.PingarAsync(_config, SaveConfig);
        }
        catch (Exception e)
        {
            Diag.Write("contador: " + e.Message);
        }
    }

    private async Task ShowRelatoAsync()
    {
        if (_relatoOpen)
            return;
        _relatoOpen = true;
        try
        {
            // Nomes que não podem sair de jeito nenhum: as contas, os nicks do jogo (lidos do jogo, só para limpar), o usuário do Windows.
            var extra = new List<string?>(_config.AccountNames);
            foreach (var pane in _panes.Where(p => !p.Off && p.Core is not null))
            {
                try
                {
                    extra.Add(await pane.ReadNickAsync().WaitAsync(TimeSpan.FromSeconds(2)));
                }
                catch (Exception e) when (e is TimeoutException or InvalidOperationException or System.Runtime.InteropServices.COMException)
                {
                }
            }
            var secrets = DiagLimpo.Secrets.ForThisPc(extra);
            Diag.AdicionarSegredos(extra);
            Diag.Write("Reportar bug / sugestão: janela aberta");
            RelatoDialog.Show(this, () => BuildDiagnosticoLimpo(secrets), t => RelatoLimpeza.Limpar(t, secrets));
        }
        finally
        {
            _relatoOpen = false;
        }
    }

    private string BuildDiagnosticoLimpo(DiagLimpo.Secrets secrets)
    {
        long ramMb = Usage.Sum(p => p.Bytes) / 1048576;
        int on = _panes.Count(p => !_config.Off[p.Index]);
        int Count(bool[]? flags) => flags is null ? 0 : flags.Take(Accounts).Count(f => f);
        var features = new List<(string, bool)>
        {
            ("ULTRA em alguma conta", Count(_config.UltraBy) > 0),
            ("Menos animações em todas", Count(_config.ReduceMotionBy) == Accounts),
            ("Bloquear anúncios nas lives", Count(_config.AdBlockBy) > 0),
            ("Lives em alguma conta", _config.LivesAccounts.Count > 0),
            ("AutoHunt em alguma conta", Count(_config.AutoHunt) > 0),
            ("PvP em alguma conta", Count(_config.Pvp) > 0),
            ("Eco", _echo),
            ("Modo assistente", _config.Assistente),
            ("Contagem anônima de uso", _config.UsageCount),
        };
        var input = new DiagLimpo.Input(
            Servidor.Versao, Diag.Windows(), DiagLimpo.NetVersion(), _env?.BrowserVersionString ?? "?",
            on, Accounts, ramMb, _cpuText ?? "?", features,
            DiagLimpo.TailLines(Path.Combine(Diag.Folder, "deck.log"), DiagLimpo.MaxLogLines));
        return DiagLimpo.Build(input, secrets);
    }
}
