namespace PokeIdleMulti;

/// <summary>
/// Lista os processos do navegador embutido sem estourar quando ele ainda não subiu. O WebView2 só inicia o navegador
/// quando a primeira página é criada; antes disso (ou depois da última fechar) GetProcessExtendedInfosAsync falha com
/// "O dispositivo não está pronto" (0x80070015, FileNotFoundException). É o caso do 1º cenário do --consumo
/// ("nenhuma live"), que não abre página nenhuma. Navegador fora do ar = lista vazia (0 processos), não erro.
/// </summary>
internal static class ProcessosNavegador
{
    private const int ErrorNotReady = unchecked((int)0x80070015);

    /// <summary>O erro é o de "navegador ainda não está rodando" (e não uma falha de verdade)?</summary>
    public static bool NavegadorFora(Exception e) =>
        e is FileNotFoundException or System.Runtime.InteropServices.COMException && e.HResult == ErrorNotReady;

    public static async Task<IReadOnlyList<T>> ListarOuVazioAsync<T>(Func<Task<IReadOnlyList<T>>> obter)
    {
        try
        {
            return await obter();
        }
        catch (Exception e) when (NavegadorFora(e))
        {
            return Array.Empty<T>();
        }
    }
}
