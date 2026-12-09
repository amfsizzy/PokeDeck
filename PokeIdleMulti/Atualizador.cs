using System.Diagnostics;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace PokeIdleMulti;

/// <summary>
/// A área "Versão" do menu ⋯: procura releases no repositório público do PokeDeck (API pública do GitHub, sem login e sem
/// nenhum dado da pessoa), baixa o PokeDeck.exe, CONFERE o SHA-256 publicado no release (e recusa sem ele), guarda a versão
/// atual e troca o exe por um passo pós-fechamento. Também volta para a versão guardada.
/// </summary>
internal static class Atualizador
{
    /// <summary>O repositório público de onde vêm os releases (único endereço aceito para baixar).</summary>
    public const string Repo = "amfsizzy/PokeDeck";

    private const string ApiPadrao = "https://api.github.com/repos/" + Repo + "/releases?per_page=30";
    private const string ExeAsset = "PokeDeck.exe";
    private const string HashAsset = "PokeDeck.exe.sha256";
    private const int GuardarVersoes = 2;

    /// <summary>
    /// A URL da lista de releases. Só o build de TESTE aceita trocá-la (--update-url=&lt;url&gt;, para o servidor falso dos testes);
    /// no Release ela é sempre o GitHub do repositório acima.
    /// </summary>
    private static string _api = ApiPadrao;
    private static string _prefixoDownload = "https://github.com/" + Repo + "/releases/download/";

    /// <summary>Só no build de TESTE: a resposta fixa (1 = com as configurações, 2 = só o programa) dos diálogos de voltar/atualizar.</summary>
    public static int RespostaTeste { get; private set; }

    public static void Init(string[] args)
    {
#if TESTE
        foreach (string arg in args)
        {
            if (arg.StartsWith("--update-url=", StringComparison.Ordinal))
            {
                string url = arg["--update-url=".Length..];
                _api = url.TrimEnd('/') + "/releases";
                _prefixoDownload = url.TrimEnd('/') + "/download/";
            }
            else if (arg.StartsWith("--teste-versao-resposta=", StringComparison.Ordinal) && int.TryParse(arg["--teste-versao-resposta=".Length..], out int r))
                RespostaTeste = r;
        }
#endif
    }

    /// <summary>A versão deste programa, "0.3.1" (vem do .csproj).</summary>
    public static string Atual
    {
        get
        {
            var v = typeof(Atualizador).Assembly.GetName().Version;
            return v is null ? "0.0.0" : $"{v.Major}.{v.Minor}.{Math.Max(0, v.Build)}";
        }
    }

    /// <summary>"0.3.1 beta": o projeto todo é beta.</summary>
    public static string Rotulo => Atual + " beta";

    private static readonly HttpClient Http = CriarHttp();

    private static HttpClient CriarHttp()
    {
        var http = new HttpClient { Timeout = TimeSpan.FromMinutes(5) };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("PokeDeck/" + Atual);
        http.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");
        return http;
    }

    public sealed record Release(string Tag, string Versao, (int, int, int, int) Ordem, string? ExeUrl, string? HashUrl, string? HashNoTexto);

    public enum Resultado { SemRede, Falhou, UltimaVersao, Nova }

    // ---------- Versões ----------

    private static readonly Regex VersaoRx = new(@"^v?(\d+)\.(\d+)\.(\d+)(?:[-.+]?(?:beta|alpha|rc|pre)?[-.]?(\d+)?)?", RegexOptions.IgnoreCase);

    /// <summary>(maior, menor, correção, ordem do pré-lançamento): uma versão estável vale mais que qualquer pré-lançamento da mesma numeração.</summary>
    public static (int, int, int, int)? Ordem(string tag)
    {
        var m = VersaoRx.Match(tag.Trim());
        if (!m.Success)
            return null;
        bool estavel = !tag.Contains('-') && !tag.Contains("beta", StringComparison.OrdinalIgnoreCase) && !tag.Contains("rc", StringComparison.OrdinalIgnoreCase);
        int pre = estavel ? int.MaxValue : (m.Groups[4].Success ? int.Parse(m.Groups[4].Value) : 0);
        return (int.Parse(m.Groups[1].Value), int.Parse(m.Groups[2].Value), int.Parse(m.Groups[3].Value), pre);
    }

    private static int Compara((int, int, int, int) a, (int, int, int, int) b) => a.CompareTo(b);

