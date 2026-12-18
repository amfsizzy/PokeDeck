using System.Globalization;
using System.Runtime.CompilerServices;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace PokeIdleMulti;

/// <summary>
/// Medições de caçada para calibrar o simulador (OPT-IN, desligado por padrão, separado do contador de uso).
/// Só sai do arquivo que o simulador já filtrou (medicao-conta-N.json, lista de permitidos), nunca do estado cru, e só:
/// o slug da caçada (rota pública do jogo), a faixa de nível do selvagem, o tempo ativo, os abates e as taxas por minuto,
/// tudo arredondado. NUNCA: nick, conta, número da conta, id de jogador, ficha ou id do pokémon, itens, horário exato (só a data UTC),
/// o id do contador. O id de medição é outro, aleatório, e muda todo mês.
/// </summary>
internal static class MedicaoEnvio
{
    public const int MaxTrechos = 20, MaxBytes = 8 * 1024, MinTempoSeg = 300, MaxArquivo = 2_000_000, MaxAgregado = 256 * 1024;
    private static readonly Regex SlugOk = new(@"^[a-z0-9][a-z0-9_\-]{0,39}$");

    public static string Hoje() => DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
    private static string MesAgora() => DateTime.UtcNow.ToString("yyyy-MM", CultureInfo.InvariantCulture);

    /// <summary>Id de medição novo: 128 bits aleatórios, sem relação com o id do contador, com o PC ou com as contas.</summary>
    public static string NovoId() => Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();

    /// <summary>O id de medição só existe com a opção ligada e muda a cada mês (não dá para ligar um mês ao outro).</summary>
    public static void GarantirId(DeckConfig config)
    {
        if (string.IsNullOrEmpty(config.IdMedicao) || config.MesIdMedicao != MesAgora())
        {
            config.IdMedicao = NovoId();
            config.MesIdMedicao = MesAgora();
        }
    }

    // ------------------------------------------------------------------ desligar x operação em curso
    /// <summary>
    /// Estado por configuração: a trava serializa "gravar o resultado de um envio/download" com "desligar tudo", e a geração muda a cada desligar.
    /// Assim, desligar no meio de um envio ou download cancela a operação e, se ela já tinha a resposta na mão, ela descarta o resultado:
    /// nada é regravado depois da limpeza (e, se a gravação veio antes, a limpeza apaga o que ela gravou).
    /// </summary>
    private sealed class Estado
    {
        public readonly object Trava = new();
        public int Geracao;
        public CancellationTokenSource Cts = new();
    }

    private static readonly ConditionalWeakTable<DeckConfig, Estado> Estados = new();
    private static Estado EstadoDe(DeckConfig config) => Estados.GetValue(config, _ => new Estado());

    /// <summary>Só para teste: roda logo antes de gravar o resultado de um envio/download (para simular o desligar nesse instante exato).</summary>
    internal static Action? AntesDeGravar;

