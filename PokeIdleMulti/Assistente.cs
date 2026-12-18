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

    private static readonly string BaseScript = ReadScript();

    /// <summary>O script da página (assistente.js). A leitura ampla vai junto com o Modo assistente (um interruptor só): o script entra sempre completo, sem prefixo.</summary>
    public static string Script => Seguranca.AplicaTeste(BaseScript);

    /// <summary>A leitura ampla é uma coisa só com o Modo assistente: enquanto o script existe na página, ela está ligada.</summary>
    public static bool LeituraAmpla => true;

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

    // ---------------------------------------------------------------------------------------------------------------------
    // LEITURA AMPLA (segunda camada, depois do filtro do assistente.js). A regra da dona: nome de outro jogador e texto de conversa NUNCA
    // chegam ao disco; chat, amigos, bloqueios e autenticação nem contados. A proteção é por LISTA PERMITIDA (a mesma do assistente.js):
    // texto só em chave provada (docs/SIMULADOR-AMOSTRAS.md), dentro de objeto provado, no balde que a admite; o resto vira [jogador].
    // ---------------------------------------------------------------------------------------------------------------------
    private static readonly Regex SocialType = new(
        @"chat|amig|friend|bloq|block|\.dm\.|conversa|social|msg|mensag|message|whisper|sussurr|convite|comunidade|guild|clan|comercio\.(conversa|ler|enviar)|logout|vincul|twitch|kick|discord|canal|channel|global|correio|inbox|mural|notif|party|grupo|sala|fala|shout|denun|mute|report",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);
    // pm/dm como palavra inteira (não casa "pvpMensal"); sem IgnoreCase de propósito (o que segue o pm/dm não pode ser minúscula).
    private static readonly Regex SocialType2 = new(@"(^|[^a-zA-Z])(pm|dm)($|[^a-z])", RegexOptions.Compiled);
    private static readonly Regex SocialKey = new(@"chat|amig|friend|bloq|block|conversa|social|\bdm\b|mensag|msg|convite|text|texto|message|whisper|sussurr|fala|shout|sala", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    // Chave (normalizada) que guarda ou lista pessoas: tudo abaixo dela é mascarado. Igual ao PERSON_NORM do assistente.js.
    private static readonly Regex PersonNorm = new(
        @"nick|apelido|alcunha|jogador|player|particip|membro|member|inscrit|vencedor|perdedor|winner|loser|ocupante|morador|^alvo|^inimigo|enemy|^adv|rival|oponente|opponent|equipe|team|grupo|group|aliado|ally|personagem|character|parceiro|partner|ultimovisto|lastseen|usuario|user|owner|dono|autor|author|vendedor|seller|comprador|buyer|remetente|destinatario|lider|leader|treinador|trainer|^host|criador|creator|convidado|guest|guild|clan|friend|^de$|^para$|^from$|^to$|^tag$|^u$|^n$|^nm$|^lista$|^top$",
        RegexOptions.Compiled);

    // Os únicos tipos cujo NOME e CONTEÚDO a leitura ampla guarda (provados em docs/SIMULADOR-AMOSTRAS.md). Qualquer outro nome de tipo nunca vai ao disco.
    private static readonly HashSet<string> KnownTypes = new(StringComparer.Ordinal)
    {
        "welcome", "estado", "batalha", "batalha.morte", "pvp", "pong", "vivo", "shiny.captura", "ginasio", "campeonato", "showdown", "casas.lista",
        "raid", "raidFichas", "torre", "pvpTabela", "pvpMensal", "ranking", "perfil",
    };
    private static readonly string[] BucketNames = { "estado", "batalha", "drops", "pvp", "mercado", "outros", "desconhecido" };
    private static readonly HashSet<string> BattleEvents = new(StringComparer.Ordinal) { "spawn", "ataque", "morte", "outros" };

    // Objetos provados (por balde) cujos filhos diretos podem ter nome de pokémon, espécie, item ou golpe. O balde decide.
    private static readonly string[] ContBase = { "pokemon", "pokemons", "selvagem", "selvagens", "spawn", "especie", "species", "golpe", "move", "moves" };
    private static readonly Dictionary<string, HashSet<string>> Containers = new()
    {
        ["estado"] = new(ContBase.Concat(new[] { "ficha", "fichas", "item", "itens", "items", "drops" })),
        ["batalha"] = new(ContBase.Concat(new[] { "ev", "drops", "item", "itens", "items" })),
        ["drops"] = new(ContBase.Concat(new[] { "drops", "item", "itens", "items" })),
        ["pvp"] = new() { "pokemon", "pokemons" },
        ["outros"] = new() { "pokemon", "pokemons" },
    };
    private static readonly HashSet<string> NameKeys = new() { "nome", "name", "species", "especie", "item", "itemname", "itemnome", "golpe", "move" };
    private static readonly HashSet<string> SlugKeys = new() { "huntslug", "slug", "hunt", "cacada", "caca", "area", "regiao", "rota", "mapa", "map", "local" };
    private static readonly HashSet<string> ShortEnumKeys = new() { "quality", "potencia", "raridade", "rarity", "tier" };
    private static readonly Dictionary<string, HashSet<string>> EnumValues = new()
    {
        ["k"] = new() { "spawn", "ataque", "morte", "outro" },
        ["por"] = new() { "jogador", "selvagem" },
        ["quem"] = new() { "jogador", "selvagem" },
    };
    private static readonly HashSet<string> Elements = new(StringComparer.Ordinal)
    {
        "NORMAL", "FIRE", "WATER", "ELECTRIC", "GRASS", "ICE", "FIGHTING", "POISON", "GROUND", "FLYING", "PSYCHIC", "BUG", "ROCK", "GHOST", "DRAGON", "DARK", "STEEL", "FAIRY",
    };
    // VOCABULARIO DO JOGO (só nomes; o mesmo vocabulario.txt que o assistente.js embute, gerado por scripts/gerar-vocabulario.cjs): texto em chave de
    // nome/slug só é gravado se o valor existir aqui (ou no catálogo da sessão que o próprio welcome do jogo mandou). Fora disso vira [jogador].
    private static readonly HashSet<string> VocabNames = new(StringComparer.OrdinalIgnoreCase), VocabSlugs = new(StringComparer.OrdinalIgnoreCase), VocabRarities = new(StringComparer.OrdinalIgnoreCase);
    [ThreadStatic] private static HashSet<string>? _sessNames;
    [ThreadStatic] private static HashSet<string>? _sessSlugs;
    private static readonly bool VocabLoaded = LoadVocab(); // depois dos três conjuntos acima
    private static bool LoadVocab()
    {
        using var stream = typeof(Assistente).Assembly.GetManifestResourceStream("vocabulario.txt");
        if (stream is null)
            return false;
        using var reader = new StreamReader(stream);
        string? line;
        while ((line = reader.ReadLine()) is not null)
        {
            int i = line.IndexOf('\t');
            if (i < 1)
                continue;
            string v = line[(i + 1)..];
            (line[0] == 'n' ? VocabNames : line[0] == 's' ? VocabSlugs : VocabRarities).Add(v);
        }
        return VocabNames.Count > 0;
    }
    private static bool KnownName(string s) => VocabNames.Contains(s) || (_sessNames?.Contains(s) ?? false);
    private static bool KnownSlug(string s) => VocabSlugs.Contains(s) || KnownName(s) || (_sessSlugs?.Contains(s) ?? false);

    // CHAVES PERMITIDAS por balde (as mesmas do assistente.js, normalizadas): qualquer outra chave de objeto vira k0, k1... (nem o nome fica).
    private static readonly string[] KBattle = { "ev", "k", "por", "quem", "slot", "speciesid", "nome", "looktype", "level", "hp", "maxhp", "tipos", "golpe", "tipo", "pw", "dano", "ef", "stab", "hpalvo", "aoe", "xp", "xptreinador", "xppokemon", "lootboost", "ouro", "ouroloot", "drops" };
    private static readonly string[] KPoke = { "id", "speciesid", "nome", "name", "tipos", "level", "xp", "xpnivel", "xpproximo", "quality", "potencia", "shiny", "slot", "hp", "maxhp", "poder", "nota", "stats", "ivs", "refino", "tmelemental", "tmaoe", "helditemid", "starter", "caughtat", "atk", "def", "spa", "spd", "spe", "speed" };
    private static readonly string[] AllowedState = { "nick", "level", "nivel", "xp", "exp", "gold", "ouro", "gems", "gemas", "diamantes", "balls", "items", "itens", "activeId",
        "automation", "loja", "bonus", "mapa", "map", "local", "area", "regiao", "hunt", "cacada", "caca", "rota", "pvp", "vip",
        "servidorAgora", "shinies", "dex", "pokedex", "equipe", "time", "party", "time_ids", "stats", "estatisticas", "dinheiro",
        "fragmentos", "fragments", "ticket", "tickets", "boost", "xpBoost", "pokemonsMax", "caixaMax", "depositoMax",
        "passe", "diamonds", "orbs", "caixas", "pastas", "vitrine", "huntSlug", "outlandTier", "bonusXp", "xpShare", "xpNivel", "xpProximo",
        "chocadeira", "pkCoroa", "pkMedalha", "boss", "safari", "torre", "evento", "topCatch" };
    private static readonly Dictionary<string, HashSet<string>> AllowedKeys = BuildAllowedKeys();
    private static Dictionary<string, HashSet<string>> BuildAllowedKeys()
    {
        HashSet<string> Set(IEnumerable<string> a) => new(a.Select(NormalizeKey));
        var names = NameKeys.Concat(SlugKeys);
        return new()
        {
            ["estado"] = Set(names.Concat(ShortEnumKeys).Concat(AllowedState).Concat(KBattle).Concat(KPoke).Concat(Elements.Select(e => e.ToLowerInvariant())).Concat(Containers["estado"]).Concat(new[] {
                "estado", "selvagem", "balls", "servidoragora", "ondaseq", "bonusxp", "tr", "pk", "partes", "ate", "rank", "boosts", "loot", "pokexp", "fim",
                "bicicleta", "tenho", "lista", "equipada", "equipadarar", "trocaliberaem", "intervalotrocams", "casa", "maxememuso", "dentro", "hunts", "outlandtiers", "mega", "bicicletas", "casas", "multhpselvagem",
                "multdanoselvagem", "ampliacaohunt", "xpshareequipe", "pct", "potencias", "tabelatipos", "slug", "especies", "pontos", "megapokeid", "custo", "chance", "raridade", "velocidade", "xpshare", "bonecos", "tier", "mult", "huntslug", "quantidade", "qtd" })),
            ["batalha"] = Set(names.Concat(KBattle).Concat(Containers["batalha"]).Concat(new[] { "id", "quantidade", "qtd", "chance" })),
            ["drops"] = Set(names.Concat(KBattle).Concat(Containers["drops"]).Concat(new[] { "id", "quantidade", "qtd", "chance", "huntslug" })),
            ["pvp"] = Set(NameKeys.Concat(new[] { "fila", "na", "desde", "tamanho", "cooldownms", "filaretomada", "filaauto", "pokemon", "pokemons", "id", "speciesid", "nome", "level", "tipos" })),
            ["outros"] = Set(NameKeys.Concat(new[] { "pokemon", "pokemons", "id", "speciesid", "nome", "level", "tipos", "nick" })),
        };
    }
    private static readonly Regex PlainKey = new(@"^[A-Za-z][A-Za-z0-9_]{0,39}$", RegexOptions.Compiled);
    private static bool KeyAllowed(string raw, string norm, string bucket) => PlainKey.IsMatch(raw) && AllowedKeys.TryGetValue(bucket, out var set) && set.Contains(norm);
    private static readonly Regex GradeValue = new(@"^(SSS|SS|S|A|B|C|D|E|F)\+{0,2}$", RegexOptions.Compiled);

    private static readonly Regex NameValue = new(@"^[\p{L}\p{N}][\p{L}\p{N} .'+\-]{0,39}$", RegexOptions.Compiled);
    private static readonly Regex SessionSlugShape = new(@"[_\-0-9]", RegexOptions.Compiled);
    private static readonly Regex SlugValue = new(@"^[a-z0-9][a-z0-9_\-]{0,39}$", RegexOptions.Compiled);
    private static readonly Regex ShortEnumValue = new(@"^[A-Za-z0-9+]{1,12}$", RegexOptions.Compiled);
    private static readonly Regex IsoDate = new(@"^\d{4}-\d{2}-\d{2}T[\d:.]{6,16}(Z|[+-]\d{2}:\d{2})$", RegexOptions.Compiled);
    private static readonly Regex CountNote = new(@"^\[\+?\d+ (textos|itens)\]$", RegexOptions.Compiled);
    private static readonly Regex AccountFile = new(@"^conta-\d{1,2}-leitura\.json$", RegexOptions.Compiled);

    public const int LeituraSchema = 1;
    public const string IndexFile = "indice.json";

    /// <summary>A linha de uma conta no indice.json: arquivo, tipos provados (balde, contagem, tamanho, horários), total dos desconhecidos, tamanho por balde e os contadores da batalha.</summary>
    public static JsonNode IndexEntry(int account, string file, JsonObject leitura) => new JsonObject
    {
        ["conta"] = account,
        ["arquivo"] = file,
        ["versaoEsquema"] = leitura["esquema"]?.DeepClone(),
        ["geradoEm"] = leitura["geradoEm"]?.DeepClone(),
        ["tipos"] = leitura["indice"]?["tipos"]?.DeepClone(),
        ["desconhecido"] = leitura["indice"]?["desconhecido"]?.DeepClone(),
        ["baldes"] = BucketSizes(leitura["baldes"]),
        ["batalha"] = leitura["contadores"]?["batalha"]?.DeepClone(),
    };

    private static JsonObject BucketSizes(JsonNode? baldes)
    {
        var sizes = new JsonObject();
        if (baldes is JsonObject o)
            foreach (var (name, b) in o)
                sizes[name] = new JsonObject { ["n"] = b?["n"]?.DeepClone(), ["bytes"] = b?["bytes"]?.DeepClone(), ["guardadosBytes"] = b?["guardadosBytes"]?.DeepClone(), ["itens"] = (b?["itens"] as JsonArray)?.Count ?? 0 };
        return sizes;
    }

    /// <summary>Tipo de mensagem que a leitura ampla nunca guarda (social, autenticação ou com cara de segredo).</summary>
    public static bool IsDiscardedType(string type) => SocialType.IsMatch(type) || SocialType2.IsMatch(type) || SecretKey.IsMatch(type);

    /// <summary>Só estes tipos têm o nome e o conteúdo guardados (lista permitida).</summary>
    public static bool IsKnownType(string type) => KnownTypes.Contains(type);

    /// <summary>Normaliza a chave: minúsculas, sem acento, sem espaço, "_", "-" nem ".".</summary>
    public static string NormalizeKey(string key)
    {
        var sb = new System.Text.StringBuilder(key.Length);
        foreach (char c in key.Normalize(System.Text.NormalizationForm.FormD))
        {
            if (System.Globalization.CharUnicodeInfo.GetUnicodeCategory(c) == System.Globalization.UnicodeCategory.NonSpacingMark || char.IsWhiteSpace(c) || c is '_' or '-' or '.')
                continue;
            sb.Append(char.ToLowerInvariant(c));
        }
        return sb.ToString();
    }

    private readonly record struct Ctx(string Bucket, bool Cont, bool Mask);

    private static bool DropKey(string raw, string norm) =>
        raw.Length > 40 || raw == "__proto__" || SecretKey.IsMatch(raw) || SecretKey.IsMatch(norm) || SocialKey.IsMatch(raw) || SocialKey.IsMatch(norm);

    /// <summary>O texto desta chave pode ser gravado? (lista permitida; ctx.Cont = o objeto que contém a chave é um objeto provado.)</summary>
    private static bool TextOk(string norm, string s, Ctx ctx)
    {
        if (ctx.Mask || PersonNorm.IsMatch(norm))
            return false;
        if (Elements.Contains(s))
            return true;
        string b = ctx.Bucket;
        if (EnumValues.TryGetValue(norm, out var en) && (b == "batalha" || b == "drops"))
            return en.Contains(s);
        if (ctx.Cont && NameKeys.Contains(norm) && NameValue.IsMatch(s) && KnownName(s)) // só nome que existe no vocabulário do jogo
            return true;
        if (b is "estado" or "batalha" or "drops")
        {
            if (SlugKeys.Contains(norm) && SlugValue.IsMatch(s) && KnownSlug(s)) // só slug/nome que existe no vocabulário do jogo
                return true;
            if (ctx.Cont && b == "estado" && ShortEnumKeys.Contains(norm) && (VocabRarities.Contains(s) || GradeValue.IsMatch(s)))
                return true;
        }
        return false;
    }

    /// <summary>O conteúdo de uma mensagem guardada (o "dados" de um item do anel de um balde), por lista permitida. Público para o teste.</summary>
    public static JsonNode? CleanContent(JsonNode? node, string bucket) =>
        ContentNode(node, 0, new Ctx(bucket, bucket == "drops", false));

    private static JsonNode? ContentNode(JsonNode? n, int depth, Ctx ctx)
    {
        switch (n)
        {
            case null:
                return null;
            case JsonObject obj:
                if (depth >= 8)
                    return null;
                var copy = new JsonObject();
                int count = 0, idx = 0;
                foreach (var (k, child) in obj)
                {
                    string norm = NormalizeKey(k);
                    if (k != "[+chaves]" && DropKey(k, norm))
                        continue;
                    if (++count > 60) { copy["[+chaves]"] = true; break; }
                    string key = k == "[+chaves]" ? k : (!ctx.Mask && KeyAllowed(k, norm, ctx.Bucket)) ? k : "k" + idx++; // fora da lista permitida do balde (ou abaixo de pessoa): nem o nome fica
                    if (child is JsonValue sv && sv.TryGetValue<string>(out var str))
                    {
                        copy[key] = IsSecretText(str) ? "[removido]" : TextOk(norm, str, ctx) ? JsonValue.Create(str.Length > 80 ? str[..80] : str) : "[jogador]";
                        continue;
                    }
                    bool person = ctx.Mask || PersonNorm.IsMatch(norm);
                    bool cont = !person && Containers.TryGetValue(ctx.Bucket, out var set) && set.Contains(norm);
                    copy[key] = ContentNode(child, depth + 1, new Ctx(ctx.Bucket, cont, person));
                }
                return copy;
            case JsonArray arr:
                if (depth >= 8)
                    return null;
                var list = new JsonArray();
                int texts = 0;
                foreach (var child in arr)
                {
                    if (child is JsonValue sv && sv.TryGetValue<string>(out var str))
                    {
                        if (CountNote.IsMatch(str))
                            list.Add(str);
                        else if (!ctx.Mask && !IsSecretText(str) && (Elements.Contains(str) || (ctx.Cont && NameValue.IsMatch(str) && KnownName(str))))
                            list.Add(str);
                        else
                            texts++;
                    }
                    else
                        list.Add(ContentNode(child, depth + 1, ctx));
                }
                if (texts > 0)
                    list.Add($"[{texts} textos]");
                return list;
            case JsonValue v when v.TryGetValue<string>(out _):
                return "[jogador]"; // texto solto, sem chave provada
            default:
                return n.DeepClone();
        }
    }

    /// <summary>
    /// O arquivo de leitura de uma conta (ou o índice): a ESTRUTURA só admite chaves simples, tipos provados, os baldes fixos, os eventos provados e
    /// datas; o conteúdo guardado (campo "dados" do anel) passa por <see cref="CleanContent"/>. Segredo sai por Clean() no fim.
    /// </summary>
    public static JsonNode? CleanLeitura(JsonNode? node)
    {
        // O catálogo da sessão (nomes/slugs que o welcome do jogo declarou e a lista embutida não tem) vem junto do arquivo; só vale o que tem forma de nome/slug.
        _sessNames = new(StringComparer.OrdinalIgnoreCase);
        _sessSlugs = new(StringComparer.OrdinalIgnoreCase);
        try
        {
            // Só os SLUGS (forma de slug de caçada: minúsculas com "_", "-" ou dígito, sem espaço, até 40 caracteres, no máximo 4000) valem; os NOMES da sessão
            // são ignorados de propósito (um nome de espécie/item de duas palavras é igual a um nome de pessoa): nome só pelo vocabulário embutido.
            if (node is JsonObject root && root["vocabularioSessao"] is JsonObject voc && voc["slugs"] is JsonArray ss)
                foreach (var x in ss.Take(4000))
                    if (x is JsonValue v && v.TryGetValue<string>(out var t) && SlugValue.IsMatch(t) && SessionSlugShape.IsMatch(t) && !IsSecretText(t)) _sessSlugs.Add(t);
            return Clean(Struct(node, null, null));
        }
        finally
        {
            _sessNames = null;
            _sessSlugs = null;
        }
    }

    // Lista FECHADA de chaves por nível da estrutura (as que o assistente.js e o IndexEntry realmente emitem): chave -> tipo do filho (null = folha).
    private static readonly string[] CountKeys = { "n", "bytes", "max", "primeira", "ultima" };
    private static readonly Dictionary<string, Dictionary<string, string?>> Shape = BuildShape();

    private static Dictionary<string, Dictionary<string, string?>> BuildShape()
    {
        static Dictionary<string, string?> D(params (string, string?)[] kv) => kv.ToDictionary(x => x.Item1, x => x.Item2);
        var batalha = new List<(string, string?)>();
        foreach (var k in new[] { "abates", "xpGanho", "xpTreinador", "xpPokemon", "ouroGanho", "danoJogador", "golpesJogador", "ataquesOutros", "dropsVistos" })
            batalha.Add((k, null));
        batalha.Add(("eventos", "eventos"));
        batalha.Add(("selvagens", "selvagens"));
        batalha.Add(("tempoEntreAbatesMs", "tempo"));
        return new()
        {
            ["root"] = D(("esquema", null), ("ativa", null), ("geradoEm", null), ("gravadoEm", null), ("aviso", null), ("contadores", "contadores"), ("baldes", "baldes"), ("indice", "indice"), ("contas", "conta")),
            ["contadores"] = D(("batalha", "batalha")),
            ["batalha"] = D(batalha.ToArray()),
            ["eventos"] = D(("spawn", null), ("ataque", null), ("morte", null), ("outros", null)),
            ["selvagens"] = D(("vistos", null), ("nivelMin", null), ("nivelMax", null), ("nivelMedio", null), ("vidaMaxMedia", null), ("vidaMaxMaior", null)),
            ["tempo"] = D(("amostras", null), ("medio", null), ("min", null), ("max", null)),
            ["baldes"] = BucketNames.ToDictionary(b => b, _ => (string?)"balde"),
            ["balde"] = D(("n", null), ("bytes", null), ("guardadosBytes", null), ("itens", "ring")),
            ["indice"] = D(("tipos", "tipos"), ("desconhecido", "desc")),
            ["tipos"] = KnownTypes.ToDictionary(t => t, _ => (string?)"tipo"),
            ["tipo"] = D(("balde", null), ("n", null), ("bytes", null), ("max", null), ("primeira", null), ("ultima", null)),
            ["desc"] = D(CountKeys.Select(k => (k, (string?)null)).ToArray()),
            ["conta"] = D(("conta", null), ("arquivo", null), ("versaoEsquema", null), ("geradoEm", null), ("tipos", "tipos"), ("desconhecido", "desc"), ("baldes", "baldes"), ("batalha", "batalha")),
            ["ring"] = D(("em", null), ("t", null), ("n", null), ("dados", null)),
        };
    }

    private static JsonNode? Struct(JsonNode? n, string? key, string? bucket, string kind = "root")
    {
        switch (n)
        {
            case JsonObject obj:
                var copy = new JsonObject();
                if (!Shape.TryGetValue(kind, out var allowed))
                    return copy; // objeto onde a estrutura não admite objeto: nada passa
                foreach (var (k, child) in obj)
                {
                    if (kind == "root" && k == "vocabularioSessao") // consumido em CleanLeitura; não vai ao disco
                        continue;
                    if (!allowed.TryGetValue(k, out string? childKind))
                        continue; // chave fora da lista fechada do nível (inclui tipo de mensagem não provado e nome de balde inventado)
                    string? b = kind == "baldes" ? k : bucket;
                    copy[k] = Struct(child, k, b, childKind ?? "folha");
                }
                return copy;
            case JsonArray arr:
                var list = new JsonArray();
                foreach (var child in arr)
                {
                    if (kind == "ring" && bucket is not null && child is JsonObject item)
                    {
                        // o anel de um balde: só tipo provado, com o conteúdo pela lista permitida
                        if (!(item["t"] is JsonValue tv && tv.TryGetValue<string>(out var t)) || IsDiscardedType(t) || !IsKnownType(t))
                            continue;
                        var one = new JsonObject();
                        foreach (var (k, v) in item)
                            if (k == "dados")
                                one[k] = CleanContent(v, bucket);
                            else if (k is "em" or "t" or "n")
                                one[k] = Struct(v, k, bucket, "folha");
                        list.Add(one);
                    }
                    else if (kind == "conta" || kind == "ring" || kind == "folha")
                        list.Add(kind == "conta" ? Struct(child, key, bucket, "conta") : Struct(child, key, bucket, "folha"));
                }
                return list;
            case JsonValue v when v.TryGetValue<string>(out var s):
                return StructText(key, s) ? JsonValue.Create(s) : "[jogador]";
            default:
                return n?.DeepClone();
        }
    }

    /// <summary>Texto na parte estrutural: só data, o aviso fixo, o nome do arquivo da conta, o nome de balde e o nome de tipo provado.</summary>
    private static bool StructText(string? key, string s) => key switch
    {
        "em" or "primeira" or "ultima" or "geradoEm" or "gravadoEm" => IsoDate.IsMatch(s),
        "aviso" => s.StartsWith("Chat, amigos, bloqueios e autenticação não são lidos", StringComparison.Ordinal) && s.Length < 200,
        "arquivo" => AccountFile.IsMatch(s),
        "balde" => BucketNames.Contains(s),
        "t" => IsKnownType(s),
        _ => false,
    };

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
        "ginasios", "torneio", "casas", "bosses", "torre", "pvp", "pokedex", "loja", "mapa", "wiki", "inventario", "passe", "resumo", "anomalias", "cacada" };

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
                return (verb, 0, "leitura total desligada (ligue o Modo assistente no menu Configurações: ele liga a leitura junto)");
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
        // Anomalias e sugestão de caçada (IA local, 0.9): leem só arquivos do próprio PC e não aceitam parâmetro nenhum (o verbo sozinho).
        if (verb is "anomalias" or "cacada")
            return (verb, 0, line.Trim().Contains(' ') || line.Contains('=') ? "esta consulta não aceita parâmetros: peça só \"" + verb + "\"" : null);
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
        // Um arquivo ainda aberto por outro programa (o Claude do usuário) pode segurar a pasta por instantes: tenta de novo algumas vezes.
        for (int tentativa = 0; tentativa < 3; tentativa++)
        {
            try
            {
                if (Directory.Exists(Folder))
                    Directory.Delete(Folder, recursive: true);
                return;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                if (tentativa < 2)
                    Thread.Sleep(150);
            }
        }
    }

    private static string ReadScript()
    {
        using var stream = typeof(Assistente).Assembly.GetManifestResourceStream("assistente.js")!;
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }
}
