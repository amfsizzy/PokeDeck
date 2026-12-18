using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;

namespace PokeIdleMulti;

/// <summary>
/// O diagnóstico que vai junto de um relato de bug. É montado por ALLOWLIST: só entram os campos listados em
/// <see cref="Build"/> (versão, Windows, .NET, WebView2, contas ligadas, RAM/CPU, recursos) e as últimas linhas do deck.log,
/// e as linhas passam por <see cref="Clean"/>. Nada de contas, nicks, caminhos do usuário, e-mails, tokens ou cookies.
/// A pessoa vê tudo isto na prévia antes de enviar e pode desmarcar.
/// </summary>
internal static class DiagLimpo
{
    public const int MaxLogLines = 100;
    public const int MaxLineChars = 300;
    public const int MaxLogChars = 600;
    /// <summary>Linhas de ERRO levam a pilha inteira (achatada em uma linha): teto maior.</summary>
    public const int MaxLogCharsErro = 6000;

    /// <summary>O que o diagnóstico mostra (só números e rótulos fixos; nenhum texto livre).</summary>
    internal sealed record Input(
        string AppVersion,
        string Windows,
        string Net,
        string WebView2,
        int AccountsOn,
        int AccountsTotal,
        long RamMb,
        string Cpu,
        IReadOnlyList<(string Name, bool On)> Features,
        IReadOnlyList<string> LogLines);

    /// <summary>
    /// Textos que não podem aparecer de jeito nenhum (nomes das contas, nicks do jogo, nome do usuário do Windows, nome do PC):
    /// a limpeza troca cada um por um marcador, sem diferenciar maiúsculas.
    /// </summary>
    internal sealed class Secrets
    {
        public List<string> Names { get; } = new();

        /// <summary>
        /// Os nomes que só são LIMPOS no texto do relato, sem bloquear o envio: usuário do Windows e nome do PC (palavras comuns como "administrador" não podem travar um relato).
        /// Um nome que depois entra como conta ou nick do jogo sai daqui e volta a bloquear.
        /// </summary>
        public HashSet<string> SoLimpar { get; } = new(StringComparer.OrdinalIgnoreCase);

        public Secrets Add(string? value) => Add(value, bloqueia: true);

        public Secrets Add(string? value, bool bloqueia)
        {
            value = value?.Trim();
            // Nomes de 1–2 letras trocariam pedaços de qualquer palavra; "Conta 1…4" é o nome de fábrica (não identifica ninguém).
            if (value is not { Length: >= 3 } || Regex.IsMatch(value, @"^Conta \d$", RegexOptions.IgnoreCase))
                return this;
            if (!Names.Contains(value, StringComparer.OrdinalIgnoreCase))
            {
                Names.Add(value);
                if (!bloqueia)
                    SoLimpar.Add(value);
            }
            else if (bloqueia)
                SoLimpar.Remove(value);
            return this;
        }

        public static Secrets ForThisPc(IEnumerable<string?> extra)
        {
            var s = new Secrets().Add(Environment.UserName, bloqueia: false).Add(Environment.MachineName, bloqueia: false).Add(Environment.UserDomainName, bloqueia: false);
            foreach (var e in extra)
                s.Add(e);
            return s;
        }
    }

    // ---------- limpeza ----------

    private static readonly Regex Email = new(@"[A-Za-z0-9._%+\-]{1,64}@[A-Za-z0-9\-]{1,63}(?:\.[A-Za-z0-9\-]{1,63}){1,8}", RegexOptions.Compiled);
    private static readonly Regex Jwt = new(@"\beyJ[A-Za-z0-9_\-]{5,}(?:\.[A-Za-z0-9_\-]*){0,2}", RegexOptions.Compiled);
    private static readonly Regex Bearer = new(@"\b(?:Bearer|Basic|OAuth)\s+\S+", RegexOptions.Compiled | RegexOptions.IgnoreCase);
    private static readonly Regex Sid = new(@"\bS-1-\d+(?:-\d+){2,}\b", RegexOptions.Compiled);
    private static readonly Regex Ipv4 = new(@"\b(?:\d{1,3}\.){3}\d{1,3}\b", RegexOptions.Compiled);
    private static readonly Regex Ipv6 = new(@"\b(?:[0-9a-fA-F]{1,4}:){3,7}[0-9a-fA-F]{1,4}\b", RegexOptions.Compiled);
    private static readonly Regex Guid = new(@"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b", RegexOptions.Compiled);

