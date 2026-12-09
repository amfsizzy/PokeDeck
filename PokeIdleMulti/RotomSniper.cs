using System.Text.Json;
using Microsoft.Web.WebView2.Core;

namespace PokeIdleMulti;

/// <summary>
/// Liga e desliga o Rotom Sniper (a extensão do mercado) de uma conta pelo deck. A chave fica no
/// chrome.storage da extensão; o deck grava ali de dentro do content script dela na página do jogo
/// (pelo protocolo do DevTools), e o Rotom aplica na hora, como se fosse pelo cockpit.
/// </summary>
internal static class RotomSniper
{
    /// <summary>O id da loja (fixo pela chave do manifest).</summary>
    public const string Id = "olccbpdjdkbfgondiiaicmlifhbcggmk";

    private const string Key = "rotom_sniper_enabled";

    // Runtime.enable/disable de duas chamadas ao mesmo tempo se atropelariam.
    private static readonly SemaphoreSlim Gate = new(1, 1);

    /// <summary>Ligado ou desligado; null se o Rotom não está carregado na página (recarregar a conta resolve).</summary>
    public static async Task<bool?> GetEnabledAsync(CoreWebView2 core, string extensionId = Id)
    {
        // Como o Rotom lê: nunca mexido conta como ligado.
        var value = await EvalAsync(core, extensionId,
            $"new Promise(r => chrome.storage.local.get('{Key}', v => r(v['{Key}'] === undefined ? true : Boolean(v['{Key}']))))");
        return value?.ValueKind switch
        {
            JsonValueKind.True => true,
            JsonValueKind.False => false,
            _ => null,
        };
    }

    public static async Task<bool> SetEnabledAsync(CoreWebView2 core, bool enabled, string extensionId = Id)
    {
        var value = await EvalAsync(core, extensionId,
            $"new Promise(r => chrome.storage.local.set({{ '{Key}': {(enabled ? "true" : "false")} }}, () => r(!chrome.runtime.lastError)))");
        return value?.ValueKind == JsonValueKind.True;
    }

    /// <summary>As opções do Radar que a própria extensão guarda (as mesmas do cockpit dela), com o valor de fábrica onde nunca foram mexidas.</summary>
    public static readonly IReadOnlyDictionary<string, bool> RadarFlags = new Dictionary<string, bool>
    {
        ["snipeAnyShiny"] = false, ["snipeAnyP5"] = false, ["snipeByNote"] = false, ["ignoreOutland"] = false,
    };

    /// <summary>Os tetos de preço (0 = não compra nessa moeda) e a nota mínima do Radar.</summary>
    public static readonly string[] RadarNumbers =
    {
        "maxPriceShinyGold", "maxPriceShinyGems", "maxPriceP5Gold", "maxPriceP5Gems",
        "maxPriceNoteGold", "maxPriceNoteGems", "minNote",
    };

    private const string ConfigKey = "rotom_sniper_config";

    // Mesmos valores de fábrica do cockpit da extensão (cockpit.js, globalConfig).
    private const string ConfigDefaults =
        "{snipeAnyShiny:false,maxPriceShinyGold:0,maxPriceShinyGems:0,maxPriceShinyDiamonds:0,snipeAnyP5:false,maxPriceP5Gold:0,maxPriceP5Gems:0,maxPriceP5Diamonds:0," +
        "snipeByNote:false,minNote:7,maxPriceNoteGold:0,maxPriceNoteGems:0,maxPriceNoteDiamonds:0,ignoreOutland:false,maxActiveSlots:5,autoMaxAffordable:true}";

    /// <summary>As opções do Radar como estão no armazenamento da extensão (nulo se o Rotom não está na página).</summary>
    public static async Task<Dictionary<string, JsonElement>?> GetConfigAsync(CoreWebView2 core, string extensionId = Id)
    {
        var value = await EvalAsync(core, extensionId,
            $"new Promise(r => chrome.storage.local.get('{ConfigKey}', v => r(Object.assign({ConfigDefaults}, v['{ConfigKey}'] || {{}}))))");
        if (value is not { ValueKind: JsonValueKind.Object } obj)
            return null;
        return obj.EnumerateObject().ToDictionary(p => p.Name, p => p.Value.Clone());
    }