    /// <summary>
    /// O app é beta (<see cref="Rotulo"/>): a versão atual conta como pré-lançamento da própria numeração. Então 0.3.0-beta.2 é mais nova
    /// que o app 0.3.0 beta, 0.3.1 é mais nova, e o release estável 0.3.0 (mesma numeração) é "a mesma versão", não uma atualização.
    /// </summary>
    public static bool EhMaisNova((int, int, int, int) release, string atual)
    {
        var cur = Ordem(atual) ?? (0, 0, 0, 0);
        if (release.Item1 == cur.Item1 && release.Item2 == cur.Item2 && release.Item3 == cur.Item3)
            return release.Item4 != int.MaxValue && release.Item4 > 0;
        return Compara(release, cur) > 0;
    }

    /// <summary>Escolhe o release mais novo (rascunhos não contam; pré-lançamentos contam) e acha o exe e o hash dele.</summary>
    public static Release? MaisNovo(string json)
    {
        using var doc = JsonDocument.Parse(json);
        if (doc.RootElement.ValueKind != JsonValueKind.Array)
            return null;
        Release? best = null;
        foreach (var r in doc.RootElement.EnumerateArray())
        {
            if (r.TryGetProperty("draft", out var draft) && draft.ValueKind == JsonValueKind.True)
                continue;
            string tag = r.TryGetProperty("tag_name", out var t) ? t.GetString() ?? "" : "";
            var ordem = Ordem(tag);
            if (ordem is null)
                continue;
            string? exe = null, hash = null;
            if (r.TryGetProperty("assets", out var assets) && assets.ValueKind == JsonValueKind.Array)
                foreach (var a in assets.EnumerateArray())
                {
                    string name = a.TryGetProperty("name", out var n) ? n.GetString() ?? "" : "";
                    string url = a.TryGetProperty("browser_download_url", out var u) ? u.GetString() ?? "" : "";
                    if (name.Equals(ExeAsset, StringComparison.OrdinalIgnoreCase))
                        exe = url;
                    else if (name.Equals(HashAsset, StringComparison.OrdinalIgnoreCase))
                        hash = url;
                }
            string body = r.TryGetProperty("body", out var b) && b.ValueKind == JsonValueKind.String ? b.GetString() ?? "" : "";
            var line = Regex.Match(body, @"SHA-?256\s*[:=]\s*`?([0-9a-fA-F]{64})`?", RegexOptions.IgnoreCase);
            var found = new Release(tag, tag.TrimStart('v', 'V'), ordem.Value, exe, hash, line.Success ? line.Groups[1].Value.ToLowerInvariant() : null);
            if (best is null || Compara(found.Ordem, best.Ordem) > 0)
                best = found;
        }
        return best;
    }

