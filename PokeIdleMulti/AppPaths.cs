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

    /// <summary>--cdp-port=N: porta de depuração do navegador (só para testes); 0 = desligada.</summary>
    public static int CdpPort { get; private set; }

    /// <summary>Lê --data-dir &lt;pasta&gt; (ou --data-dir=&lt;pasta&gt;) dos argumentos.</summary>
    public static void Init(string[] args)
    {
#if TESTE
        // Só existe no build de teste (-p:Teste=true). O Release público não lê este argumento: CdpPort fica sempre 0.
        foreach (var arg in args)
            if (arg.StartsWith("--servidor-url=", StringComparison.Ordinal))
                Servidor.Substituto = arg["--servidor-url=".Length..].Trim('"');
        foreach (var arg in args)
            if (arg.StartsWith("--cdp-port=", StringComparison.Ordinal) && int.TryParse(arg["--cdp-port=".Length..], out int port))
                CdpPort = port;
#endif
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
            return;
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
