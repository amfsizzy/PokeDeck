using System.Text.Json;

namespace PokeIdleMulti;

/// <summary>
/// "Importar do PokeMulti": COPIA uma conta (o perfil do navegador com o login do jogo e a configuração dela: lives,
/// recompra, voto etc.) da pasta de dados do PokeMulti para um espaço (1 a 4) do PokeDeck. Nunca move nem apaga nada na
/// origem, e lê tudo com compartilhamento total, então funciona com o PokeMulti aberto (arquivos que o navegador trava
/// são ignorados e contados no relatório).
/// </summary>
internal static class MultiImport
{
    /// <summary>Pastas de cache do navegador: pesadas e refeitas sozinhas, não vale copiar.</summary>
    private static readonly string[] SkipDirs =
    {
        "Cache", "Code Cache", "GPUCache", "DawnCache", "DawnGraphiteCache", "DawnWebGPUCache", "GrShaderCache", "GraphiteDawnCache",
        "ShaderCache", "Service Worker\\CacheStorage", "Crashpad", "BrowserMetrics",
    };

    public static string DefaultSource => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PokeIdleMulti");

    public sealed record Result(int Files, int Skipped, long Bytes, string Account, bool LocalStateCopied, string Notes);

    /// <summary>Os nomes das contas do deck.json do PokeMulti (para a pessoa escolher).</summary>
    public static string[] AccountNames(string source)
    {
        var config = DeckConfig.Load(Path.Combine(source, "deck.json"));
        return config.AccountNames;
    }

