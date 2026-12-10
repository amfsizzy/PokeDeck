using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace PokeIdleMulti;

/// <summary>
/// Modo assistente (SÓ LEITURA): o que é gravado em <c>assistente\</c> (pasta de dados do deck) para o assistente da pessoa ler o
/// estado das contas. Nada periódico: só grava quando existe o pedido <c>pedido.txt</c>. Aqui ficam o filtro final (segunda
/// camada depois do filtro de permitidos do assistente.js), a escrita atômica e a pasta.
/// </summary>
internal static class Assistente
{
    public const string RequestFile = "pedido.txt";

    /// <summary>O script da página (assistente.js).</summary>
    public static string Script { get; } = ReadScript();

    public const string SnapshotScript =
        "(() => { try { return window.__deckAssist ? window.__deckAssist.snapshot() : null; } catch (e) { return null; } })()";

    public static string Folder => Path.Combine(AppPaths.DataRoot, "assistente");

    // Chave com cara de segredo (a mesma regra do assistente.js): removida em qualquer nível.
    private static readonly Regex SecretKey = new(
        @"token|cookie|senha|pass(wd|word)?|secret|auth|bearer|sess|(?<!specie)sid$|^sid|jwt|credential|e-?mail|mail|api[_-]?key|csrf|xsrf|hash|signature|assinatura|^ip$|ipaddr|fingerprint|device|oauth|code$|^code|refresh|nonce|salt|login",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    // Texto com cara de segredo: trocado por [removido].
    private static readonly Regex[] SecretValue =
    {
        new(@"eyJ[\w-]{8,}\.[\w-]{8,}", RegexOptions.Compiled),
        new(@"[^\s@]+@[^\s@]+\.[^\s@]+", RegexOptions.Compiled),
        new(@"bearer\s", RegexOptions.IgnoreCase | RegexOptions.Compiled),
        new(@"auth-?token|set-cookie|session[-_ ]?id|password|senha:", RegexOptions.IgnoreCase | RegexOptions.Compiled),
        new(@"^[A-Za-z0-9_\-+/=]{40,}$", RegexOptions.Compiled),
        new(@"^[0-9a-f]{32,}$", RegexOptions.IgnoreCase | RegexOptions.Compiled),
        new(@"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", RegexOptions.IgnoreCase | RegexOptions.Compiled),
    };

    public static bool IsSecretText(string text) => SecretValue.Any(re => re.IsMatch(text));

    /// <summary>Copia o JSON tirando as chaves com cara de segredo e trocando por [removido] os textos com cara de segredo.</summary>
    public static JsonNode? Clean(JsonNode? node)
    {
        switch (node)
        {
            case JsonObject obj:
                var copy = new JsonObject();
                foreach (var (key, child) in obj)
                    if (key.Length <= 40 && !SecretKey.IsMatch(key))
                        copy[key] = Clean(child);
                return copy;
            case JsonArray arr:
                var list = new JsonArray();
                foreach (var child in arr)
                    list.Add(Clean(child));
                return list;
            case JsonValue value when value.TryGetValue<string>(out var s):
                if (s.Length > 400)
                    s = s[..400];
                return JsonValue.Create(IsSecretText(s) ? "[removido]" : s);
            default:
                return node?.DeepClone();
        }
    }

    /// <summary>Uma linha de log só vai se não tiver cara de segredo.</summary>
    public static IEnumerable<string> CleanLines(IEnumerable<string> lines) =>
        lines.Where(l => !Regex.IsMatch(l, @"token|cookie|senha|password|bearer|auth|sess|e-?mail|@[\w-]+\.\w+", RegexOptions.IgnoreCase))
             .Select(l => l.Length > 300 ? l[..300] : l);

    /// <summary>Escrita atômica: grava num .tmp e troca (quem lê nunca vê o arquivo pela metade).</summary>
    public static void WriteAtomic(string path, string text)
    {
        string tmp = path + ".tmp";
        File.WriteAllText(tmp, text, new System.Text.UTF8Encoding(false));
        File.Move(tmp, path, overwrite: true);
    }

    public static string ToText(JsonNode node) =>
        node.ToJsonString(new JsonSerializerOptions { WriteIndented = false, Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping });

    // ---------------------------------------------------------------------------------------------------------------------
    // CONSULTAS (só leitura): o pedido.txt pode ter linhas `verbo conta=N chave=valor`. Aqui: separar as linhas de consulta, a
    // primeira camada da lista de permitidos (só estes verbos), o limite por conta e os nomes dos arquivos. A segunda camada
    // (mensagem exata, campos e valores) fica no assistente.js, que é o único que fala com o jogo.
    // ---------------------------------------------------------------------------------------------------------------------

    /// <summary>Os únicos pedidos de consulta aceitos (nenhum deles compra, vende, anuncia, cancela, troca ou move pokémon).</summary>
    public static readonly string[] QueryVerbs = { "mercado", "precos", "ranking", "perfil", "guilda",
        "ginasios", "torneio", "casas", "bosses", "torre", "pvp", "pokedex", "loja", "mapa", "wiki", "inventario", "passe", "resumo" };

    /// <summary>As únicas ações do verbo `tela` (Leitura total): navegar e ler. Nenhuma compra, venda, anúncio ou confirmação existe aqui.</summary>
    public static readonly string[] TelaActions = { "abrir", "aba", "rolar", "pagina", "ler", "ofertas", "ficha", "comparar", "fechar", "buscar", "capturar" };

    public const string QueryLogFile = "consultas.log";
    public const int QueryGapSeconds = 3;
    public const int QueryHourMax = 120;
    private const int QueryFilesKept = 60;

    /// <summary>As linhas de consulta do pedido: com `=` ou começando por verbo de consulta. Texto livre (sem `=`) não é consulta (pede o instantâneo).</summary>
    public static List<string> QueryLines(string? text)
    {
        var lines = new List<string>();
        foreach (string raw in (text ?? "").Split('\n'))
        {
            string line = raw.Trim();
            if (line.Length == 0 || line.StartsWith('#'))
                continue;
            string first = line.Split(' ', 2)[0].ToLowerInvariant();
            if (line.Contains('=') || QueryVerbs.Contains(first))
                lines.Add(line);
        }
        return lines;
    }

    /// <summary>Verbo, conta (1..4) e motivo da recusa (null se está tudo certo) de uma linha de consulta.</summary>
    public static (string Verb, int Account, string? Refusal) ParseQuery(string line, int accounts, bool leitura = false)
    {
        string verb = line.Split(' ', 2)[0].ToLowerInvariant();
        if (verb == "tela")
        {
            // Leitura total: só com a pílula ligada; a ação precisa estar na lista fechada (a segunda camada, com os seletores e o veto, é o leitura.js).
            if (!leitura)
                return (verb, 0, "leitura total desligada (ligue a pílula Leitura no menu, ao lado do Modo assistente)");
            // Chave repetida (ex.: acao=ler acao=comprar): o C# validaria a primeira e o leitura.js usaria a última. Recusa nos dois lados.
            // Valores entre aspas não contam como chaves: `nome="x conta=2"` não pode mudar a conta nem a ação.
            string semAspas = Regex.Replace(line, "\"[^\"]*\"", "\"\"");
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (Match kv in Regex.Matches(line, @"([A-Za-z]+)=(?:""[^""]*""|\S*)"))
                if (!seen.Add(kv.Groups[1].Value))
                    return (verb, 0, "chave repetida no pedido: " + Short(kv.Groups[1].Value, 20) + "= (use cada campo uma vez só)");
            var a = Regex.Match(semAspas, @"(?:^|\s)acao=([A-Za-z]+)(?:\s|$)", RegexOptions.IgnoreCase);
            if (!a.Success || !TelaActions.Contains(a.Groups[1].Value.ToLowerInvariant()))
                return (verb, 0, "ação de tela não permitida: " + Short(a.Success ? a.Groups[1].Value : "(faltou acao=)", 20));
            var c = Regex.Match(semAspas, @"(?:^|\s)conta=(\d+)(?:\s|$)", RegexOptions.IgnoreCase);
            if (!c.Success || !int.TryParse(c.Groups[1].Value, out int acc) || acc < 1 || acc > accounts)
                return (verb, 0, "falta conta=N (1 a " + accounts + ")");
            return (verb, acc, null);
        }
        if (!QueryVerbs.Contains(verb))
            return (verb, 0, "consulta não permitida: " + Short(verb, 30));
        // O resumo da noite é do próprio deck (lê o diário local, não fala com o jogo): não pede conta.
        if (verb == "resumo")
            return (verb, 0, null);
        var m = Regex.Match(line, @"(?:^|\s)conta=(\d+)(?:\s|$)", RegexOptions.IgnoreCase);
        if (!m.Success)
            return (verb, 0, "falta conta=N (1 a " + accounts + ")");
        if (!int.TryParse(m.Groups[1].Value, out int account) || account < 1 || account > accounts)
            return (verb, 0, "conta inválida (1 a " + accounts + ")");
        return (verb, account, null);
    }

    private static string Short(string text, int max) => text.Length <= max ? text : text[..max];

    /// <summary>Limite por conta: 1 consulta a cada 3 s e 120 por hora. Só a thread da janela usa (um pedido por vez).</summary>
    public sealed class QueryGate
    {
        private readonly Dictionary<int, DateTime> _last = new();
        private readonly Dictionary<int, Queue<DateTime>> _hour = new();

        /// <summary>null = pode (e `wait` é quanto esperar antes); texto = recusada (limite da hora).</summary>
        public string? TryAcquire(int account, DateTime now, out TimeSpan wait)
        {
            wait = TimeSpan.Zero;
            if (!_hour.TryGetValue(account, out var queue))
                _hour[account] = queue = new Queue<DateTime>();
            while (queue.Count > 0 && now - queue.Peek() > TimeSpan.FromHours(1))
                queue.Dequeue();
            if (queue.Count >= QueryHourMax)
                return $"limite de {QueryHourMax} consultas por hora nesta conta (a próxima vaga abre em {Math.Ceiling((TimeSpan.FromHours(1) - (now - queue.Peek())).TotalMinutes)} min)";
            if (_last.TryGetValue(account, out var last))
            {
                var due = last + TimeSpan.FromSeconds(QueryGapSeconds) - now;
                if (due > TimeSpan.Zero)
                    wait = due;
            }
            _last[account] = now + wait;
            queue.Enqueue(now + wait);
            return null;
        }
    }

    /// <summary>consulta-&lt;verbo&gt;-&lt;busca&gt;-&lt;hora&gt;.json (a busca vira letras, números e hífen).</summary>
    public static string QueryFileName(string verb, string line, DateTime now)
    {
        string key = "";
        foreach (string name in new[] { "busca", "especie", "vendedor", "nick", "nome", "aba", "tipo", "raridade", "id", "pagina", "alvo", "acao", "conta" })
        {
            var m = Regex.Match(line, @"(?:^|\s)" + name + @"=(?:""([^""]*)""|(\S*))", RegexOptions.IgnoreCase);
            if (m.Success && (m.Groups[1].Value + m.Groups[2].Value).Length > 0)
            {
                key = m.Groups[1].Value + m.Groups[2].Value;
                break;
            }
        }
        string slug = Regex.Replace(key.ToLowerInvariant().Normalize(System.Text.NormalizationForm.FormD), @"[^a-z0-9]+", "-").Trim('-');
        if (slug.Length > 24)
            slug = slug[..24].Trim('-');
        string safeVerb = Regex.IsMatch(verb, @"^[a-z]{1,12}$") ? verb : "recusada";
        return $"consulta-{safeVerb}-{(slug.Length > 0 ? slug + "-" : "")}{now:yyyyMMdd-HHmmss-fff}.json";
    }

    /// <summary>Uma linha no consultas.log (hora, resultado, pedido). O log some junto com a pasta quando o modo desliga.</summary>
    public static void LogQuery(string result, string line, string? note)
    {
        try
        {
            Directory.CreateDirectory(Folder);
            string text = $"{DateTime.Now:o} {result} | {Regex.Replace(Short(line, 300), @"[\u0000-\u001f]", " ")}" + (note is null ? "" : " | " + Short(note, 200));
            File.AppendAllText(Path.Combine(Folder, QueryLogFile), text + Environment.NewLine, new System.Text.UTF8Encoding(false));
        }
        catch (IOException)
        {
        }
    }

    /// <summary>Mantém só as últimas consultas gravadas (as mais antigas somem).</summary>
    public static void PruneQueryFiles()
    {
        try
        {
            var old = new DirectoryInfo(Folder).GetFiles("consulta-*.json").OrderByDescending(f => f.LastWriteTimeUtc).Skip(QueryFilesKept);
            foreach (var file in old)
                file.Delete();
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
        }
    }

    /// <summary>Apaga a pasta assistente inteira (modo desligado).</summary>
    public static void DeleteFolder()
    {
        try
        {
            if (Directory.Exists(Folder))
                Directory.Delete(Folder, recursive: true);
        }
        catch (IOException)
        {
        }
        catch (UnauthorizedAccessException)
        {
        }
    }

    private static string ReadScript()
    {
        using var stream = typeof(Assistente).Assembly.GetManifestResourceStream("assistente.js")!;
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }
}
