namespace PokeIdleMulti;

/// <summary>Em que pé está o último resgate de uma conta e site, para a linha da conta.</summary>
internal enum RedeemPhase { None, Confirming, Confirmed, NotConfirmed }

/// <summary>
/// O que a pessoa vê do bônus das lives, sem nunca dizer "vencido" sem leitura do jogo que comprove:
/// (1) trocou o bônus escolhido: "lendo..." até uma leitura feita DEPOIS da troca; a releitura é pedida na hora (no máximo 1 a cada 5 s);
/// (2) resgatou: "Resgatado: XP 1 h, confirmando no jogo..." até o jogo mostrar o tempo novo (a Kick demora, até
///     <see cref="ConfirmWithin"/>); passado o prazo sem o tempo subir: "Não confirmado: pontos ainda em X, tente de novo", e vai para o registro.
/// Não muda nenhuma regra de gasto da <see cref="BonusGuard"/>; só diz quando a leitura já vale para o tipo escolhido.
/// </summary>
internal sealed class BonusView
{
    public Func<DateTime> Now { get; set; } = () => DateTime.Now;

    /// <summary>Releitura do jogo pedida pela troca do bônus: no máximo 1 a cada 5 s por conta.</summary>
    public TimeSpan ReadEvery { get; set; } = TimeSpan.FromSeconds(5);

    /// <summary>Sem leitura que traga o tipo escolhido, passado isto a linha para de dizer "lendo..." e aceita o que o jogo mostra.</summary>
    public TimeSpan GiveUp { get; set; } = TimeSpan.FromSeconds(60);

    /// <summary>Quanto o jogo tem para mostrar o tempo novo (igual ao <see cref="BonusGuard.ConfirmWithin"/>).</summary>
    public TimeSpan ConfirmWithin { get; set; } = TimeSpan.FromMinutes(10);

    /// <summary>Quanto o "não confirmado" fica na linha.</summary>
    public TimeSpan NotConfirmedStays { get; set; } = TimeSpan.FromHours(1);

    private readonly Dictionary<(int, LiveSite), DateTime> _changed = new();
    private readonly Dictionary<int, DateTime> _readStarted = new();
    private readonly Dictionary<int, DateTime> _requested = new();

    // ---------- troca do bônus escolhido ----------

    /// <summary>A pessoa trocou o bônus escolhido desta conta e site (ou desligou/ligou o resgate automático).</summary>
    public void Changed(int account, LiveSite site) => _changed[(account, site)] = Now();

    /// <summary>Uma leitura do jogo começou nesta hora (conta só se tiver COMEÇADO depois da troca).</summary>
    public void ReadStarted(int account, DateTime startedAt)
    {
        _readStarted[account] = startedAt;
    }

    /// <summary>
    /// Quanto esperar antes de reler o jogo desta conta por causa da troca: zero = já; senão o que falta (e a vaga já fica
    /// reservada, então chamar de novo dá o próximo horário).
    /// </summary>
    public TimeSpan NextRead(int account)
    {
        var now = Now();
        var at = _requested.TryGetValue(account, out var last) ? last + ReadEvery : now;
        if (at < now)
            at = now;
        _requested[account] = at;
        return at - now;
    }

    /// <summary>
    /// O tipo escolhido ainda não foi lido depois da troca: mostra "lendo...". Passa quando uma leitura que começou depois da
    /// troca traz o tipo (ou, com o jogo mandando outros tipos, prova que o escolhido não está ativo) ou quando passa <see cref="GiveUp"/>.
    /// </summary>
    public bool Pending(int account, LiveSite site, BonusSite? info, string kind)
    {
        if (!_changed.TryGetValue((account, site), out var changedAt))
            return false;
        var now = Now();
        if (now - changedAt > GiveUp)
            return false;
        if (!_readStarted.TryGetValue(account, out var started) || started < changedAt || info is null)
            return true;
        // Leitura nova: o tipo veio, ou vieram outros tipos (o jogo mandou o bloco dos bônus e este não está nele).
        return info.LeftOf(kind) is null && info.Left.Count == 0;
    }

    // ---------- resgate ----------

    private sealed class Redeem
    {
        public string Kind = "xp";
        public string Channel = "";
        public int PointsBefore, Cost, LeftBefore;
        public DateTime At;
        public DateTime? ConfirmedAt;
        public int ConfirmedLeft;
        public bool Logged, Unconfirmed;
    }

