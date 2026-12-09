namespace PokeIdleMulti;

/// <summary>
/// A única trava do resgate que a PESSOA pede ("resgatar aqui" e os botões XP / Cap. / Shiny): ignorar em silêncio o segundo clique
/// do MESMO bônus (mesma conta, site, tipo e duração) enquanto o primeiro pedido ainda está em andamento (alguns segundos).
/// Nada mais trava: outro bônus passa na hora, o mesmo bônus de novo depois que o primeiro terminou também (os bônus acumulam
/// tempo), e nenhum botão fica apagado por resgate recente, falta de Auto-resgate ou saldo (o erro vira aviso que some sozinho).
/// </summary>
internal sealed class ManualRedeemGuard
{
    private readonly HashSet<(int, LiveSite, string, int)> _busy = new();

    private static (int, LiveSite, string, int) Key(int account, LiveSite site, string kind, int hours) =>
        (account, site, kind.ToLowerInvariant(), hours <= 0 ? 1 : hours);

    /// <summary>Marca o pedido como em andamento. False: o mesmo pedido já corre (segundo clique), e deve ser ignorado em silêncio.</summary>
    public bool Begin(int account, LiveSite site, string kind, int hours) => _busy.Add(Key(account, site, kind, hours));

    /// <summary>O pedido terminou (passou ou deu erro): o mesmo bônus já pode ser pedido de novo.</summary>
    public void End(int account, LiveSite site, string kind, int hours) => _busy.Remove(Key(account, site, kind, hours));

    /// <summary>O mesmo pedido ainda corre?</summary>
    public bool InFlight(int account, LiveSite site, string kind, int hours) => _busy.Contains(Key(account, site, kind, hours));
}
