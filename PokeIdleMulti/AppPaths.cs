using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

namespace PokeIdleMulti;

/// <summary>Onde o PokeDeck guarda os dados e como nomeia o mutex de instância única.
/// Padrão: %LOCALAPPDATA%\PokeDeck e mutex "PokeDeck". Com --data-dir &lt;pasta&gt; (instâncias de teste):
/// essa pasta, e um mutex derivado dela, para rodar lado a lado com o PokeMulti e com outras instâncias.</summary>
internal static class AppPaths
{
    public const string AppName = "PokeDeck";

    public static string DataRoot { get; private set; } = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), AppName);

    public static bool CustomDir { get; private set; }

    /// <summary>--cdp-port=N: porta de depuração do navegador (só para testes); 0 = desligada.
    /// Só vale com --data-dir apontando para fora da pasta de dados de verdade (ver <see cref="PortaDeTesteAceita"/>).</summary>
    public static int CdpPort { get; private set; }

    /// <summary>Se o --cdp-port foi pedido mas recusado, o motivo (vai para o log de erros da interface).</summary>
    public static string? CdpRecusado { get; private set; }

    /// <summary>A pasta de dados de verdade do usuário: %LOCALAPPDATA%\PokeDeck (e a do PokeMulti original, que o PokeDeck importa).</summary>
    private static string[] PastasReais() => new[]
    {
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), AppName),
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PokeMulti"),
    };

    /// <summary>
    /// A porta de depuração entrega a página do jogo (e a sessão da conta) a qualquer programa do PC, então só liga em instância de teste:
    /// porta entre 1024 e 65535, com --data-dir e a pasta fora (nem dentro) da pasta de dados real. Sem isso, a porta é ignorada.
    /// </summary>
    internal static bool PortaDeTesteAceita(int port, bool pastaPropria, string dataRoot, IEnumerable<string> pastasReais, out string motivo)
    {
        motivo = "";
        if (port is < 1024 or > 65535)
            motivo = "porta fora de 1024 a 65535";
        else if (!pastaPropria)
            motivo = "sem --data-dir (a porta só vale em instância de teste)";
        else
        {
            string pasta = ComBarra(CaminhoReal(dataRoot));
            foreach (var real in pastasReais)
            {
                string r = ComBarra(CaminhoReal(real));
                if (pasta.StartsWith(r, StringComparison.OrdinalIgnoreCase) || r.StartsWith(pasta, StringComparison.OrdinalIgnoreCase))
                    motivo = "--data-dir é a pasta de dados de verdade (ou contém ela)";
            }
        }
        return motivo.Length == 0;
    }

    private static string ComBarra(string p) => p.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateFileW(string nome, uint acesso, uint compart, IntPtr seg, uint criacao, uint flags, IntPtr modelo);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern uint GetFinalPathNameByHandleW(IntPtr h, char[] saida, uint tam, uint flags);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr h);

    /// <summary>O caminho de verdade de uma pasta que existe: segue junction e symlink até o destino e troca nome 8.3 pelo nome longo.</summary>
    private static string? ResolverExistente(string pasta)
    {
        if (!OperatingSystem.IsWindows())
            return pasta;
        // 0x02000000 = FILE_FLAG_BACKUP_SEMANTICS (necessário para abrir pasta); acesso 0 só consulta; compartilha tudo.
        IntPtr h = CreateFileW(pasta, 0, 7, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero);
        if (h == new IntPtr(-1))
            return null;
        try
        {
            var buf = new char[2048];
            uint n = GetFinalPathNameByHandleW(h, buf, (uint)buf.Length, 0);
            if (n == 0 || n >= buf.Length)
                return null;
            string r = new string(buf, 0, (int)n);
            if (r.StartsWith("\\\\?\\UNC\\", StringComparison.Ordinal))
                return "\\\\" + r[8..];
            return r.StartsWith("\\\\?\\", StringComparison.Ordinal) ? r[4..] : r;
        }
        finally
        {
            CloseHandle(h);
        }
    }

    /// <summary>
    /// Caminho absoluto já resolvido (junction, symlink e nome 8.3). Se a pasta ainda não existe, resolve o primeiro ancestral que existe
    /// e cola o resto por cima. Se nem isso der, devolve o caminho absoluto comum.
    /// </summary>
    internal static string CaminhoReal(string caminho)
    {
        string abs = Path.GetFullPath(caminho).TrimEnd(Path.DirectorySeparatorChar);
        string resto = "";
        string atual = abs;
        while (true)
        {
            if (Directory.Exists(atual + Path.DirectorySeparatorChar))
            {
                string? r = ResolverExistente(atual + Path.DirectorySeparatorChar);
                return r is null ? abs : (r.TrimEnd(Path.DirectorySeparatorChar) + resto).TrimEnd(Path.DirectorySeparatorChar);
            }
            string? pai = Path.GetDirectoryName(atual);
            if (string.IsNullOrEmpty(pai))
                return abs;
            resto = Path.DirectorySeparatorChar + Path.GetFileName(atual) + resto;
            atual = pai;
        }
    }

    /// <summary>Lê --data-dir &lt;pasta&gt; (ou --data-dir=&lt;pasta&gt;) e --cdp-port=N dos argumentos.</summary>
    public static void Init(string[] args)
    {
#if TESTE
        // Só existe no build de teste (-p:Teste=true). O Release público não lê este argumento: o contador só fala com o servidor fixo.
        foreach (var arg in args)
            if (arg.StartsWith("--servidor-url=", StringComparison.Ordinal))
                Servidor.Substituto = arg["--servidor-url=".Length..].Trim('"');
        foreach (var arg in args)
            if (arg.StartsWith("--ram-livre-mb=", StringComparison.Ordinal) && long.TryParse(arg["--ram-livre-mb=".Length..], out long ram))
                PisoRam.SimuladoMb = ram;
#endif
        int pedida = 0;
        foreach (var arg in args)
            if (arg.StartsWith("--cdp-port=", StringComparison.Ordinal) && int.TryParse(arg["--cdp-port=".Length..], out int port))
                pedida = port;
        for (int i = 0; i < args.Length; i++)
        {
            string? value = null;
            if (args[i] == "--data-dir" && i + 1 < args.Length)
                value = args[i + 1];
            else if (args[i].StartsWith("--data-dir=", StringComparison.Ordinal))
                value = args[i]["--data-dir=".Length..];
            if (string.IsNullOrWhiteSpace(value))
                continue;
            DataRoot = Path.GetFullPath(value.Trim('"'));
            CustomDir = true;
            break;
        }
        if (pedida > 0)
        {
            if (PortaDeTesteAceita(pedida, CustomDir, DataRoot, PastasReais(), out string motivo))
                CdpPort = pedida;
            else
                CdpRecusado = $"--cdp-port={pedida} ignorada: {motivo}";
        }
    }

    /// <summary>O nome do mutex: "PokeDeck" no uso normal; com pasta própria, "PokeDeck-" + hash da pasta.</summary>
    public static string MutexName(string suffix = "")
    {
        string name = AppName;
        if (CustomDir)
        {
            var hash = SHA256.HashData(Encoding.UTF8.GetBytes(DataRoot.TrimEnd(Path.DirectorySeparatorChar).ToLowerInvariant()));
            name += "-" + Convert.ToHexString(hash, 0, 6);
        }
        return suffix.Length == 0 ? name : name + "-" + suffix;
    }
}
