using System.Text.Json;

namespace PokeIdleMulti;

/// <summary>O que o autohunt.js da página devolve (<c>__deckAutoHunt.status()</c>).</summary>
internal sealed class AutoHuntStatus
{
    public bool On { get; set; }
    public bool Connected { get; set; }

    /// <summary>A /hunt está na página (o AutoHunt só lê dela).</summary>
    public bool Hunt { get; set; }

    /// <summary>Por que está parado (null: trabalhando ou desligado).</summary>
    public string? Reason { get; set; }

    /// <summary>A caçada em que a conta está, a escolhida pela /hunt, o filtro e a ordem que ela está seguindo.</summary>
    public string? Current { get; set; }
    public string? Target { get; set; }
    public string? Region { get; set; }
    public string? Order { get; set; }
    public int Sent { get; set; }

    /// <summary>A linha curta do menu: "Caçada: … · filtro: … · …" ou "Parado: motivo".</summary>
    public string Line { get; set; } = "";

    /// <summary>O motivo atual de estar ou não trocando, sem os segundos que mudam a cada instante (vai para o deck.log só quando muda).</summary>
    public string? Hold { get; set; }

    public List<string> Log { get; set; } = new();
}

/// <summary>
/// O AutoHunt de cada conta (botão AutoHunt na HUD): o script da página (autohunt.js) que manda a conta para a melhor caçada
/// da lista da extensão /hunt. Só existe na conta com ele ligado (Desligado: nada é injetado).
/// </summary>
internal static class AutoHunt
{
    public const string StatusScript =
        "(() => { try { return window.__deckAutoHunt ? JSON.stringify(window.__deckAutoHunt.status()) : null; }" +
        " catch (e) { return JSON.stringify({ error: String(e && e.message || e) }); } })()";

    public static string SetScript(bool on) =>
        $"window.__deckAutoHunt ? window.__deckAutoHunt.set({(on ? "true" : "false")}) : false";

    /// <summary>O script da página (autohunt.js).</summary>
    public static string Script => Seguranca.AplicaTeste(_modelo);

    private static readonly string _modelo = ReadScript();

    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true };

    /// <summary>O último resumo que não deu para ler (vai para o deck.log).</summary>
    public static string? LastError { get; private set; }

    /// <summary>Lê o resumo; um erro dentro do script volta como { error } (null aqui, com o porquê em <see cref="LastError"/>).</summary>
    public static AutoHuntStatus? Parse(string? json)
    {
        try
        {
            var text = json is null or "null" ? null : JsonSerializer.Deserialize<string>(json);
            if (text is null)
                return null;
            using var doc = JsonDocument.Parse(text);
            if (doc.RootElement.TryGetProperty("error", out var error))
            {
                LastError = error.ToString();
                return null;
            }
            return JsonSerializer.Deserialize<AutoHuntStatus>(text, Json);
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException)
        {
            LastError = e.Message;
            return null;
        }
    }

    private static string ReadScript()
    {
        using var stream = typeof(AutoHunt).Assembly.GetManifestResourceStream("autohunt.js")!;
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }
}
