namespace PokeIdleMulti;

/// <summary>"Reportar bug / sugestão" (menu ⋯): monta o diagnóstico limpo (allowlist) e abre a janela de relato.</summary>
internal sealed partial class DeckForm
{
    private bool _relatoOpen;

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
            Diag.Write("Reportar bug / sugestão: janela aberta");
            RelatoDialog.Show(this, () => BuildDiagnosticoLimpo(secrets));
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
