using System.Text.Json;

namespace PokeIdleMulti;

/// <summary>O que o bonus.js da página devolve (<c>__deckBonus.summary()</c>): o bônus das lives da Twitch e da Kick no jogo.</summary>
internal sealed class BonusSummary
{
    public bool Connected { get; set; }

    /// <summary>null: o jogo não mandou o bloco.</summary>
    public BonusSite? Twitch { get; set; }
    public BonusSite? Kick { get; set; }
}

/// <summary>O script da página que lê o bônus das lives (bonus.js) e a leitura dele.</summary>
internal static class Bonus
{
    public const string SummaryScript = "window.__deckBonus ? JSON.stringify(window.__deckBonus.summary()) : null";

    public static string Script => Seguranca.AplicaTeste(_modelo);

    private static readonly string _modelo = ReadScript();

    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true };

    public static BonusSummary? Parse(string? json)
    {
        try
        {
            var text = json is null or "null" ? null : JsonSerializer.Deserialize<string>(json);
            return text is null ? null : JsonSerializer.Deserialize<BonusSummary>(text, Json);
        }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException)
        {
            return null;
        }
    }

    private static string ReadScript()
    {
        using var stream = typeof(Bonus).Assembly.GetManifestResourceStream("bonus.js")!;
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }
}

/// <summary>O bônus das lives de um site no jogo (o bloco twitch ou kick do estado da conta, lido pelo bonus.js).</summary>
internal sealed class BonusSite
{
    /// <summary>A conta vinculou o site no jogo (sem isso os pontos voltam).</summary>
    public bool Linked { get; set; }

    /// <summary>Quantos segundos faltam para cada bônus vencer ("xp", "captura", "shiny"; 0: sem bônus).</summary>
    public Dictionary<string, int> Left { get; set; } = new();

    /// <summary>Quanto falta de um bônus; null se o jogo ainda não mandou esse tipo (não é o mesmo que "venceu", que é 0).</summary>
    public int? LeftOf(string kind) => Left.TryGetValue(kind, out int v) ? v : null;

    /// <summary>Os canais oficiais com os bônus do PokeIdle.</summary>
    public List<BonusChannel> Channels { get; set; } = new();

    /// <summary>As recompensas do PokeIdle que o jogo manda (título e custo), para casar com a lista de cada canal.</summary>
    public List<BonusReward> Rewards { get; set; } = new();
}

internal sealed class BonusReward
{
    public string Title { get; set; } = "";
    public int Cost { get; set; }
}

internal sealed class BonusChannel
{
    public string Login { get; set; } = "";
    public bool Live { get; set; }
}

/// <summary>
/// A guarda do bônus (Lives → Config…, por conta): o resgate automático só usa os pontos das lives abertas, e quando os
/// streamers delas saem do ar o bônus vence com pontos parados em outros canais. Com o bônus escolhido da conta num site
/// vencendo em menos de <see cref="Threshold"/> (ou vencido), a guarda lê o saldo dos canais da lista e dos oficiais do
/// jogo que não estão abertos na conta, escolhe o de maior saldo (no ar ou não), e o deck resgata 1 ali. Depois confere no jogo se o tempo do bônus subiu. Aqui fica o estado e a
/// escolha; o resgate (numa página escondida do canal) é do deck.
/// </summary>
internal sealed class BonusGuard
{
    /// <summary>A partir de quanto falta para vencer a guarda age.</summary>
    public TimeSpan Threshold { get; set; } = TimeSpan.FromMinutes(3);

    /// <summary>De quanto em quanto tempo a guarda anota no registro por que não resgatou (por conta e site).</summary>
    public TimeSpan AuditEvery { get; set; } = TimeSpan.FromMinutes(5);

    private readonly Dictionary<(int Account, LiveSite Site, string Tag), DateTime> _audited = new();

    /// <summary>Deixa anotar o motivo agora (no máximo 1 vez por <see cref="AuditEvery"/> por conta, site e tipo de anotação).</summary>
    public bool AuditDue(int account, LiveSite site, string tag = "guarda")
    {
        if (_audited.TryGetValue((account, site, tag), out var at) && DateTime.Now - at < AuditEvery)
            return false;
        _audited[(account, site, tag)] = DateTime.Now;
        return true;
    }

    private readonly Dictionary<(int Account, LiveSite Site, string Tag), string> _state = new();

    /// <summary>
    /// O registro só ganha linha quando o estado MUDA (resgatou, recusou, passou a esperar, o motivo mudou), não a cada
    /// checagem: a mesma situação repetida (por exemplo "não resgato, o bônus tem 5 h") fica só na primeira vez.
    /// </summary>
    public bool StateChanged(int account, LiveSite site, string tag, string state)
    {
        if (_state.TryGetValue((account, site, tag), out var old) && old == state)
            return false;
        _state[(account, site, tag)] = state;
        return true;
    }