    /// <summary>Desligar: esquece o id, o dia do último envio, o que já foi enviado e apaga o agregado baixado. Cancela o envio/download em curso. Nada fica para trás.</summary>
    public static void Desligar(DeckConfig config, string pasta)
    {
        var est = EstadoDe(config);
        lock (est.Trava)
        {
            est.Geracao++;
            try { est.Cts.Cancel(); } catch (AggregateException) { }
            est.Cts = new CancellationTokenSource();
            config.MedicaoEnvio = false;
            config.IdMedicao = null;
            config.MesIdMedicao = null;
            config.UltimoEnvioMedicao = null;
            config.UltimoDownloadAgregado = null;
            config.MedicaoEnviados.Clear();
            try { File.Delete(Path.Combine(pasta, "agregado.json")); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
            try { File.Delete(Path.Combine(pasta, "agregado.json.tmp")); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        }
    }

    /// <summary>Começa uma operação: devolve a geração atual e uma ficha de cancelamento que o Desligar aciona.</summary>
    private static (Estado Est, int Geracao, CancellationTokenSource Cts) Iniciar(DeckConfig config, CancellationToken externo)
    {
        var est = EstadoDe(config);
        lock (est.Trava)
            return (est, est.Geracao, CancellationTokenSource.CreateLinkedTokenSource(est.Cts.Token, externo));
    }

    // ------------------------------------------------------------------ montar o lote
    internal readonly record struct Trecho(string Slug, int NivelMin, int NivelMax, double TempoSeg, double Abates, double XpMin, double OuroMin, double AbatesMin, double DropsMin, string Chave);

    /// <summary>Arredonda para 2 algarismos significativos (1234 vira 1200, 0,0567 vira 0,057).</summary>
    internal static double Sig2(double x)
    {
        if (x == 0 || !double.IsFinite(x))
            return 0;
        double escala = Math.Pow(10, Math.Floor(Math.Log10(Math.Abs(x))) - 1);
        return Math.Round(x / escala) * escala;
    }

    private static double? Num(JsonNode? n) => n is JsonValue v && v.TryGetValue<double>(out var d) && double.IsFinite(d) ? d : null;

    /// <summary>Os trechos fechados e confiáveis guardados pelo simulador, de todas as contas, só com o que pode sair. Número da conta NÃO entra.</summary>
    internal static List<Trecho> LerTrechos(string pasta)
    {
        var lista = new List<Trecho>();
        if (!Directory.Exists(pasta))
            return lista;
        foreach (string arq in Directory.GetFiles(pasta, "medicao-conta-*.json"))
        {
            try
            {
                if (new FileInfo(arq).Length > MaxArquivo || JsonNode.Parse(File.ReadAllText(arq)) is not JsonObject raiz)
                    continue;
                var fontes = new List<JsonObject>();
                if (raiz["historico"] is JsonArray h)
                    fontes.AddRange(h.OfType<JsonObject>());
                if (raiz["atual"] is JsonObject at)
                    fontes.Add(at);
                foreach (var t in fontes)
                {
                    if (t["confiavel"] is not JsonValue cv || !cv.TryGetValue<bool>(out var conf) || !conf)
                        continue;
                    if (t["slug"] is not JsonValue sv || !sv.TryGetValue<string>(out var slug) || !SlugOk.IsMatch(slug))
                        continue;
                    var pm = t["porMinuto"] as JsonObject;
                    double? tempo = Num(t["tempoAtivoSeg"]), abates = Num(t["abates"]), nmin = Num(t["nivelMin"]), nmax = Num(t["nivelMax"]);
                    double? xp = Num(pm?["xpTreinador"]), ouro = Num(pm?["ouro"]), ab = Num(pm?["abates"]), dr = Num(pm?["drops"]);
                    if (tempo is null || abates is null || nmin is null || nmax is null || xp is null || ouro is null || ab is null || dr is null)
                        continue;
                    if (tempo < MinTempoSeg || nmin < 1 || nmax > 10000 || nmin > nmax || nmin != Math.Floor(nmin.Value) || nmax != Math.Floor(nmax.Value))
                        continue;
                    // Chave só para não enviar o mesmo trecho duas vezes (fica guardada só aqui, em hash).
                    string chave = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"{slug}|{t["ativoId"]?.ToJsonString()}|{tempo}|{abates}")))[..16];
                    lista.Add(new Trecho(slug, (int)nmin.Value, (int)nmax.Value, tempo.Value, abates.Value, xp.Value, ouro.Value, ab.Value, dr.Value, chave));
                }
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException)
            {
            }
        }
        return lista;
    }

    /// <summary>
    /// O corpo EXATO do POST /medicao (a prévia mostra isto, e o envio manda isto): no máximo 1 linha por caçada e faixa de nível,
    /// com a média ponderada pelo tempo, valores arredondados. Devolve null se não há nada novo para enviar.
    /// <paramref name="jaEnviados"/> = chaves de trechos que já saíram (não repete). <paramref name="chavesUsadas"/> recebe as chaves deste lote.
    /// </summary>
    public static string? MontarCorpo(string idMedicao, string pasta, ISet<string> jaEnviados, List<string>? chavesUsadas = null)
    {
        var novos = LerTrechos(pasta).Where(t => !jaEnviados.Contains(t.Chave)).GroupBy(t => t.Chave).Select(g => g.First()).ToList();
        if (novos.Count == 0)
            return null;
        var linhas = new JsonArray();
        foreach (var g in novos.GroupBy(t => (t.Slug, t.NivelMin, t.NivelMax)).OrderBy(g => g.Key.Slug, StringComparer.Ordinal).ThenBy(g => g.Key.NivelMin).Take(MaxTrechos))
        {
            double peso = g.Sum(t => t.TempoSeg);
            double Media(Func<Trecho, double> f) => g.Sum(t => f(t) * t.TempoSeg) / peso;
            linhas.Add(new JsonObject
            {
                ["slug"] = g.Key.Slug,
                ["nivelMin"] = g.Key.NivelMin,
                ["nivelMax"] = g.Key.NivelMax,
                ["tempoSeg"] = Math.Max(MinTempoSeg, Math.Round(peso / 60) * 60),
                ["abates"] = Sig2(g.Sum(t => t.Abates)),
                ["xpMin"] = Sig2(Media(t => t.XpMin)),
                ["ouroMin"] = Sig2(Media(t => t.OuroMin)),
                ["abatesMin"] = Sig2(Media(t => t.AbatesMin)),
                ["dropsMin"] = Sig2(Media(t => t.DropsMin)),
            });
            chavesUsadas?.AddRange(g.Select(t => t.Chave));
        }
        var corpo = new JsonObject
        {
            ["v"] = 1,
            ["idm"] = idMedicao,
            ["versao"] = Servidor.Versao,
            ["dia"] = Hoje(),
            ["trechos"] = linhas,
        };
        string json = corpo.ToJsonString(new JsonSerializerOptions { WriteIndented = false });
        return Encoding.UTF8.GetByteCount(json) <= MaxBytes ? json : null;
    }

    /// <summary>O texto da janela "Ver o que seria enviado": o JSON exato (com o id ainda não gerado, se for o caso) e o aviso do que fica de fora.</summary>
    public static string Previa(DeckConfig config, string pasta)
    {
        string id = config.MedicaoEnvio && !string.IsNullOrEmpty(config.IdMedicao) ? config.IdMedicao! : new string('0', 32);
        string? corpo = MontarCorpo(id, pasta, new HashSet<string>(config.MedicaoEnviados));
        var sb = new StringBuilder();
        sb.AppendLine(config.MedicaoEnvio ? "A opção está LIGADA. O próximo envio (no máximo 1 por dia) leva exatamente isto:" : "A opção está DESLIGADA: nada é enviado nem montado. Se você ligar, o envio levaria isto:");
        sb.AppendLine();
        sb.AppendLine(corpo is null ? "(nenhuma medição nova para enviar agora: o simulador ainda não fechou um trecho confiável de 5 minutos ou tudo já foi enviado)" : PrettyJson(corpo));
        sb.AppendLine();
        sb.AppendLine("Não vai: nome, nick, número da conta, ficha ou id do pokémon, itens, horário (só a data), o id do contador. O número 'idm' é aleatório e muda todo mês.");
        sb.AppendLine("O servidor guarda cada medição por 37 dias (só com um hash do número 'idm', nunca o número). Desligar a opção apaga aqui o número, o histórico de envios e o agregado baixado. Texto completo: docs/PRIVACIDADE-MEDICAO.md.");
        return sb.ToString();
    }

    /// <summary>A prévia em duas partes: o texto que qualquer pessoa entende (em cima) e o JSON exato do envio (num bloco recolhível).</summary>
    internal readonly record struct PreviaDupla(string Legivel, string Tecnico);

    public static string TextoSobreEnvio(DeckConfig config) =>
        config.MedicaoEnvio ? "A opção está LIGADA. O próximo envio (no máximo 1 por dia) leva exatamente isto:" : "A opção está DESLIGADA: nada é enviado nem montado. Se você ligar, o envio levaria isto:";

    /// <summary>Mesmos dados da <see cref="Previa"/> (o corpo vem de MontarCorpo, o mesmo que o envio manda), mas em duas partes: texto simples e dados técnicos.</summary>
    internal static PreviaDupla PreviaLegivel(DeckConfig config, string pasta)
    {
        string id = config.MedicaoEnvio && !string.IsNullOrEmpty(config.IdMedicao) ? config.IdMedicao! : new string('0', 32);
        string? corpo = MontarCorpo(id, pasta, new HashSet<string>(config.MedicaoEnviados));
        var sb = new StringBuilder();
        sb.AppendLine(TextoSobreEnvio(config));
        sb.AppendLine();
        if (corpo is null)
            sb.AppendLine("Nenhuma medição nova para enviar agora: o simulador ainda não fechou um trecho confiável de 5 minutos ou tudo já foi enviado.");
        else
        {
            sb.AppendLine("O que vai:");
            foreach (string linha in TraduzirCorpo(corpo))
                sb.AppendLine("• " + linha);
        }
        sb.AppendLine();
        sb.AppendLine("Também baixa, 1 vez por dia, a média dos outros jogadores (só recebe; nenhum dado seu vai junto, além do que todo site vê: endereço de internet, hora do pedido e nome/versão do programa).");
        sb.AppendLine();
        sb.AppendLine("O que NÃO vai: senha, nome, nick, número da conta, quantas contas você tem abertas, conversas do chat, amigos, bloqueios, ficha ou id do pokémon, itens e o código do contador de uso. O envio não leva horário, só a data. Como em qualquer site, nosso servidor vê o endereço de internet e a hora em que o envio chegou, e o nome/versão do programa; fora isso, nada seu vai junto.");
        sb.AppendLine();
        sb.AppendLine("O servidor guarda cada medição por 37 dias (só com uma marca do código anônimo, nunca o código). Desligar a opção apaga aqui o código, o histórico de envios e o agregado baixado. Texto completo: docs/PRIVACIDADE-MEDICAO.md.");
        return new PreviaDupla(sb.ToString().TrimEnd(), corpo is null ? "(nenhum dado para enviar agora)" : PrettyJson(corpo));
    }

    private static readonly Dictionary<string, string> NomesTopo = new()
    {
        ["v"] = "formato do envio (um número de controle)",
        ["idm"] = "um código anônimo e aleatório (não é o do computador nem o da conta; muda todo mês)",
        ["versao"] = "a versão do programa",
        ["dia"] = "a data do envio (só o dia, sem hora)",
        ["trechos"] = "as medições da caçada",
    };

    private static readonly Dictionary<string, string> NomesTrecho = new()
    {
        ["slug"] = "a caçada (a rota pública do jogo)",
        ["nivelMin"] = "o nível mais baixo dos selvagens",
        ["nivelMax"] = "o nível mais alto dos selvagens",
        ["tempoSeg"] = "o tempo caçando",
        ["abates"] = "quantos selvagens foram derrotados",
        ["xpMin"] = "o XP ganho por minuto",
        ["ouroMin"] = "o ouro ganho por minuto",
        ["abatesMin"] = "os abates por minuto",
        ["dropsMin"] = "os drops por minuto",
    };

    internal static string Valor(JsonNode? n) => n switch
    {
        null => "vazio",
        JsonValue v when v.TryGetValue<string>(out var s) => s,
        _ => n.ToJsonString(),
    };

    /// <summary>Traduz o corpo do envio para frases simples, uma por campo, a partir do próprio JSON (sem texto fixo com valores). Campo sem tradução vira "outro dado técnico", nunca some.</summary>
    internal static List<string> TraduzirCorpo(string json) => TraduzirCorpo(json, NomesTopo, NomesTrecho);

    /// <summary>Igual, com os nomes dos campos de outro envio (o contador usa o mesmo tradutor, com os campos dele).</summary>
    internal static List<string> TraduzirCorpo(string json, IReadOnlyDictionary<string, string> nomesTopo, IReadOnlyDictionary<string, string> nomesTrecho)
    {
        var saida = new List<string>();
        if (JsonNode.Parse(json) is not JsonObject raiz)
            return new List<string> { "outro dado técnico: " + json };
        foreach (var (chave, valor) in raiz)
        {
            if (chave == "trechos" && valor is JsonArray arr)
            {
                saida.Add($"{nomesTopo["trechos"]}: {arr.Count} {(arr.Count == 1 ? "linha" : "linhas")}, uma por caçada e faixa de nível");
                int i = 0;
                foreach (var t in arr)
                {
                    i++;
                    if (t is not JsonObject o)
                    {
                        saida.Add($"  linha {i}: outro dado técnico: {Valor(t)}");
                        continue;
                    }
                    foreach (var (c, v) in o)
                        saida.Add($"  linha {i}: " + TraduzirCampoTrecho(c, v, nomesTrecho));
                }
            }
            else if (nomesTopo.TryGetValue(chave, out var nome) && chave != "trechos")
                saida.Add($"{nome}: {Valor(valor)}");
            else
                saida.Add($"outro dado técnico ({chave}): {Valor(valor)}");
        }
        return saida;
    }

    private static string TraduzirCampoTrecho(string c, JsonNode? v, IReadOnlyDictionary<string, string> nomesTrecho)
    {
        if (!nomesTrecho.TryGetValue(c, out var nome))
            return $"outro dado técnico ({c}): {Valor(v)}";
        string s = Valor(v);
        if (c == "tempoSeg" && v is JsonValue tv && tv.TryGetValue<double>(out var seg))
            s = $"{Math.Round(seg / 60).ToString("0.##", CultureInfo.InvariantCulture)} min";
        else if (v is JsonValue nv && nv.TryGetValue<double>(out var d))
            s = d.ToString("0.###", CultureInfo.InvariantCulture);
        return $"{nome}: {s}";
    }

    private static string PrettyJson(string json) => JsonNode.Parse(json)!.ToJsonString(new JsonSerializerOptions { WriteIndented = true });

    // ------------------------------------------------------------------ enviar
    /// <summary>Envia o lote do dia, se a opção está ligada. No máximo 1 por dia; falha = tenta de novo depois, sem aviso. Nunca lança.</summary>
    public static async Task<bool> EnviarAsync(DeckConfig config, Action save, string pasta, CancellationToken cancel = default)
    {
        try
        {
            if (!config.MedicaoEnvio || !Servidor.Configurado)
                return false;
            string hoje = Hoje();
            if (config.UltimoEnvioMedicao == hoje)
                return false;
            var (est, geracao, cts) = Iniciar(config, cancel);
            using var ficha = cts;
            string idm;
            lock (est.Trava)
            {
                if (!config.MedicaoEnvio)
                    return false;
                GarantirId(config);
                idm = config.IdMedicao!;
            }
            var chaves = new List<string>();
            string? corpo = MontarCorpo(idm, pasta, new HashSet<string>(config.MedicaoEnviados), chaves);
            if (corpo is null)
                return false;
            using var content = new StringContent(corpo, Encoding.UTF8, "application/json");
            using var response = await Servidor.Http.PostAsync(Servidor.Url + "/medicao", content, cts.Token);
            if (!response.IsSuccessStatusCode)
                return false;
            AntesDeGravar?.Invoke();
            lock (est.Trava)
            {
                // Desligou durante o envio: não grava nada (o desligar já limpou; religar começa do zero).
                if (!config.MedicaoEnvio || est.Geracao != geracao)
                    return false;
                config.UltimoEnvioMedicao = hoje;
                config.MedicaoEnviados.AddRange(chaves);
                if (config.MedicaoEnviados.Count > 500)
                    config.MedicaoEnviados.RemoveRange(0, config.MedicaoEnviados.Count - 500);
                save();
            }
            return true;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or OperationCanceledException or InvalidOperationException)
        {
            return false;
        }
    }

    // ------------------------------------------------------------------ agregado (download diário)
    /// <summary>Confere e reescreve o agregado só com os campos esperados e dentro das faixas; devolve null se algo estiver fora (o arquivo antigo fica).</summary>
    internal static JsonObject? ValidarAgregado(string json)
    {
        try
        {
            if (Encoding.UTF8.GetByteCount(json) > MaxAgregado || JsonNode.Parse(json) is not JsonObject raiz || raiz["v"]?.GetValue<int>() != 1 || raiz["celulas"] is not JsonArray celulas || celulas.Count > 2000)
                return null;
            var saida = new JsonArray();
            foreach (var item in celulas)
            {
                if (item is not JsonObject c || c["slug"] is not JsonValue sv || !sv.TryGetValue<string>(out var slug) || !SlugOk.IsMatch(slug))
                    return null;
                double? nmin = Num(c["nivelMin"]), nmax = Num(c["nivelMax"]), n = Num(c["n"]);
                if (nmin is null || nmax is null || n is null || nmin < 1 || nmax > 10000 || nmin > nmax || n < 0 || n > 1e7)
                    return null;
                // k: célula com menos de 5 instalações nunca entra (o Worker já não publica; aqui é a segunda barreira, e o arquivo continua válido).
                if (n < 5)
                    continue;
                var o = new JsonObject { ["slug"] = slug, ["nivelMin"] = nmin, ["nivelMax"] = nmax, ["n"] = n };
                foreach (string campo in new[] { "xpMin", "ouroMin", "abatesMin", "dropsMin" })
                {
                    if (c[campo] is not JsonObject m || Num(m["mediana"]) is not double med || Num(m["q1"]) is not double q1 || Num(m["q3"]) is not double q3)
                        return null;
                    if (med < 0 || q1 < 0 || q3 < 0 || med > 1e9 || q3 > 1e9 || q1 > q3)
                        return null;
                    o[campo] = new JsonObject { ["mediana"] = med, ["q1"] = q1, ["q3"] = q3 };
                }
                saida.Add(o);
            }
            return new JsonObject { ["v"] = 1, ["celulas"] = saida };
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException or FormatException)
        {
            return null;
        }
    }

    /// <summary>Baixa o agregado 1 vez por dia (só com a opção ligada) e guarda em agregado.json. Falha ou dado inválido: o arquivo antigo continua. Nunca lança.</summary>
    public static async Task<bool> BaixarAgregadoAsync(DeckConfig config, Action save, string pasta, CancellationToken cancel = default)
    {
        try
        {
            if (!config.MedicaoEnvio || !Servidor.Configurado)
                return false;
            string hoje = Hoje();
            if (config.UltimoDownloadAgregado == hoje)
                return false;
            var (est, geracao, cts) = Iniciar(config, cancel);
            using var ficha = cts;
            cancel = cts.Token;
            using var response = await Servidor.Http.GetAsync(Servidor.Url + "/agregado", HttpCompletionOption.ResponseHeadersRead, cancel);
            if (!response.IsSuccessStatusCode || response.Content.Headers.ContentLength > MaxAgregado)
                return false;
            await using var fluxo = await response.Content.ReadAsStreamAsync(cancel);
            using var ms = new MemoryStream();
            var buf = new byte[8192];
            int lido;
            while ((lido = await fluxo.ReadAsync(buf, cancel)) > 0)
            {
                ms.Write(buf, 0, lido);
                if (ms.Length > MaxAgregado)
                    return false;
            }
            var ok = ValidarAgregado(Encoding.UTF8.GetString(ms.ToArray()));
            if (ok is null)
                return false;
            AntesDeGravar?.Invoke();
            lock (est.Trava)
            {
                // Desligou durante o download: não grava o arquivo nem o dia.
                if (!config.MedicaoEnvio || est.Geracao != geracao)
                    return false;
                Directory.CreateDirectory(pasta);
                string arq = Path.Combine(pasta, "agregado.json"), tmp = arq + ".tmp";
                File.WriteAllText(tmp, ok.ToJsonString());
                File.Move(tmp, arq, true);
                config.UltimoDownloadAgregado = hoje;
                save();
            }
            return true;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or OperationCanceledException or InvalidOperationException or IOException or UnauthorizedAccessException)
        {
            return false;
        }
    }

    /// <summary>As células do agregado baixado para uma caçada (o simulador compara; nunca sobrescreve a medição da pessoa). Sem arquivo ou inválido: null.</summary>
    public static JsonNode? AgregadoDa(string pasta, string? slug)
    {
        try
        {
            string arq = Path.Combine(pasta, "agregado.json");
            if (string.IsNullOrEmpty(slug) || !SlugOk.IsMatch(slug) || !File.Exists(arq) || new FileInfo(arq).Length > MaxAgregado)
                return null;
            var ok = ValidarAgregado(File.ReadAllText(arq));
            if (ok is null)
                return null;
            var cels = new JsonArray();
            foreach (var c in ok["celulas"]!.AsArray())
                if (c!["slug"]!.GetValue<string>() == slug)
                    cels.Add(c.DeepClone());
            return new JsonObject { ["celulas"] = cels };
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException)
        {
            return null;
        }
    }
}
