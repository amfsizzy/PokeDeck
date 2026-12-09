using System.Text;
using System.Text.Json;

namespace PokeIdleMulti;

/// <summary>
/// Log de diagnóstico dos pontos de canal (pontos-diag.log na pasta de dados): por canal, o horário, o evento que o
/// deck mandou, a resposta (HTTP/WS) e o saldo lido a cada ~5 min. Nunca grava tokens, cookies nem o conteúdo das respostas.
/// </summary>
internal static class PointsLog
{
    private static readonly object Gate = new();
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(15) };

    public static string Path => System.IO.Path.Combine(AppPaths.DataRoot, "pontos-diag.log");

    /// <summary>Uma linha: "dd/MM HH:mm:ss  site · canal · evento · detalhe".</summary>
    public static void Write(string site, string channel, string evt, string detail = "")
    {
        string line = $"{DateTime.Now:dd/MM HH:mm:ss}  {site} · {channel} · {evt}" + (detail.Length > 0 ? " · " + detail : "");
        try
        {
            lock (Gate)
            {
                Directory.CreateDirectory(AppPaths.DataRoot);
                if (File.Exists(Path) && new FileInfo(Path).Length > 2 * 1024 * 1024)
                    File.WriteAllLines(Path, File.ReadAllLines(Path).TakeLast(5000));
                File.AppendAllText(Path, line + Environment.NewLine, Encoding.UTF8);
            }
        }
        catch (IOException)
        {
            // Diagnóstico nunca atrapalha o app.
        }
    }

    /// <summary>O saldo de pontos da conta na Kick (GET /api/v2/channels/{slug}/points, com o login), ou o erro.</summary>
    public static async Task<(int? Points, string Info)> KickBalanceAsync(string channel, string token)
    {
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, $"https://kick.com/api/v2/channels/{Uri.EscapeDataString(channel)}/points");
            request.Headers.TryAddWithoutValidation("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36");
            request.Headers.TryAddWithoutValidation("Accept", "application/json");
            request.Headers.TryAddWithoutValidation("x-app-platform", "web");
            request.Headers.TryAddWithoutValidation("Authorization", "Bearer " + token);
            using var response = await Http.SendAsync(request);
            if (!response.IsSuccessStatusCode)
                return (null, $"HTTP {(int)response.StatusCode}");
            using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            if (doc.RootElement.TryGetProperty("data", out var data) && data.TryGetProperty("points", out var p) && p.TryGetInt32(out int points))
                return (points, "HTTP 200");
            return (null, "HTTP 200 sem points");
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException)
        {
            return (null, "falhou: " + e.GetType().Name);
        }
    }
}
