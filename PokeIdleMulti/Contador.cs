using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace PokeIdleMulti;

/// <summary>
/// Onde ficam o contador anônimo de uso e o relato de bug/sugestão (o Cloudflare Worker em servidor\). O endereço é uma
/// constante: enquanto estiver vazio (ou "https://exemplo…"), NADA é enviado e nenhum erro aparece.
/// Só para testes: <c>--servidor-url=http://127.0.0.1:PORTA</c> aponta para um servidor falso local.
/// </summary>
internal static class Servidor
{
    /// <summary>Endereço do Worker depois de implantado, por exemplo "https://pokedeck-contador.SUA-CONTA.workers.dev". Vazio = desligado.</summary>
    public const string UrlPadrao = "https://pokedeck.pokedeck-app.workers.dev";

    /// <summary>Preenchido por --servidor-url= (testes).</summary>
    public static string? Substituto { get; set; }

    public static string Url => (Substituto ?? UrlPadrao).Trim().TrimEnd('/');

    /// <summary>Há um servidor de verdade configurado? Fora de testes só vale https.</summary>
    public static bool Configurado
    {
        get
        {
            string url = Url;
            if (url.Length == 0 || url.Contains("exemplo", StringComparison.OrdinalIgnoreCase))
                return false;
            if (!Uri.TryCreate(url, UriKind.Absolute, out var uri))
                return false;
            return uri.Scheme == Uri.UriSchemeHttps || (Substituto is not null && uri.IsLoopback && uri.Scheme == Uri.UriSchemeHttp);
        }
    }

    /// <summary>A versão do app (a do assembly), a única coisa do programa que o servidor recebe junto do id.</summary>
    public static string Versao => (typeof(Servidor).Assembly.GetName().Version ?? new Version(0, 0)).ToString(3);

    internal static readonly HttpClient Http = Criar();

    private static HttpClient Criar()
    {
        // Sem cookies e sem cabeçalhos além do básico: nada que identifique a pessoa.
        var handler = new HttpClientHandler { UseCookies = false, AllowAutoRedirect = false };
        var http = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(15) };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("PokeDeck/" + Versao);
        return http;
    }

    internal static StringContent Json(object body) =>
        new(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");
}

/// <summary>
/// Contador anônimo de usuários: no máximo 1 aviso por dia, ao abrir, com um id aleatório da instalação (sem relação com
/// contas, nomes ou o PC) e a versão. Serve só para saber QUANTAS pessoas usam. Ligado por padrão; desliga no menu ⋯.
/// </summary>
internal static class ContadorUso
{
    public static string NovoId()
    {
        // 128 bits aleatórios do sistema; nada derivado do PC, do usuário ou das contas.
        return Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
    }

    /// <summary>O corpo EXATO do aviso diário (o envio e a janela "i" do menu usam este mesmo).</summary>
    internal static object CorpoPing(string id, string versao) => new { id, versao };

    /// <summary>O laço que espera o aviso de privacidade ser fechado continua só enquanto a contagem está ligada e o aviso ainda não foi visto (desligada, não há o que esperar nem o que pingar).</summary>
    public static bool AindaEsperaAviso(bool contagemLigada, bool avisado) => contagemLigada && !avisado;

    /// <summary>O dia do aviso (UTC, para valer igual em qualquer fuso).</summary>
    public static string Hoje() => DateTime.UtcNow.ToString("yyyy-MM-dd");