    /// <summary>Consulta os releases: a nova versão (se houver) e o resultado; nunca lança erro (sem rede vira "SemRede").</summary>
    public static async Task<(Resultado Result, Release? Nova, string Mensagem)> ProcurarAsync()
    {
        try
        {
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(20));
            using var resp = await Http.GetAsync(_api, cts.Token);
            if (!resp.IsSuccessStatusCode)
                return (Resultado.Falhou, null, "Não consegui consultar as versões agora (resposta " + (int)resp.StatusCode + "). Tente mais tarde.");
            var latest = MaisNovo(await resp.Content.ReadAsStringAsync(cts.Token));
            if (latest is null || !EhMaisNova(latest.Ordem, Atual))
                return (Resultado.UltimaVersao, null, "Você está na última versão (" + Atual + ").");
            return (Resultado.Nova, latest, "Versão nova disponível: " + latest.Versao + ".");
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or OperationCanceledException or JsonException or IOException)
        {
            return (Resultado.SemRede, null, e is JsonException ? "Não entendi a resposta das versões. Tente mais tarde." : "Sem conexão agora. Tente de novo mais tarde.");
        }
    }

    // ---------- Baixar e conferir ----------

    private static bool UrlPermitida(string? url) => url is not null && url.StartsWith(_prefixoDownload, StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Baixa o exe do release e confere o SHA-256 publicado. Devolve o caminho do arquivo baixado, ou um erro em texto
    /// (hash que não bate, release sem hash, endereço de fora do repositório…): nesses casos NADA é guardado nem trocado.
    /// </summary>
    public static async Task<(string? Arquivo, string? Erro)> BaixarAsync(Release rel)
    {
        string dir = Path.Combine(AppPaths.DataRoot, "versoes", "_baixando");
        string file = Path.Combine(dir, "PokeDeck.exe");
        try
        {
            if (!UrlPermitida(rel.ExeUrl))
                return (null, "Atualização recusada: o release não traz o PokeDeck.exe no repositório oficial. Nada foi trocado.");
            string? esperado = rel.HashNoTexto;
            if (rel.HashUrl is not null)
            {
                if (!UrlPermitida(rel.HashUrl))
                    return (null, "Atualização recusada: o arquivo do hash vem de fora do repositório oficial. Nada foi trocado.");
                string texto = await Http.GetStringAsync(rel.HashUrl);
                var m = Regex.Match(texto, @"\b[0-9a-fA-F]{64}\b");
                esperado = m.Success ? m.Value.ToLowerInvariant() : null;
            }
            if (esperado is null)
                return (null, "Atualização recusada: o release não traz o SHA-256 para conferir o arquivo. Nada foi trocado.");
            Directory.CreateDirectory(dir);
            if (File.Exists(file))
                File.Delete(file);
            using (var resp = await Http.GetAsync(rel.ExeUrl!, HttpCompletionOption.ResponseHeadersRead))
            {
                if (!resp.IsSuccessStatusCode)
                    return (null, "Não consegui baixar a versão nova (resposta " + (int)resp.StatusCode + "). Nada foi trocado.");
                await using var net = await resp.Content.ReadAsStreamAsync();
                await using var disk = File.Create(file);
                await net.CopyToAsync(disk);
            }
            string real;
            await using (var read = File.OpenRead(file))
                real = Convert.ToHexString(await SHA256.HashDataAsync(read)).ToLowerInvariant();
            if (real != esperado)
            {
                File.Delete(file);
                return (null, "Atualização recusada: o arquivo baixado não bate com o SHA-256 publicado no release. Nada foi trocado.");
            }
            return (file, null);
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or IOException or UnauthorizedAccessException)
        {
            try { if (File.Exists(file)) File.Delete(file); } catch (IOException) { }
            return (null, "Não consegui baixar a versão nova (" + (e is HttpRequestException or TaskCanceledException ? "sem conexão" : e.Message) + "). Nada foi trocado.");
        }
    }

    // ---------- Versões guardadas ----------

    public static string PastaVersoes => Path.Combine(AppPaths.DataRoot, "versoes");

    /// <summary>Guarda o exe atual e o deck.json em versoes\&lt;versão&gt; e mantém só as 2 últimas.</summary>
    public static void GuardarAtual(string configPath)
    {
        string dir = Path.Combine(PastaVersoes, Atual);
        Directory.CreateDirectory(dir);
        File.Copy(ExePath, Path.Combine(dir, "PokeDeck.exe"), true);
        if (File.Exists(configPath))
            File.Copy(configPath, Path.Combine(dir, "deck.json"), true);
        File.WriteAllText(Path.Combine(dir, "guardada.txt"), DateTime.Now.ToString("o"));
        var old = Directory.GetDirectories(PastaVersoes).Where(d => !Path.GetFileName(d).StartsWith('_'))
            .OrderByDescending(d => File.GetLastWriteTimeUtc(Path.Combine(d, "guardada.txt"))).Skip(GuardarVersoes);
        foreach (string d in old)
            try { Directory.Delete(d, true); } catch (IOException) { }
    }

    /// <summary>A versão guardada mais recente que não é a atual (com exe), ou null.</summary>
    public static (string Versao, string Exe, string? Config)? Anterior()
    {
        if (!Directory.Exists(PastaVersoes))
            return null;
        foreach (string d in Directory.GetDirectories(PastaVersoes).Where(d => !Path.GetFileName(d).StartsWith('_'))
                     .OrderByDescending(d => File.GetLastWriteTimeUtc(Path.Combine(d, "guardada.txt"))))
        {
            string ver = Path.GetFileName(d), exe = Path.Combine(d, "PokeDeck.exe"), cfg = Path.Combine(d, "deck.json");
            if (ver != Atual && File.Exists(exe))
                return (ver, exe, File.Exists(cfg) ? cfg : null);
        }
        return null;
    }

    public static string ExePath => Environment.ProcessPath ?? Application.ExecutablePath;

    // ---------- Troca segura (depois que o deck fechar) ----------

    /// <summary>
    /// Prepara e dispara o passo pós-fechamento: um .cmd temporário espera o deck sair, copia o exe novo por cima (com tentativas,
    /// o antivírus pode segurar o arquivo um instante), copia o deck.json de volta se pedido e abre o deck de novo com os mesmos
    /// argumentos. Sai do grupo de processos do deck (que mata tudo ao fechar). false = não deu para preparar (nada fecha).
    /// </summary>
    public static bool LancarTroca(string novoExe, string? configDe, string configPara)
    {
        try
        {
            string alvo = ExePath;
            string script = Path.Combine(Path.GetTempPath(), "pokedeck-troca-" + Environment.ProcessId + ".cmd");
            string args = string.Join(' ', Environment.GetCommandLineArgs().Skip(1).Select(a => "\"" + a.Replace("\"", "") + "\""));
            string Q(string s) => s.Replace("%", "%%");
            var sb = new StringBuilder();
            sb.AppendLine("@echo off");
            sb.AppendLine("chcp 65001 >nul");
            sb.AppendLine($"set \"PID={Environment.ProcessId}\"");
            sb.AppendLine(":espera");
            sb.AppendLine("\"%SystemRoot%\\System32\\tasklist.exe\" /fi \"PID eq %PID%\" /fo csv /nh 2>nul | \"%SystemRoot%\\System32\\find.exe\" \"\"\"%PID%\"\"\" >nul");
            sb.AppendLine("if not errorlevel 1 (ping -n 2 127.0.0.1 >nul & goto espera)");
            sb.AppendLine("set N=0");
            sb.AppendLine(":copia");
            sb.AppendLine($"copy /y \"{Q(novoExe)}\" \"{Q(alvo)}.novo\" >nul 2>&1 && move /y \"{Q(alvo)}.novo\" \"{Q(alvo)}\" >nul 2>&1 && goto ok");
            sb.AppendLine("set /a N+=1");
            sb.AppendLine("if %N% lss 30 (ping -n 2 127.0.0.1 >nul & goto copia)");
            sb.AppendLine("goto abrir");
            sb.AppendLine(":ok");
            if (configDe is not null)
                sb.AppendLine($"copy /y \"{Q(configDe)}\" \"{Q(configPara)}\" >nul 2>&1");
            if (novoExe.StartsWith(Path.Combine(PastaVersoes, "_baixando"), StringComparison.OrdinalIgnoreCase))
                sb.AppendLine($"del /q \"{Q(novoExe)}\" >nul 2>&1");
            sb.AppendLine(":abrir");
            string log = Q(Path.Combine(PastaVersoes, "troca.log"));
            sb.AppendLine($"echo %date% %time% abrindo {Q(alvo)} (copia: %N% tentativas falhas) >> \"{log}\"");
            sb.AppendLine($"start \"\" \"{Q(alvo)}\" {Q(args)}");
            sb.AppendLine($"echo %date% %time% start terminou com %errorlevel% >> \"{log}\"");
            sb.AppendLine("ping -n 5 127.0.0.1 >nul");
            sb.AppendLine($"\"%SystemRoot%\\System32\\tasklist.exe\" /fi \"imagename eq PokeDeck.exe\" /fo csv /nh >> \"{log}\" 2>&1");
            sb.AppendLine("(goto) 2>nul & del \"%~f0\"");
            File.WriteAllText(script, sb.ToString(), new UTF8Encoding(false));
            return StartBreakaway("cmd.exe /d /c \"\"" + script + "\"\"");
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            Diag.Write("troca de versão: não preparou o script: " + e.Message);
            return false;
        }
    }

    private const uint CreateBreakawayFromJob = 0x01000000, CreateNoWindow = 0x08000000;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct StartupInfo
    {
        public int cb;
        public string? lpReserved, lpDesktop, lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2;
        public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInformation
    {
        public IntPtr hProcess, hThread;
        public int dwProcessId, dwThreadId;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcessW(string? app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string? cwd,
        ref StartupInfo si, out ProcessInformation pi);

    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr h);

    /// <summary>Cria o processo FORA do job do deck (KILL_ON_JOB_CLOSE), na mesma área de trabalho do deck.</summary>
    private static bool StartBreakaway(string commandLine)
    {
        var si = new StartupInfo { cb = Marshal.SizeOf<StartupInfo>() };
        if (!CreateProcessW(null, new StringBuilder(commandLine), IntPtr.Zero, IntPtr.Zero, false, CreateBreakawayFromJob | CreateNoWindow, IntPtr.Zero, null, ref si, out var pi))
        {
            Diag.Write("troca de versão: CreateProcess sem o grupo do deck falhou " + Marshal.GetLastWin32Error());
            return false;
        }
        CloseHandle(pi.hThread);
        CloseHandle(pi.hProcess);
        return true;
    }
}
