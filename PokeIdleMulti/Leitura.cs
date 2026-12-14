namespace PokeIdleMulti;

/// <summary>
/// Leitura total do assistente (pílula "Leitura", desligada por padrão): o leitura.js navega e lê as telas do jogo (abrir, aba, rolar,
/// ler, fechar), só por uma tabela fechada de seletores e com a lista de veto na frente. Desligada, o script nem é injetado na conta.
/// </summary>
internal static class Leitura
{
    /// <summary>O script da página (leitura.js).</summary>
    public static string Script => Seguranca.AplicaTeste(_modelo);

    private static readonly string _modelo = ReadScript();

    private static string ReadScript()
    {
        using var stream = typeof(Leitura).Assembly.GetManifestResourceStream("leitura.js")!;
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }
}