    // chave=valor, chave: valor e "chave":"valor" de coisas que carregam segredo.
    private static readonly Regex SecretPair = new(
        @"(?<k>(?:access[_\-]?token|refresh[_\-]?token|id[_\-]?token|token|cookies?|set-cookie|session(?:[_\-]?id)?|sessid|sid|auth(?:orization)?|password|passwd|pwd|secret|api[_\-]?key|key|jwt|csrf|xsrf|login|username|user|e?mail|nick(?:name)?|apelido|senha)""?)(?<sep>\s*[=:]\s*)(?:\[[^\]]*\]|""[^""]*""|'[^']*'|[^\s,;&)}\]]+)",
        RegexOptions.Compiled | RegexOptions.IgnoreCase);

    // Cookie (e Set-Cookie): vários pares "a=1; b=2" -> o valor vai até o fim da linha.
    private static readonly Regex CookieLinha = new(@"\b(?<k>(?:set-)?cookies?)(?<sep>(?:\s*[=:]\s*|\s+))[^\r\n]+", RegexOptions.Compiled | RegexOptions.IgnoreCase);

    // Pix, CPF, CNPJ, telefone: pela palavra-chave (com ou sem separador) e pelo formato inconfundível.
    private static readonly Regex SecretPairBr = new(
        @"\b(?<k>(?:chave(?:[_\-\s]?pix)?|pix|cpf|cnpj|telefone|celular|whatsapp|zap|fone|tel|vendedor|comprador|jogador|player|seller|buyer|treinador)""?)(?<sep>\s*[=:]\s*)(?:\[[^\]]*\]|""[^""]*""|'[^']*'|[^\s,;&)}\]]+)",
        RegexOptions.Compiled | RegexOptions.IgnoreCase);
    private static readonly Regex SecretSemSeparador = new(
        @"\b(?<k>token|senha|password|passwd|pwd|secret|chave(?:\s+pix)?|pix|cpf|cnpj)\s+(?<v>[^\s,;&)}\]]+)",
        RegexOptions.Compiled | RegexOptions.IgnoreCase);
    private static readonly Regex Cpf = new(@"(?<![\d.,/-])\d{3}\.\d{3}\.\d{3}-\d{2}(?![\d])", RegexOptions.Compiled);
    private static readonly Regex Cnpj = new(@"(?<![\d.,/-])\d{2}\.\d{3}\.\d{3}/\d{4}-\d{2}(?![\d])", RegexOptions.Compiled);
    // Telefone do Brasil: com (DDD), com +55, "11 98765-4321", "98765-4321" ou 11 dígitos colados começando por DDD e 9.
    // Números de jogo (XP, preço, 1.234.567) não casam: nunca têm esse formato, e os colados exigem DDD válido + 9 + 8 dígitos exatos.
    private static readonly Regex Telefone = new(
        @"(?<![\d.,/-])(?:\+55[\s-]?\(?\d{2}\)?[\s-]?9?\d{4}[\s-]?\d{4}|\(\d{2}\)\s?9?\d{4}[\s-]?\d{4}|\d{2}\s9\d{4}[\s-]?\d{4}|9\d{4}-\d{4}|[1-9][1-9]9\d{8})(?![\d]|[.,]\d)",
        RegexOptions.Compiled);
    // "nick Fulano123", "jogador Pikachu", "vendedor Fulano": a palavra seguinte, quando parece nome (começa em maiúscula ou tem número/_).
    private static readonly Regex NickSolto = new(
        @"\b(?<k>nick(?:name)?|apelido|jogador|player|treinador|trainer|vendedor|seller|comprador|buyer|usu[aá]rio|user(?:name)?|conta|amigo|friend)\s+(?<v>[\p{L}\p{N}_\-.]{3,24})",
        RegexOptions.Compiled | RegexOptions.IgnoreCase);