    /// <summary>
    /// O último resgate de uma conta e site, lido das linhas do registro ("resgatou … (500 pontos; sobraram 240)"):
    /// a hora, o custo e a sobra. Null se nunca resgatou nas linhas dadas.
    /// </summary>
    public static (DateTime At, int Cost, int Left)? LastRedeem(IEnumerable<string> lines, LiveSite site)
    {
        (DateTime, int, int)? best = null;
        string tag = $" · {site} · ";
        foreach (var line in lines)
        {
            if (!line.Contains(tag) || !line.Contains(": resgatou "))
                continue;
            var m = System.Text.RegularExpressions.Regex.Match(line, @"\((?:[^()]*; )?(\d+) pontos; sobraram (\d+)");
            if (!m.Success || line.Length < 14 || !DateTime.TryParseExact(line[..14], "dd/MM/yy HH:mm",
                    System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out var at))
                continue;
            if (best is null || at >= best.Value.Item1)
                best = (at, int.Parse(m.Groups[1].Value), int.Parse(m.Groups[2].Value));
        }
        return best is { } b ? (b.Item1, b.Item2, b.Item3) : null;
    }

    /// <summary>"último 14:20 (500 pts, sobraram 240) · próxima checagem 14:25" para o menu Lives (vazio sem nada a dizer).</summary>
    public static string DetailText((DateTime At, int Cost, int Left)? last, DateTime? next, DateTime now)
    {
        var parts = new List<string>();
        if (last is { } l)
            parts.Add($"último resgate {(l.At.Date == now.Date ? l.At.ToString("HH:mm") : l.At.ToString("dd/MM HH:mm"))} ({l.Cost} pts, sobraram {l.Left})");
        else
            parts.Add("sem resgate registrado");
        if (next is DateTime n)
            parts.Add($"próxima checagem {(n < now ? now : n):HH:mm}");
        return string.Join(" · ", parts);
    }

    /// <summary>Quanto vale a leitura do saldo de um canal (o de canal offline nem muda).</summary>
    public TimeSpan ReadFor { get; set; } = TimeSpan.FromMinutes(30);

    /// <summary>Canal NO AR: o saldo sobe de verdade, então a leitura vale bem menos (o de canal offline nem muda).</summary>
    public TimeSpan LiveReadFor { get; set; } = TimeSpan.FromMinutes(5);

    /// <summary>
    /// Depois do resgate, até quando o jogo tem para mostrar o tempo a mais. A Kick soma com atraso de alguns minutos:
    /// prova de 07/12/2026, conta 1, canal axt: resgate às 00:11 (o jogo mostrava 14 min), leituras do deck às 00:12
    /// (13 min, ainda sem somar) e, segundo a dona do projeto, o tempo novo apareceu por volta de 00:15 ("agora foi"): o resgate NÃO foi
    /// perdido. Por isso 5 min era pouco e a guarda dava o resgate como falho; antes de ~10 min nada se lê como falha e nada
    /// é resgatado de novo (não gastar em dobro por causa do atraso).
    /// </summary>
    public TimeSpan ConfirmWithin { get; set; } = TimeSpan.FromMinutes(10);

    /// <summary>O nome do bônus no jogo ("xp", "captura", "shiny").</summary>
    public static string Kind(KickReward reward) => reward switch
    {
        KickReward.Capture => "captura",
        KickReward.Lure => "shiny",
        _ => "xp",
    };

    /// <summary>O nome do bônus para o registro ("XP", "Captura", "Shiny").</summary>
    public static string KindName(KickReward reward) => reward switch
    {
        KickReward.Capture => "Captura",
        KickReward.Lure => "Shiny",
        _ => "XP",
    };

    /// <summary>"35 min", "2 h 10 min".</summary>
    public static string Time(int secs) =>
        secs >= 3600 ? (secs % 3600 / 60 == 0 ? $"{secs / 3600} h" : $"{secs / 3600} h {secs % 3600 / 60:00} min") : $"{Math.Max(1, secs / 60)} min";

    /// <summary>"XP", "Captura", "Shiny" a partir do nome do bônus no jogo ("xp", "captura", "shiny").</summary>
    public static string KindLabel(string kind) => kind == "captura" ? "Captura" : kind == "shiny" ? "Shiny" : "XP";

    /// <summary>O bônus de um título de recompensa ("Bônus +15% XP PokeIdle", "Capture Boost", "Secret Lure"); null se não for de bônus.</summary>
    public static string? KindOfTitle(string? title)
    {
        if (string.IsNullOrEmpty(title))
            return null;
        if (title.Contains("Capture", StringComparison.OrdinalIgnoreCase))
            return "captura";
        if (title.Contains("Lure", StringComparison.OrdinalIgnoreCase))
            return "shiny";
        return title.Contains("XP", StringComparison.OrdinalIgnoreCase) ? "xp" : null;
    }

    /// <summary>Os bônus ativos com o tempo ("XP 1 h · Captura 48 min"), o escolhido primeiro, depois do mais longo para o mais curto.</summary>
    public static string ActiveText(BonusSite info, string? chosenKind = null) =>
        string.Join(" · ", info.Left.Where(k => k.Value > 0).OrderByDescending(k => k.Key == chosenKind).ThenByDescending(k => k.Value)
            .Select(k => $"{KindLabel(k.Key)} {Time(k.Value)}"));