    private readonly Dictionary<(int, LiveSite), Redeem> _redeems = new();

    /// <summary>Um resgate passou: a linha da conta já diz "confirmando no jogo". <paramref name="leftBefore"/>: o tempo que o jogo mostrava.</summary>
    public void Redeemed(int account, LiveSite site, string kind, string channel, int pointsBefore, int cost, int leftBefore) =>
        _redeems[(account, site)] = new Redeem { Kind = kind, Channel = channel, PointsBefore = pointsBefore, Cost = cost, LeftBefore = leftBefore, At = Now() };

    /// <summary>O bônus ("xp", "captura", "shiny") do último resgate, ou null.</summary>
    public string? RedeemKind(int account, LiveSite site) => _redeems.TryGetValue((account, site), out var r) ? r.Kind : null;

    /// <summary>O canal do último resgate (para reler o saldo dele), ou null.</summary>
    public string? RedeemChannel(int account, LiveSite site) => _redeems.TryGetValue((account, site), out var r) ? r.Channel : null;

    /// <summary>
    /// O estado do último resgate e a frase da linha da conta. <paramref name="leftNow"/>: o tempo do bônus resgatado na última
    /// leitura (null sem leitura); <paramref name="pointsNow"/>: o saldo atual do canal (null sem leitura).
    /// O registro do "não confirmado" sai por <see cref="TakeLog"/>.
    /// </summary>
    public (RedeemPhase Phase, string Text, bool NeedsLog) RedeemState(int account, LiveSite site, int? leftNow, int? pointsNow)
    {
        if (!_redeems.TryGetValue((account, site), out var r))
            return (RedeemPhase.None, "", false);
        var now = Now();
        double since = (now - r.At).TotalSeconds;
        string name = BonusGuard.KindLabel(r.Kind);
        if (r.ConfirmedAt is DateTime c)
        {
            if (now - c > TimeSpan.FromMinutes(5))
                return (RedeemPhase.None, "", false);
            return (RedeemPhase.Confirmed, $"Bônus de {name} resgatado: agora {BonusGuard.Time(r.ConfirmedLeft)}", false);
        }
        if (leftNow is int left && left > 0 && BonusGuard.Rose(left, r.LeftBefore, Math.Min(since, ConfirmWithin.TotalSeconds)))
        {
            r.ConfirmedAt = now;
            r.ConfirmedLeft = left;
            return (RedeemPhase.Confirmed, $"Bônus de {name} resgatado: agora {BonusGuard.Time(left)}", false);
        }
        if (now - r.At <= ConfirmWithin)
            return (RedeemPhase.Confirming, $"Resgatado: {name} 1 h, confirmando no jogo...", false);
        if (now - r.At > ConfirmWithin + NotConfirmedStays)
            return (RedeemPhase.None, "", false);
        string text = pointsNow is int p
            ? (p >= r.PointsBefore
                ? $"Não confirmado: pontos ainda em {p}, tente de novo"
                : $"Não confirmado: o jogo não mostrou o tempo novo e os pontos já foram descontados ({p}); confira no jogo antes de tentar de novo")
            : "Não confirmado: o jogo não mostrou o tempo novo e não consegui ler o saldo; confira no jogo antes de tentar de novo";
        r.Unconfirmed = true;
        return (RedeemPhase.NotConfirmed, text, false);
    }

    /// <summary>Verdadeiro uma única vez por resgate que passou do prazo sem o jogo confirmar (para ir ao registro).</summary>
    public bool TakeLog(int account, LiveSite site)
    {
        if (!_redeems.TryGetValue((account, site), out var r) || !r.Unconfirmed || r.Logged)
            return false;
        r.Logged = true;
        return true;
    }

    /// <summary>
    /// O saldo para mostrar logo depois do resgate: o canal do resgate já descontado (<c>antes - custo</c>) enquanto a releitura
    /// não chega; com a releitura, o que ela trouxe. Null: sem resgate recente deste canal.
    /// </summary>
    public int? BalanceNow(int account, LiveSite site, string channel, int? read)
    {
        if (!_redeems.TryGetValue((account, site), out var r) || !string.Equals(r.Channel, channel, StringComparison.OrdinalIgnoreCase))
            return null;
        return read ?? r.PointsBefore - r.Cost;
    }
}