    // caminho do Windows (C:\..., \\servidor\...) e do Unix com /Users/ ou /home/.
    private static readonly Regex WinPath = new(
        @"(?:(?<![A-Za-z0-9])[A-Za-z]:|\\\\[^\\/\s""'<>|]+)[\\/](?:[^\\/:*?""<>|\r\n\s]+[\\/])*[^\\/:*?""<>|\r\n\s,;)\]]*", RegexOptions.Compiled);
    private static readonly Regex UnixHome = new(@"/(?:Users|home)/[^/\s""']+(?:/[^\s""',;)\]]*)?", RegexOptions.Compiled);

    private static readonly Regex Url = new(@"\b(?<scheme>https?|wss?|ftp)://(?:[^/@\s]*@)?(?<host>[^/\s?#""'<>]+)(?<path>/[^\s?#""'<>]*)?(?:[?#][^\s""'<>]*)?", RegexOptions.Compiled | RegexOptions.IgnoreCase);

    // sequências sem espaço que parecem código/identificador (≥ 20 caracteres de token).
    private static readonly Regex Opaque = new(@"[A-Za-z0-9_\-+/=.%~]{20,}", RegexOptions.Compiled);

    // Linhas que falam de conta, login ou credencial somem inteiras: o que importa para o bug não está nelas.
    private static readonly Regex DropLine = new(@"\b(?:cookies?|set-cookie|authorization|password|senha|credencia\w*|nick|apelido|e-?mail|token)\b", RegexOptions.Compiled | RegexOptions.IgnoreCase);

    /// <summary>Limpa um texto (uma ou mais linhas): devolve só o que passa nas regras abaixo.</summary>
    internal static string Clean(string? text, Secrets? secrets = null)
    {
        if (string.IsNullOrEmpty(text))
            return "";
        var lines = text.Replace("\r\n", "\n").Replace('\r', '\n').Split('\n');
        var output = new List<string>(lines.Length);
        foreach (var raw in lines)
        {
            string line = CleanLine(raw, secrets);
            if (line.Length > 0)
                output.Add(line);
        }
        return string.Join("\n", output);
    }