    /// <summary>
    /// Avisa o servidor se precisar. Devolve true quando enviou agora. Nunca lança exceção: sem servidor, sem internet ou com o
    /// contador desligado, simplesmente não faz nada.
    /// </summary>
    public static async Task<bool> PingarAsync(DeckConfig config, Action save, CancellationToken cancel = default)
    {
        try
        {
            if (!config.UsageCount || !Servidor.Configurado)
                return false;
            // D4 (dona do projeto 15/12): em instalação nova o primeiro ping só sai DEPOIS que a pessoa fecha o aviso de privacidade.
            // Quem já usava tem ContadorAvisado verdadeiro (o aviso antigo já tinha aparecido) e continua como estava.
            if (!config.ContadorAvisado)
                return false;
            if (string.IsNullOrEmpty(config.InstallId))
            {
                config.InstallId = NovoId();
                save();
            }
            string hoje = Hoje();
            if (config.LastPingDay == hoje)
                return false;
            using var response = await Servidor.Http.PostAsync(Servidor.Url + "/ping",
                Servidor.Json(CorpoPing(config.InstallId, Servidor.Versao)), cancel);
            if (!response.IsSuccessStatusCode)
                return false;
            config.LastPingDay = hoje;
            save();
            return true;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or OperationCanceledException or InvalidOperationException
            or IOException or UnauthorizedAccessException)
        {
            return false;
        }
    }
}

/// <summary>Envia o relato (bug ou sugestão) para o servidor, que abre a issue no GitHub. Nada fica no app: o token do GitHub só existe no Worker.</summary>
internal static class RelatoCliente
{
    public const int MaxTexto = 4000;
    public const int MaxDiagnostico = 12000;

    internal sealed record Resultado(bool Ok, string Mensagem, string? Link);

    /// <param name="revisado">A pessoa viu a prévia e respondeu às perguntas sobre os trechos suspeitos (o app já tirou o que ela disse que era senha ou nick): o servidor não refaz essa pergunta.</param>
    public static async Task<Resultado> EnviarAsync(string tipo, string texto, string? diagnostico, CancellationToken cancel = default, bool revisado = false)
    {
        if (!Servidor.Configurado)
            return new Resultado(false, "O envio de relatos ainda não está ativo nesta versão.", null);
        try
        {
            if (texto.Length > MaxTexto)
                texto = texto[..MaxTexto];
            if (diagnostico is { Length: > MaxDiagnostico })
                diagnostico = diagnostico[..MaxDiagnostico];
            var corpo = new Dictionary<string, object?>
            {
                ["tipo"] = tipo, // "bug" ou "sugestao"
                ["texto"] = texto,
                ["versao"] = Servidor.Versao,
                ["revisado"] = revisado,
            };
            if (!string.IsNullOrEmpty(diagnostico))
                corpo["diagnostico"] = diagnostico;
            using var response = await Servidor.Http.PostAsync(Servidor.Url + "/relato", Servidor.Json(corpo), cancel);
            string json = await response.Content.ReadAsStringAsync(cancel);
            string? link = null;
            bool naFila = false;
            try
            {
                using var doc = JsonDocument.Parse(json);
                if (doc.RootElement.TryGetProperty("url", out var u) && u.ValueKind == JsonValueKind.String)
                    link = u.GetString();
                naFila = doc.RootElement.TryGetProperty("na_fila", out var f) && f.ValueKind == JsonValueKind.True;
            }
            catch (JsonException)
            {
            }
            if (response.IsSuccessStatusCode)
                return new Resultado(true, "Relato enviado. Obrigado!", link);
            // O GitHub estava fora do ar: o servidor guardou o relato e reenvia sozinho. Nada se perdeu.
            if (naFila)
                return new Resultado(true, "O GitHub não respondeu agora, mas o servidor guardou o seu relato e vai tentar de novo sozinho. Não precisa enviar outra vez.", null);
            return new Resultado(false, (int)response.StatusCode switch
            {
                429 => "Muitos relatos em pouco tempo. Tente de novo mais tarde.",
                413 => "O texto ficou grande demais. Encurte e tente de novo.",
                _ => "Não deu para enviar agora (erro " + (int)response.StatusCode + "). Tente mais tarde.",
            }, null);
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or OperationCanceledException)
        {
            return new Resultado(false, "Não deu para enviar agora: sem conexão com o servidor.", null);
        }
    }
}
