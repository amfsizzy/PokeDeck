using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace PokeIdleMulti;

/// <summary>
/// O botão "i" ao lado de cada opção do menu Configurações (Modo assistente, contagem anônima de uso, calibrar o simulador): em cima, em português
/// simples, tudo o que a opção envia (ou que ela NÃO envia); embaixo, o código exato num bloco recolhível. O texto de cada envio vem do MESMO corpo
/// que o envio manda (nada de valor escrito à mão); só o Modo assistente, que não envia nada ao nosso servidor, descreve o que faz de verdade.
/// </summary>
internal static class InfoEnvios
{
    public const string Assist = "assist", Uso = "usage", Medicao = "medicao";

    /// <summary>Os arquivos do próprio site do jogo que o assistente.js pede (GET, mesmo site). O teste confere que o assistente.js tem todos e nenhum a mais.</summary>
    public static readonly string[] PedidosAoJogo = { "/diamantes/precos", "/assets/world/map-markers.json", "/pokepedia.mjs" };

    /// <summary>Quantas chamadas de rede o assistente.js tem: 1 fetch( (os dois arquivos do site do jogo) e 1 import( (o módulo da wiki). O teste conta no arquivo e falha se surgir outra.</summary>
    public const int ChamadasFetch = 1, ChamadasImport = 1;

    private static readonly Dictionary<string, string> NomesPing = new()
    {
        ["id"] = "um código anônimo e aleatório da instalação (não é do computador nem de nenhuma conta)",
        ["versao"] = "a versão do programa",
    };

    private const string NaoVai = "O que NÃO vai: senha, nome, nick, número da conta, quantas contas você tem abertas, conversas do chat, amigos, bloqueios, ficha ou id do pokémon, itens e o horário (o envio não leva horário). Como em qualquer site, nosso servidor vê o endereço de internet e a hora em que o envio chegou, e o nome/versão do programa.";

    public static (string Titulo, MedicaoEnvio.PreviaDupla Dupla) Descrever(string opcao, DeckConfig config, bool assistenteLigado, string pastaMedicao) => opcao switch
    {
        Assist => ("Modo assistente de IA", DoAssistente(assistenteLigado)),
        Uso => ("Contagem anônima de uso", DoContador(config)),
        Medicao => ("Ajudar a calibrar o simulador", MedicaoEnvio.PreviaLegivel(config, pastaMedicao)),
        _ => throw new ArgumentException("opção desconhecida: " + opcao),
    };

    /// <summary>O corpo exato do aviso diário do contador (o ainda não gerado aparece zerado).</summary>
    internal static string CorpoUso(DeckConfig config)
    {
        string id = !string.IsNullOrEmpty(config.InstallId) ? config.InstallId! : new string('0', 32);
        return JsonSerializer.Serialize(ContadorUso.CorpoPing(id, Servidor.Versao));
    }

    internal static MedicaoEnvio.PreviaDupla DoContador(DeckConfig config)
    {
        string corpo = CorpoUso(config);
        var sb = new StringBuilder();
        sb.AppendLine(config.UsageCount ? "A opção está LIGADA. No máximo 1 vez por dia, ao abrir o deck, o programa avisa o nosso servidor com isto:" : "A opção está DESLIGADA: nada é enviado. Se você ligar, o aviso diário levaria isto:");
        sb.AppendLine();
        sb.AppendLine("O que vai:");
        foreach (string linha in MedicaoEnvio.TraduzirCorpo(corpo, NomesPing, NomesPing))
            sb.AppendLine("• " + linha);
        if (string.IsNullOrEmpty(config.InstallId))
            sb.AppendLine("  (o código ainda não foi gerado: aparece zerado aqui e é criado no primeiro aviso)");
        if (!string.IsNullOrEmpty(config.LastPingDay))
            sb.AppendLine("• último aviso feito em: " + config.LastPingDay);
        sb.AppendLine();
        sb.AppendLine(NaoVai);
        sb.AppendLine();
        sb.AppendLine("Serve só para saber quantas pessoas usam o PokeDeck. Desligar a opção para de enviar de imediato.");
        return new MedicaoEnvio.PreviaDupla(sb.ToString().TrimEnd(), PrettyJson(corpo));
    }

    internal static JsonObject TecnicoAssistente() => new()
    {
        ["envia_ao_servidor_do_deck"] = false,
        ["pedidos_ao_site_do_jogo"] = new JsonArray(PedidosAoJogo.Select(p => (JsonNode)p).ToArray()),
        ["assuntos_das_consultas"] = new JsonArray(Assistente.QueryVerbs.Select(p => (JsonNode)p).ToArray()),
        ["acoes_de_tela_permitidas"] = new JsonArray(Assistente.TelaActions.Select(p => (JsonNode)p).ToArray()),
        ["grava_so_em"] = "pasta \"assistente\", dentro da pasta de dados do PokeDeck, neste computador",
        ["apagada_ao_desligar"] = true,
    };

    internal static MedicaoEnvio.PreviaDupla DoAssistente(bool ligado)
    {
        var sb = new StringBuilder();
        sb.AppendLine(ligado ? "O Modo assistente está LIGADO." : "O Modo assistente está DESLIGADO.");
        sb.AppendLine();
        sb.AppendLine("Para o nosso servidor: NADA. Esta opção não envia nenhum dado ao servidor do PokeDeck.");
        sb.AppendLine();
        sb.AppendLine("O que ela faz de verdade:");
        sb.AppendLine("• Lê o jogo aberto neste computador (status, drops, menus e batalha) e grava o que leu em arquivos de texto na pasta \"assistente\", só aqui, nos dados do PokeDeck.");
        sb.AppendLine("• Pede ao site do próprio jogo alguns arquivos públicos dele (" + PedidosAoJogo.Length + "): preços de diamantes, marcadores do mapa e o módulo da wiki. É o site do jogo, não o nosso.");
        sb.AppendLine("• Se você pedir, abre telas do jogo só para olhar. Não compra, não vende, não anuncia e não move pokémon.");
        sb.AppendLine();
        sb.AppendLine("Para onde vão os arquivos: ficam na sua pasta. Quem os lê é o assistente de IA que você usa. Se ele mandar esse texto para algum serviço de IA, isso é entre você e esse serviço: o PokeDeck não vê nem controla esse envio.");
        sb.AppendLine();
        sb.AppendLine("O que NÃO é lido: chat, amigos e bloqueios. Senhas, tokens e e-mails são tirados antes de gravar, e nomes de jogadores não vão para o disco.");
        sb.AppendLine();
        sb.AppendLine("Desligar o Modo assistente apaga a pasta \"assistente\".");
        return new MedicaoEnvio.PreviaDupla(sb.ToString().TrimEnd(), TecnicoAssistente().ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
    }

    private static string PrettyJson(string json) => JsonNode.Parse(json)!.ToJsonString(new JsonSerializerOptions { WriteIndented = true });
}