    /// <summary>Muda uma opção do Radar (só as conhecidas; o resto da configuração fica como está), como o cockpit da extensão grava.</summary>
    public static async Task<bool> SetConfigAsync(CoreWebView2 core, string key, JsonElement value, string extensionId = Id)
    {
        string literal;
        if (RadarFlags.ContainsKey(key) && value.ValueKind is JsonValueKind.True or JsonValueKind.False)
            literal = value.GetBoolean() ? "true" : "false";
        else if (Array.IndexOf(RadarNumbers, key) >= 0 && value.ValueKind == JsonValueKind.Number)
            literal = Math.Round(Math.Clamp(value.GetDouble(), 0, key == "minNote" ? 10 : 1_000_000_000), key == "minNote" ? 1 : 0)
                .ToString(System.Globalization.CultureInfo.InvariantCulture);
        else
            return false;
        // Gemas também vão no nome antigo (Diamonds), como o cockpit faz.
        var compat = key.EndsWith("Gems", StringComparison.Ordinal) ? $"c['{key[..^4]}Diamonds'] = {literal};" : "";
        var result = await EvalAsync(core, extensionId,
            $"new Promise(r => chrome.storage.local.get('{ConfigKey}', v => {{ const c = Object.assign({ConfigDefaults}, v['{ConfigKey}'] || {{}}); c['{key}'] = {literal}; {compat} " +
            $"chrome.storage.local.set({{ '{ConfigKey}': c }}, () => r(!chrome.runtime.lastError)); }}))");
        return result?.ValueKind == JsonValueKind.True;
    }

    /// <summary>Roda <paramref name="expression"/> no mundo isolado da extensão na página, onde o content script tem chrome.storage.</summary>
    private static async Task<JsonElement?> EvalAsync(CoreWebView2 core, string extensionId, string expression)
    {
        await Gate.WaitAsync();
        var contexts = new List<int>();
        void OnCreated(object? sender, CoreWebView2DevToolsProtocolEventReceivedEventArgs e)
        {
            using var doc = JsonDocument.Parse(e.ParameterObjectAsJson);
            var context = doc.RootElement.GetProperty("context");
            if (context.TryGetProperty("origin", out var origin) && origin.GetString() == $"chrome-extension://{extensionId}")
                contexts.Add(context.GetProperty("id").GetInt32());
        }
        CoreWebView2DevToolsProtocolEventReceiver? receiver = null;
        try
        {
            receiver = core.GetDevToolsProtocolEventReceiver("Runtime.executionContextCreated");
            receiver.DevToolsProtocolEventReceived += OnCreated;
            // Ao ligar, o DevTools conta todos os contextos que já existem na página.
            await core.CallDevToolsProtocolMethodAsync("Runtime.enable", "{}");
            for (int i = 0; i < 20 && contexts.Count == 0; i++)
                await Task.Delay(50);
            if (contexts.Count == 0)
                return null;
            var json = await core.CallDevToolsProtocolMethodAsync("Runtime.evaluate", JsonSerializer.Serialize(new
            {
                expression,
                contextId = contexts[0],
                awaitPromise = true,
                returnByValue = true,
            }));
            using var result = JsonDocument.Parse(json);
            return result.RootElement.TryGetProperty("result", out var r) && r.TryGetProperty("value", out var value) ? value.Clone() : null;
        }
        catch
        {
            // Página recarregando ou fechando: fica como "não carregado".
            return null;
        }
        finally
        {
            if (receiver is not null)
                receiver.DevToolsProtocolEventReceived -= OnCreated;
            try
            {
                await core.CallDevToolsProtocolMethodAsync("Runtime.disable", "{}");
            }
            catch
            {
                // A página já foi embora.
            }
            Gate.Release();
        }
    }
}
