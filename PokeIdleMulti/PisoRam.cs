using System.Runtime.InteropServices;

namespace PokeIdleMulti;

/// <summary>
/// Piso de RAM livre (plano 1.0, marco 0.4 item 4, D3): com pouca memória livre o deck avisa em janela e NÃO abre mais uma conta.
/// Só avisa: nunca desliga conta aberta nem live. O padrão é 1 GB livre (1024 MB: o PC da dona do projeto roda normal com 1 a 2 GB livres, e com 3 GB nunca abriria uma conta), ajustável em <c>RamPisoMb</c> do deck.json (0 desliga).
/// </summary>
internal static class PisoRam
{
    public const int PadraoMb = 1024;

    /// <summary>Preenchido só no build de teste (--ram-livre-mb=N): simula a memória livre sem encher a máquina.</summary>
    public static long? SimuladoMb { get; set; }

    /// <summary>Pode abrir mais uma conta? A primeira conta sempre abre; piso 0 (ou negativo) desliga a regra; memória desconhecida não bloqueia.</summary>
    public static bool PodeAbrirMais(long? livreMb, int pisoMb, int contasAbertas)
    {
        if (contasAbertas <= 0 || pisoMb <= 0 || livreMb is null)
            return true;
        return livreMb.Value >= pisoMb;
    }

    /// <summary>O texto do aviso em janela (sem nome de conta nem de pessoa).</summary>
    public static string Aviso(long livreMb, int pisoMb) =>
        $"Tem pouca memória livre no PC ({livreMb / 1024.0:0.0} GB livres; o mínimo para abrir mais uma conta é {pisoMb / 1024.0:0.0} GB).\n\n" +
        "A conta não foi aberta. As contas que já estão abertas continuam como estão: o PokeDeck nunca desliga nada sozinho.\n\n" +
        "Feche outros programas, ou uma conta que você não está usando, e ligue de novo.";

    /// <summary>A memória física livre agora, em MB (null se o Windows não responder).</summary>
    public static long? LivreMb()
    {
        if (SimuladoMb is long s)
            return s;
        var m = new Estado { Length = (uint)Marshal.SizeOf<Estado>() };
        return GlobalMemoryStatusEx(ref m) ? (long)(m.AvailPhys / (1024 * 1024)) : null;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Estado
    {
        public uint Length, Load;
        public ulong TotalPhys, AvailPhys, TotalPageFile, AvailPageFile, TotalVirtual, AvailVirtual, AvailExtendedVirtual;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GlobalMemoryStatusEx(ref Estado status);
}