    /// <param name="modoLog">
    /// Para o deck.log: as linhas que falam de conta ou credencial NÃO somem (o segredo é mascarado no lugar, para o erro continuar útil),
    /// os caminhos ficam (com o nome do usuário e do PC trocados pelo marcador) e a linha pode ir até <see cref="MaxLogChars"/>.
    /// </param>
    internal static string CleanLine(string? raw, Secrets? secrets = null, bool modoLog = false, int tetoLog = MaxLogChars)
    {
        if (string.IsNullOrWhiteSpace(raw))
            return "";
        // Caracteres de controle fora (um cookie colado com \0 não passa).
        string s = new string(raw.Where(c => c == '\t' || !char.IsControl(c)).ToArray()).Replace('\t', ' ').Trim();
        if (!modoLog && DropLine.IsMatch(s))
            return "[linha removida: fala de conta ou credencial]";

        // 1) os nomes que o próprio programa conhece (contas, nicks, usuário e nome do PC)
        if (secrets is not null)
            foreach (var name in secrets.Names.OrderByDescending(n => n.Length))
                s = Regex.Replace(s, Regex.Escape(name), "[nome]", RegexOptions.IgnoreCase);

        // 2) caminhos: só o nome do arquivo fica; o usuário vira %USER%
        if (!modoLog)
        {
            s = WinPath.Replace(s, m => PathTail(m.Value));
            s = UnixHome.Replace(s, m => PathTail(m.Value));
        }
        else
            s = UnixHome.Replace(s, m => "%USER%");

        // 3) endereços: sem usuário, sem ?consulta e sem #pedaço (onde iria um token)
        s = Url.Replace(s, m =>
            m.Groups["scheme"].Value + "://" + m.Groups["host"].Value + m.Groups["path"].Value +
            (m.Value.Contains('?') || m.Value.Contains('#') ? "?…" : ""));

        // 4) segredos conhecidos
        s = Jwt.Replace(s, "[oculto]");
        s = Bearer.Replace(s, "[oculto]");
        s = Email.Replace(s, "[oculto]");
        s = Sid.Replace(s, "[id]");
        s = Guid.Replace(s, "[id]");
        s = Ipv6.Replace(s, "[ip]");
        s = Ipv4.Replace(s, m => LooksLikeVersion(m.Value) ? m.Value : "[ip]");
        s = CookieLinha.Replace(s, m => m.Groups["k"].Value + m.Groups["sep"].Value + "[oculto]");
        s = Cpf.Replace(s, "[oculto]");
        s = Cnpj.Replace(s, "[oculto]");
        s = Telefone.Replace(s, "[oculto]");
        s = SecretPair.Replace(s, m => m.Groups["k"].Value + m.Groups["sep"].Value + "[oculto]");
        s = SecretPairBr.Replace(s, m => m.Groups["k"].Value + m.Groups["sep"].Value + "[oculto]");
        s = SecretSemSeparador.Replace(s, m => m.Groups["k"].Value + " [oculto]");
        s = NickSolto.Replace(s, m => ParecNome(m.Groups["v"].Value) ? m.Groups["k"].Value + " [nome]" : m.Value);

        // 5) qualquer sequência longa e opaca
        s = Opaque.Replace(s, m => IsOpaque(m.Value) ? "[opaco]" : m.Value);

        int teto = modoLog ? tetoLog : MaxLineChars;
        if (s.Length > teto)
            s = s[..teto] + "…";
        return s;
    }

    // Parece um nick e não uma palavra comum: começa em maiúscula, ou mistura número/sublinhado, e não é só número ("conta 2", "nível 30").
    private static bool ParecNome(string v) =>
        !v.All(c => char.IsDigit(c) || c == '.' || c == '-') && (char.IsUpper(v[0]) || v.Any(char.IsDigit) || v.Contains('_'));

    // 4.0.30319.42000 e 120.0.6099.71 são versões, não IPs; um IP de verdade tem cada pedaço ≤ 255 e não passa de 4 números.
    private static bool LooksLikeVersion(string v) => v.Split('.').Any(p => int.TryParse(p, out int n) && n > 255);

    private static string PathTail(string path)
    {
        string file = path.TrimEnd('\\', '/');
        int cut = Math.Max(file.LastIndexOf('\\'), file.LastIndexOf('/'));
        file = cut >= 0 ? file[(cut + 1)..] : file;
        bool user = Regex.IsMatch(path, @"[\\/](?:Users|home)[\\/]", RegexOptions.IgnoreCase);
        // Só o nome do arquivo (e só se parecer um nome curto); a pasta some, com o usuário marcado como %USER%.
        if (file.Length > 40 || IsOpaque(file))
            file = "";
        return (user ? "%USER%" : "[pasta]") + (file.Length > 0 ? "\\…\\" + file : "");
    }

