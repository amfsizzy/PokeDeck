namespace PokeIdleMulti;

/// <summary>
/// As travas de tempo das trocas de live (por conta e site), em um lugar só para testar:
/// a proteção de 10 min do canal que entrou numa troca automática (<see cref="LivePicker.SwapEvery"/>), que a troca por
/// saldo respeita, mas que a PESSOA vence (muda a lista de canais ou escolhe um canal: <see cref="ClearProtect"/>); e o
/// canal tirado na mão, que não volta sozinho por 30 min (<see cref="AvoidFor"/>), mostra a hora de volta e é liberado
/// na hora quando ela o escolhe de novo (<see cref="Release"/>).
/// </summary>
internal sealed class SwapGuard
{
    /// <summary>Quanto tempo o canal tirado na mão não volta sozinho para a vaga.</summary>
    public static readonly TimeSpan AvoidFor = TimeSpan.FromMinutes(30);

    /// <summary>Relógio (os testes trocam).</summary>
    public Func<DateTime> Now { get; set; } = () => DateTime.Now;

    private readonly Dictionary<(int, LiveSite, string), DateTime> _protect = new();
    private readonly Dictionary<(int, LiveSite), Dictionary<string, DateTime>> _avoid = new();

    /// <summary>O canal que entrou numa troca automática fica protegido de outra troca por <see cref="LivePicker.SwapEvery"/>.</summary>
    public void Protect(int account, LiveSite site, string channel) => _protect[(account, site, channel)] = Now() + LivePicker.SwapEvery;

    /// <summary>A vaga deste canal pode ser trocada por saldo agora (não está protegido).</summary>
    public bool CanReplace(int account, LiveSite site, string channel) =>
        !(_protect.TryGetValue((account, site, channel), out var until) && until > Now());

    /// <summary>A pessoa mexeu (lista de canais ou escolha na mão): a proteção vale zero. Sem conta/site: de todos.</summary>
    public void ClearProtect(int? account = null, LiveSite? site = null)
    {
        foreach (var key in _protect.Keys.Where(k => (account is null || k.Item1 == account) && (site is null || k.Item2 == site)).ToList())
            _protect.Remove(key);
    }

    /// <summary>Trocou na mão: o canal que saiu não volta sozinho por <see cref="AvoidFor"/>; o que entrou é liberado.</summary>
    public void Swap(int account, LiveSite site, string from, string to)
    {
        Release(account, site, to);
        if (from.Length > 0)
        {
            if (!_avoid.TryGetValue((account, site), out var map))
                _avoid[(account, site)] = map = new Dictionary<string, DateTime>();
            map[from] = Now() + AvoidFor;
        }
    }

    /// <summary>A pessoa escolheu este canal de novo: sai da lista de "não volta sozinho" na hora.</summary>
    public void Release(int account, LiveSite site, string channel)
    {
        if (_avoid.TryGetValue((account, site), out var map))
            map.Remove(channel);
    }

    /// <summary>Os canais tirados na mão que ainda não podem voltar sozinhos (os vencidos saem da lista).</summary>
    public List<string> Avoided(int account, LiveSite site) => AvoidedUntil(account, site).Select(p => p.Channel).ToList();

    /// <summary>Os mesmos canais, com a hora em que voltam a poder entrar sozinhos.</summary>
    public List<(string Channel, DateTime Until)> AvoidedUntil(int account, LiveSite site)
    {
        if (!_avoid.TryGetValue((account, site), out var map))
            return new List<(string, DateTime)>();
        foreach (var gone in map.Where(p => p.Value <= Now()).Select(p => p.Key).ToList())
            map.Remove(gone);
        return map.Select(p => (p.Key, p.Value)).OrderBy(p => p.Value).ToList();
    }

    /// <summary>"volta às 14:35" para o menu (o texto de um canal tirado na mão).</summary>
    public static string ReturnText(DateTime until) => $"volta às {until:HH:mm}";
}

/// <summary>
/// Limite para ler os saldos "na hora" (ao abrir o menu Lives, ao mudar a lista): no máximo 1 releitura a cada
/// <see cref="Every"/>, para o abrir e fechar do menu não disparar em rajada.
/// </summary>
internal sealed class BalanceThrottle
{
    public static readonly TimeSpan Every = TimeSpan.FromSeconds(15);

    public Func<DateTime> Now { get; set; } = () => DateTime.Now;

    private DateTime? _last;

    /// <summary>Pode reler agora? Se sim, já conta como feita.</summary>
    public bool Allow()
    {
        var now = Now();
        if (_last is DateTime last && now - last < Every)
            return false;
        _last = now;
        return true;
    }

    /// <summary>A leitura periódica também conta (o menu não repete uma que acabou de acontecer).</summary>
    public void Mark() => _last = Now();
}