    /// <param name="source">A pasta de dados do PokeMulti (a que tem o deck.json e o WebView2).</param>
    /// <param name="from">Conta de origem, 0 a 3.</param>
    /// <param name="to">Espaço de destino no PokeDeck, 0 a 3.</param>
    /// <param name="live">A configuração em uso pelo deck aberto, se houver.</param>
    /// <param name="onlyImported">Deixa desligados os outros espaços (instância de teste com uma conta só).</param>
    /// <param name="keepLives">Liga as lives no espaço de destino (no PokeMulti só a conta principal costuma tê-las).</param>
    public static Result Import(string source, string dest, int from, int to, bool onlyImported, bool keepLives, DeckConfig? live = null)
    {
        if (from is < 0 or > 3 || to is < 0 or > 3)
            throw new ArgumentOutOfRangeException(nameof(from), "contas vão de 1 a 4");
        if (Path.GetFullPath(source).TrimEnd('\\').Equals(Path.GetFullPath(dest).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("a origem e o destino são a mesma pasta");

        var src = DeckConfig.Load(Path.Combine(source, "deck.json"));
        string destConfigPath = Path.Combine(dest, "deck.json");
        // Com o deck aberto, mexe na configuração que está na memória dele (senão ela sobrescreveria esta ao salvar).
        var dst = live ?? (File.Exists(destConfigPath) ? DeckConfig.Load(destConfigPath) : new DeckConfig());

        // 1. A configuração da conta (por posição) e as listas de canais, que valem para o deck todo.
        dst.AccountNames[to] = src.AccountNames[from];
        dst.Zoom[to] = src.Zoom[from];
        dst.Muted[to] = src.Muted[from];
        dst.Off[to] = false;
        dst.BonusGuard[to] = src.BonusGuard[from];
        dst.Kick[to] = src.Kick[from];
        dst.Twitch[to] = src.Twitch[from];
        dst.Restock[to] = src.Restock[from];
        dst.Pvp[to] = src.Pvp[from];
        dst.PvpScreen[to] = src.PvpScreen[from];
        dst.PvpSpeed[to] = src.PvpSpeed[from];
        dst.RedeemKick[to] = src.RedeemKick[from];
        dst.RedeemTwitch[to] = src.RedeemTwitch[from];
        dst.TwitchChannels = src.TwitchChannels.ToList();
        dst.KickChannels = src.KickChannels.ToList();
        dst.TwitchLives = src.TwitchLives;
        dst.KickLives = src.KickLives;
        dst.ClaimTwitchBonus = src.ClaimTwitchBonus;
        dst.ReduceMotion = src.ReduceMotion;
        dst.GameFps = src.GameFps;
        dst.SpriteMs = src.SpriteMs;
        dst.Ultra = src.Ultra;
        // Economia por conta do PokeDeck: a conta importada leva o que o PokeMulti usava (valor único dele).
        dst.EnsureEconomy(); src.EnsureEconomy();
        dst.UltraBy![to] = src.UltraBy![from];
        dst.ReduceMotionBy![to] = src.ReduceMotionBy![from];
        dst.GameFpsBy![to] = src.GameFpsBy![from];
        dst.SpriteMsBy![to] = src.SpriteMsBy![from];
        dst.Focused = to;
        dst.Layout = DeckLayout.Focus;
        if (onlyImported)
            for (int i = 0; i < dst.Off.Length; i++)
                dst.Off[i] = i != to;
        bool hadLives = src.LivesAccounts.Contains(from + 1);
        if (keepLives || hadLives)
        {
            if (!dst.LivesAccounts.Contains(to + 1))
                dst.LivesAccounts.Add(to + 1);
        }
        if (onlyImported)
            dst.LivesAccounts = keepLives || hadLives ? new List<int> { to + 1 } : new List<int>();
        dst.Save(destConfigPath);

        // 2. O perfil do navegador: é nele que o login do jogo fica (cookies e armazenamento local).
        string srcRoot = Path.Combine(source, "WebView2", "EBWebView");
        string dstRoot = Path.Combine(dest, "WebView2", "EBWebView");
        string srcProfile = Path.Combine(srcRoot, $"WV2Profile_conta{from + 1}");
        string dstProfile = Path.Combine(dstRoot, $"WV2Profile_conta{to + 1}");
        if (!Directory.Exists(srcProfile))
            throw new DirectoryNotFoundException("o PokeMulti não tem o perfil da conta " + (from + 1));
        if (Directory.Exists(dstProfile))
            throw new InvalidOperationException("o espaço " + (to + 1) + " do PokeDeck já tem um perfil; use um espaço vazio");

        int files = 0, skipped = 0;
        long bytes = 0;
        CopyTree(srcProfile, dstProfile, "", ref files, ref skipped, ref bytes);

        // 3. A chave que abre os cookies fica no "Local State" da pasta de cima. Sem ela o login não abre. Só copia se o
        // destino ainda não tem uma (senão derrubaria o login das outras contas dele).
        bool stateCopied = false;
        string notes = "";
        string srcState = Path.Combine(srcRoot, "Local State"), dstState = Path.Combine(dstRoot, "Local State");
        if (File.Exists(srcState))
        {
            if (!File.Exists(dstState))
            {
                Directory.CreateDirectory(dstRoot);
                stateCopied = CopyFile(srcState, dstState);
                if (stateCopied)
                    bytes += new FileInfo(dstState).Length;
            }
            else if (!SameCookieKey(srcState, dstState))
                notes = "o destino já tem outra chave de cookies: o login desta conta pode não abrir";
        }
        return new Result(files, skipped, bytes, src.AccountNames[from], stateCopied, notes);
    }

    private static bool SameCookieKey(string a, string b)
    {
        try
        {
            return KeyOf(a) == KeyOf(b);
        }
        catch
        {
            return false;
        }

        static string KeyOf(string path)
        {
            using var doc = JsonDocument.Parse(ReadShared(path));
            return doc.RootElement.GetProperty("os_crypt").GetProperty("encrypted_key").GetString() ?? "";
        }
    }

    private static string ReadShared(string path)
    {
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }

    private static void CopyTree(string from, string to, string rel, ref int files, ref int skipped, ref long bytes)
    {
        Directory.CreateDirectory(to);
        foreach (var file in Directory.EnumerateFiles(from))
        {
            string name = Path.GetFileName(file);
            if (name.Equals("lockfile", StringComparison.OrdinalIgnoreCase))
                continue;
            if (CopyFile(file, Path.Combine(to, name)))
            {
                files++;
                bytes += new FileInfo(Path.Combine(to, name)).Length;
            }
            else
                skipped++;
        }
        foreach (var dir in Directory.EnumerateDirectories(from))
        {
            string name = Path.GetFileName(dir);
            string childRel = rel.Length == 0 ? name : rel + "\\" + name;
            if (SkipDirs.Any(s => s.Equals(name, StringComparison.OrdinalIgnoreCase) || s.Equals(childRel, StringComparison.OrdinalIgnoreCase)))
                continue;
            CopyTree(dir, Path.Combine(to, name), childRel, ref files, ref skipped, ref bytes);
        }
    }

    /// <summary>Copia um arquivo só para leitura, mesmo aberto por outro processo. Falso: travado, ficou de fora.</summary>
    private static bool CopyFile(string from, string to)
    {
        try
        {
            using var input = new FileStream(from, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var output = new FileStream(to, FileMode.Create, FileAccess.Write, FileShare.None);
            input.CopyTo(output);
            return true;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            try
            {
                File.Delete(to);
            }
            catch
            {
            }
            return false;
        }
    }
}
