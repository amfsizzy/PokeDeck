using System.Text.Json;

namespace PokeIdleMulti;

/// <summary>
/// Quais bônus do PokeIdle (XP, Captura, Shiny) cada canal vende, como a última leitura da lista de recompensas dele viu
/// (com o horário). Vale para todas as contas (é do canal). Canal que comprovadamente não vende NENHUM: "sem bônus do jogo".
/// Canal ainda não lido (ou com a leitura velha) é desconhecido e nunca é tratado como sem bônus.
/// </summary>
internal static class ChannelOffers
{
    /// <summary>Depois disso a leitura é velha: o canal volta a ser desconhecido (e o menu lê de novo).</summary>
    public static readonly TimeSpan Fresh = TimeSpan.FromHours(12);

    /// <summary>De quanto em quanto tempo o menu lê de novo a lista de recompensas de um canal.</summary>
    public static readonly TimeSpan Refresh = TimeSpan.FromHours(1);

    private static readonly object Gate = new();
    // Canais cuja lista precisa ser relida já (um resgate falhou neles): a próxima leitura periódica não espera <see cref="Refresh"/>.
    private static readonly HashSet<(LiveSite, string)> Stale = new();
    private static readonly Dictionary<(LiveSite, string), (string[] Kinds, DateTime At)> Map = new();

    // O que o jogo manda em streamersOficiais: os canais e os títulos das recompensas (por site).
    private static readonly Dictionary<LiveSite, HashSet<string>> OfficialChannels = new();
    private static readonly Dictionary<LiveSite, HashSet<string>> OfficialRewardTitles = new();

    /// <summary>Guarda a lista oficial do jogo de um site (canais e títulos das recompensas com custo).</summary>
    public static void SetOfficial(LiveSite site, IEnumerable<string> channels, IEnumerable<string> rewardTitles)
    {
        lock (Gate)
        {
            OfficialChannels[site] = channels.Select(c => c.ToLowerInvariant()).ToHashSet();
            OfficialRewardTitles[site] = rewardTitles.Select(NormTitle).Where(t => t.Length > 0).ToHashSet();
        }
    }

    /// <summary>A lista oficial de fábrica do deck por site (o deck liga ao DeckConfig ao abrir; os testes deixam vazia).</summary>
    internal static Func<LiveSite, IEnumerable<string>> FactoryOfficial { get; set; } = _ => Array.Empty<string>();

    /// <summary>O canal está na lista oficial do jogo (nunca é marcado "sem bônus do jogo").</summary>
    public static bool IsOfficial(LiveSite site, string channel)
    {
        lock (Gate)
            return (OfficialChannels.TryGetValue(site, out var set) && set.Contains(channel.ToLowerInvariant()))
                   // a lista de fábrica vale enquanto o jogo ainda não mandou a dele (abertura do deck)
                   || FactoryOfficial(site).Contains(channel, StringComparer.OrdinalIgnoreCase);
    }

    /// <summary>Os títulos de recompensa que o jogo manda (todos os sites, já normalizados), para casar o título do canal.</summary>
    public static string[] OfficialTitles()
    {
        lock (Gate)
            return OfficialRewardTitles.Values.SelectMany(x => x).Distinct().ToArray();
    }

    /// <summary>Título sem acento, caixa e espaços repetidos (para comparar com os do jogo).</summary>
    public static string NormTitle(string? title) => System.Text.RegularExpressions.Regex.Replace(
        (title ?? "").Normalize(System.Text.NormalizationForm.FormD).Where(c => System.Globalization.CharUnicodeInfo.GetUnicodeCategory(c)
            != System.Globalization.UnicodeCategory.NonSpacingMark).Aggregate("", (a, c) => a + c).ToLowerInvariant(), @"\s+", " ").Trim();

    /// <summary>Relógio (os testes trocam).</summary>
    internal static Func<DateTime> Now { get; set; } = () => DateTime.Now;

    /// <summary>Os tipos de bônus do jogo, com a palavra do título de cada um (xp, capture, lure).</summary>
    internal static Dictionary<string, string> KindWords() => Enum.GetValues<KickReward>()
        .ToDictionary(k => k.ToString().ToLowerInvariant(), k => PointsRedeemer.Word(k));

    /// <summary>Guarda o que o canal vende agora (lista vazia: não vende nenhum bônus do jogo).</summary>
    public static void Note(LiveSite site, string channel, IEnumerable<string> kinds)
    {
        lock (Gate)
        {
            Map[(site, channel.ToLowerInvariant())] = (kinds.ToArray(), Now());
            Stale.Remove((site, channel.ToLowerInvariant()));
        }
    }

    /// <summary>Um resgate falhou neste canal: a lista de recompensas dele (o que vende, preço) é relida na próxima leitura.</summary>
    public static void MarkStale(LiveSite site, string channel)
    {
        lock (Gate)
            Stale.Add((site, channel.ToLowerInvariant()));
    }

    /// <summary>Lê o "sells" do JSON de uma leitura/script (sem o campo ou nulo: não deu para saber, nada muda).</summary>
    public static void NoteJson(LiveSite site, string channel, string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind == JsonValueKind.Object && doc.RootElement.TryGetProperty("sells", out var sells)
                && sells.ValueKind == JsonValueKind.Array)
                Note(site, channel, sells.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.String).Select(x => x.GetString()!));
        }
        catch (JsonException)
        {
            // resposta que não é JSON: segue desconhecido
        }
    }

    /// <summary>O que o canal vende (null: desconhecido ou leitura velha).</summary>
    public static string[]? Sells(LiveSite site, string channel)
    {
        lock (Gate)
            return Map.TryGetValue((site, channel.ToLowerInvariant()), out var e) && Now() - e.At < Fresh ? e.Kinds : null;
    }

    /// <summary>Comprovadamente sem nenhum bônus do jogo (lido há pouco e a lista não tem XP, Captura nem Shiny).</summary>
    public static bool NoBonus(LiveSite site, string channel) => !IsOfficial(site, channel) && Sells(site, channel) is { Length: 0 };

    /// <summary>Precisa ler de novo a lista de recompensas do canal (nunca lida ou lida há mais de <see cref="Refresh"/>).</summary>
    public static bool NeedsRead(LiveSite site, string channel)
    {
        lock (Gate)
            return Stale.Contains((site, channel.ToLowerInvariant()))
                   || !(Map.TryGetValue((site, channel.ToLowerInvariant()), out var e) && Now() - e.At < Refresh);
    }

    /// <summary>Só para os testes.</summary>
    internal static void Clear()
    {
        lock (Gate)
        {
            Map.Clear();
            Stale.Clear();
            OfficialChannels.Clear();
            OfficialRewardTitles.Clear();
        }
    }
}