    /// <summary>O tempo do bônus subiu depois do resgate (1 h a mais, com folga de 30 min): o jogo já mostra o tempo novo.</summary>
    public static bool Rose(int left, int leftBefore, double sinceSeconds) => left > leftBefore - sinceSeconds + 1800;

    /// <summary>O estado da guarda numa conta e num site.</summary>
    public sealed class Slot
    {
        public bool Busy;
        public DateTime HoldUntil;

        /// <summary>O último resgate da guarda, ainda sem o jogo mostrar o tempo a mais, e quanto faltava antes dele.</summary>
        public DateTime? RedeemedAt;
        public int LeftBefore;

        /// <summary>Já disse no registro que nenhum canal tinha os pontos (volta quando o bônus sobe).</summary>
        public bool NoneNoted;

        /// <summary>A última leitura de cada canal: o saldo, o custo do bônus (o mais barato liberado) e se está pausado.</summary>
        public readonly Dictionary<string, (DateTime At, int? Points, int? Cost, bool Paused)> Reads = new(StringComparer.OrdinalIgnoreCase);

        /// <summary>As durações (1, 3, 5, 10 h) que cada canal listou na última leitura, com o preço real e se estão pausadas.</summary>
        public readonly Dictionary<string, List<PointsRedeemer.BonusDuration>> Durations = new(StringComparer.OrdinalIgnoreCase);
    }

    private readonly Dictionary<(int Account, LiveSite Site), Slot> _slots = new();

    public Slot SlotOf(int account, LiveSite site)
    {
        if (!_slots.TryGetValue((account, site), out var slot))
            _slots[(account, site)] = slot = new Slot();
        return slot;
    }

    /// <summary>Recomeça do zero (ao salvar Lives → Config…).</summary>
    public void Restart() { _slots.Clear(); _audited.Clear(); _state.Clear(); }

    /// <summary>
    /// Os canais onde a guarda pode resgatar: os da lista do deck e os oficiais do jogo, sem os abertos agora na conta
    /// (neles quem resgata é o resgate automático).
    /// </summary>
    public static List<string> Candidates(IEnumerable<string> configured, BonusSite site, IEnumerable<string> open)
    {
        var skip = new HashSet<string>(open, StringComparer.OrdinalIgnoreCase);
        return configured.Concat(site.Channels.Select(c => c.Login)).Where(c => c.Length > 0 && !skip.Contains(c))
            .Distinct(StringComparer.OrdinalIgnoreCase).ToList();
    }

    /// <summary>Precisa ler o canal de novo (sem leitura, ou mais velha que <see cref="ReadFor"/>).</summary>
    public bool Stale(Slot slot, string channel, bool live = false) =>
        !slot.Reads.TryGetValue(channel, out var read) || DateTime.Now - read.At > (live ? LiveReadFor : ReadFor);

    /// <summary>Guarda a leitura de um canal (o JSON das leituras sem a página: points, cost, paused).</summary>
    public static void Remember(Slot slot, string channel, string json)
    {
        int? points = null, cost = null;
        bool paused = false;
        try
        {
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            points = root.TryGetProperty("points", out var p) && p.TryGetInt32(out int pv) ? pv : null;
            cost = root.TryGetProperty("cost", out var k) && k.TryGetInt32(out int kv) ? kv : null;
            paused = root.TryGetProperty("paused", out var z) && z.ValueKind == JsonValueKind.True;
        }
        catch (JsonException)
        {
            // Fica sem saldo: não entra na escolha.
        }
        slot.Reads[channel] = (DateTime.Now, points, cost, paused);
        var durations = PointsRedeemer.ParseDurations(json);
        if (durations.Count > 0)
            slot.Durations[channel] = durations;
    }

    /// <summary>
    /// O canal para resgatar: com saldo para o bônus (o mais barato liberado) e o bônus não pausado; o de MAIOR saldo, no ar ou
    /// não (empate: o fora do ar primeiro, os pontos dele estão parados). Null: nenhum tem.
    /// </summary>
    public static (string Channel, int Points, int Cost, bool Live)? Pick(Slot slot, IEnumerable<string> candidates, BonusSite site)
    {
        var live = new HashSet<string>(site.Channels.Where(c => c.Live).Select(c => c.Login), StringComparer.OrdinalIgnoreCase);
        return candidates
            .Where(c => slot.Reads.TryGetValue(c, out var r) && r is { Points: int pts, Cost: int cost, Paused: false } && pts >= cost)
            .Select(c => (Channel: c, Points: slot.Reads[c].Points!.Value, Cost: slot.Reads[c].Cost!.Value, Live: live.Contains(c)))
            .OrderByDescending(x => x.Points).ThenBy(x => x.Live)
            .Select(x => ((string, int, int, bool)?)x).FirstOrDefault();
    }
}
