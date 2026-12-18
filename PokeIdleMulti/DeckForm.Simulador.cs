namespace PokeIdleMulti;

/// <summary>
/// O simulador de farm (painel fixo à direita, dentro do deck): só lê a conta pelo Modo assistente e nunca manda nada ao jogo.
/// O botão "Ligar o Modo assistente" do estado vazio muda o estado do deck por clique da pessoa (SetAssistenteAsync) e não toca o jogo.
/// O botão da barra chama <see cref="ToggleSimulador"/> (ver docs\SIMULADOR-INTEGRACAO.md).
/// </summary>
internal sealed partial class DeckForm
{
    private SimuladorWindow? _simulador;

    /// <summary>Abre o painel do simulador, ou fecha se já estiver aberto. Começa fechado.</summary>
    internal void ToggleSimulador()
    {
        if (_env is null)
            return;
        SimuladorFiltro.AgregadoDe = slug => _config.MedicaoEnvio ? MedicaoEnvio.AgregadoDa(Assistente.Folder, slug) ?? new System.Text.Json.Nodes.JsonObject { ["celulas"] = new System.Text.Json.Nodes.JsonArray() } : null;
        if (_simulador is null)
        {
            _simulador = new SimuladorWindow(_env, ContasDoSimulador, LerContaDoSimuladorAsync, () => SetAssistenteAsync(true))
            {
                LarguraLogica = PainelLargura.LidaDoDeck(_config.PainelDireitoLargura, ClientSize.Width, DeviceDpi),
            };
            _simulador.LarguraMudou += (_, l) => { _config.PainelDireitoLargura = l; SaveConfig(); }; // lembra entre aberturas
            _simulador.AbertoChanged += (_, _) => PushHud(); // o botão da barra (aria-pressed) acompanha o painel, inclusive o fechar de dentro dele
        }
        // Abrir o simulador liga o Modo assistente sozinho (decisao da dona do projeto); a leitura ampla vem ligada de fabrica. So muda o estado do deck, nao toca o jogo.
        if (!_config.Assistente && !_simulador.Aberto)
            _ = SetAssistenteAsync(true);
        _simulador.Alternar(this);
    }

    private IReadOnlyList<SimConta> ContasDoSimulador()
    {
        var lista = new List<SimConta>();
        for (int i = 0; i < Accounts; i++)
            lista.Add(new SimConta(i + 1, _config.AccountNames[i], !_panes[i].Off && _panes[i].AssistenteOn));
        return lista;
    }

    /// <summary>O resumo filtrado que o assistente já guarda da conta (a mesma leitura do Modo assistente) e, se não há, o porquê.</summary>
    private async Task<(string? Json, string Motivo)> LerContaDoSimuladorAsync(int conta)
    {
        var pane = _panes[conta - 1];
        if (pane.Off)
            return (null, "desligada");
        if (!pane.AssistenteOn)
            return (null, "assistente");
        string? json = await pane.ReadAssistenteAsync();
        if (json is not null)
        {
            try { MedicaoDisco.Gravar(Assistente.Folder, conta, System.Text.Json.Nodes.JsonNode.Parse(json)?["leitura"]?["contadores"]?["medicao"]); }
            catch (System.Text.Json.JsonException) { /* leitura quebrada: a janela trata, o disco nao muda */ }
        }
        return json is null ? (null, "sem-leitura") : (json, "");
    }
}