    /// <summary>Uma sequência longa que parece segredo: mistura de letras e números, só hexadecimal, ou maiúsculas e minúsculas sem pontos.</summary>
    private static bool IsOpaque(string value)
    {
        if (value.Length < 20)
            return false;
        bool digit = value.Any(char.IsDigit), letter = value.Any(char.IsLetter);
        bool upper = value.Any(char.IsUpper), lower = value.Any(char.IsLower);
        bool hex = value.All(Uri.IsHexDigit);
        if (hex)
            return true;
        // "System.InvalidOperationException" (só letras e pontos) é um nome de erro, útil: fica.
        bool dotted = value.Contains('.') && !digit;
        if (dotted)
            return false;
        if (digit && letter)
            return true;
        return upper && lower && !value.Contains('.');
    }

    // ---------- montagem ----------

    /// <summary>O texto do diagnóstico (o que a prévia mostra e o que vai no relato). Já limpo.</summary>
    internal static string Build(Input input, Secrets? secrets = null)
    {
        var sb = new StringBuilder();
        sb.AppendLine("== Diagnóstico anônimo do PokeDeck ==");
        sb.AppendLine("Versão do app: " + Safe(input.AppVersion, secrets));
        sb.AppendLine("Windows: " + Safe(input.Windows, secrets));
        sb.AppendLine(".NET: " + Safe(input.Net, secrets));
        sb.AppendLine("WebView2: " + Safe(input.WebView2, secrets));
        sb.AppendLine($"Contas ligadas: {input.AccountsOn} de {input.AccountsTotal}");
        sb.AppendLine($"RAM do PokeDeck: ~{input.RamMb} MB; CPU {Safe(input.Cpu, secrets)}");
        sb.AppendLine("Recursos: " + string.Join(", ", input.Features.Select(f => $"{Safe(f.Name, secrets)} {(f.On ? "ligado" : "desligado")}")));
        sb.AppendLine($"-- últimas linhas do deck.log (limpas, até {MaxLogLines}) --");
        foreach (var line in input.LogLines.TakeLast(MaxLogLines))
        {
            string clean = CleanLine(line, secrets);
            if (clean.Length > 0)
                sb.AppendLine(clean);
        }
        return sb.ToString();
    }

    // Campos fixos (versões, nomes de recursos): só letras, números e pontuação simples; qualquer outra coisa vira "?".
    private static readonly Regex FieldOk = new(@"^[\p{L}\p{N} .,\-_()+/]{1,100}$", RegexOptions.Compiled);

    private static string Safe(string? value, Secrets? secrets)
    {
        string v = (value ?? "").Trim();
        if (secrets is not null)
            foreach (var name in secrets.Names)
                v = Regex.Replace(v, Regex.Escape(name), "[nome]", RegexOptions.IgnoreCase);
        return FieldOk.IsMatch(v) && !Email.IsMatch(v) && !Opaque.Matches(v).Any(m => IsOpaque(m.Value)) ? v : "?";
    }

    /// <summary>As últimas <paramref name="count"/> linhas de um arquivo de log (vazio se não existe ou está em uso).</summary>
    internal static List<string> TailLines(string path, int count)
    {
        var lines = TailLinesUm(path, count);
        // Logo depois de uma rotação o deck.log é curto: completa com o fim do deck.1.log (o mais velho vem antes).
        string anterior = Path.Combine(Path.GetDirectoryName(path) ?? "", Path.GetFileNameWithoutExtension(path) + ".1" + Path.GetExtension(path));
        if (lines.Count < count && File.Exists(anterior))
            lines = TailLinesUm(anterior, count - lines.Count).Concat(lines).ToList();
        return lines;
    }

    private static List<string> TailLinesUm(string path, int count)
    {
        try
        {
            using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            // O deck.log tem no máximo 5 MB (depois gira): lê só o fim.
            long start = Math.Max(0, fs.Length - 200_000);
            fs.Seek(start, SeekOrigin.Begin);
            using var reader = new StreamReader(fs, Encoding.UTF8);
            return reader.ReadToEnd().Replace("\r\n", "\n").Split('\n').Where(l => l.Length > 0).TakeLast(count).ToList();
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            return new List<string>();
        }
    }

    internal static string NetVersion() => RuntimeInformation.FrameworkDescription;
}
