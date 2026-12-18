using System.IO.Compression;

namespace PokeIdleMulti;

/// <summary>
/// Tetos para baixar e descompactar uma extensão da Chrome Web Store: tempo de espera, tamanho do .crx e, no zip,
/// quantidade de entradas e bytes descompactados (contados de verdade, não só o que o cabeçalho diz).
/// </summary>
internal static class LimitesExtensao
{
    public static readonly TimeSpan Timeout = TimeSpan.FromSeconds(30);
    public const long TetoCrxBytes = 50L * 1024 * 1024;
    public const int TetoEntradas = 5000;
    public const long TetoBytesDescompactados = 200L * 1024 * 1024;

    /// <summary>Baixa o corpo da resposta e recusa passar do teto (pelo Content-Length e, sem ele, pela contagem lida).</summary>
    public static async Task<byte[]> BaixarAsync(HttpClient http, string url, long teto = TetoCrxBytes, CancellationToken cancel = default)
    {
        using var response = await http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, cancel);
        response.EnsureSuccessStatusCode();
        if (response.Content.Headers.ContentLength is long declarado && declarado > teto)
            throw new InvalidOperationException($"A extensão é grande demais ({declarado / (1024 * 1024)} MB; o limite é {teto / (1024 * 1024)} MB).");
        using var origem = await response.Content.ReadAsStreamAsync(cancel);
        using var saida = new MemoryStream();
        var bloco = new byte[81920];
        int lido;
        while ((lido = await origem.ReadAsync(bloco, cancel)) > 0)
        {
            if (saida.Length + lido > teto)
                throw new InvalidOperationException($"A extensão é grande demais (o limite é {teto / (1024 * 1024)} MB).");
            saida.Write(bloco, 0, lido);
        }
        return saida.ToArray();
    }

    /// <summary>Descompacta o zip na pasta, recusando entradas demais, bytes demais e caminhos que saem da pasta.</summary>
    public static void Extrair(ZipArchive zip, string destino, int tetoEntradas = TetoEntradas, long tetoBytes = TetoBytesDescompactados)
    {
        if (zip.Entries.Count > tetoEntradas)
            throw new InvalidOperationException($"A extensão tem arquivos demais ({zip.Entries.Count}; o limite é {tetoEntradas}).");
        string raiz = Path.GetFullPath(destino).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        long total = 0;
        foreach (var entrada in zip.Entries)
        {
            string alvo = Path.GetFullPath(Path.Combine(raiz, entrada.FullName));
            if (!alvo.StartsWith(raiz, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("A extensão tem um arquivo com caminho fora da pasta; recusada.");
            if (entrada.FullName.EndsWith('/') || entrada.FullName.EndsWith((char)92))
            {
                Directory.CreateDirectory(alvo);
                continue;
            }
            Directory.CreateDirectory(Path.GetDirectoryName(alvo)!);
            using var de = entrada.Open();
            using var para = new FileStream(alvo, FileMode.Create, FileAccess.Write);
            var bloco = new byte[81920];
            int lido;
            while ((lido = de.Read(bloco, 0, bloco.Length)) > 0)
            {
                total += lido;
                if (total > tetoBytes)
                    throw new InvalidOperationException($"A extensão descompactada passa do limite de {tetoBytes / (1024 * 1024)} MB; recusada.");
                para.Write(bloco, 0, lido);
            }
        }
    }
}
