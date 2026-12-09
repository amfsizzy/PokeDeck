namespace PokeIdleMulti;

/// <summary>
/// A regra de quem entra numa vaga de live livre: a live NO AR da lista de canais da conta com o MAIOR saldo de pontos
/// (juntar onde já tem mais). Quem já está aberto e ainda está no ar fica como está (nada de trocar à toa), e o canal que
/// a pessoa escolheu na mão fica enquanto estiver no ar. Empate (ou saldo desconhecido): a ordem da lista.
/// </summary>
internal static class LivePicker
{
    public const string WhyBalance = "maior saldo";
    public const string WhyManual = "escolhida";

    /// <summary>Quanto o saldo do canal no ar de fora precisa ser maior que o da vaga automática para valer a troca (evita trocar à toa).</summary>
    public const double SwapMargin = 50;

    /// <summary>Pelo menos este tempo entre duas trocas na mesma vaga (o canal que entrou numa troca fica protegido assim).</summary>
    public static readonly TimeSpan SwapEvery = TimeSpan.FromMinutes(10);

    /// <param name="channels">A lista da conta, na ordem dela, sem as fechadas no menu.</param>
    /// <param name="live">true = no ar, false = offline, ausente/null = não deu para saber (conta como no ar).</param>
    /// <param name="slots">Quantas vagas a conta tem neste site.</param>
    /// <param name="open">As lives abertas agora nas vagas.</param>
    /// <param name="manual">Os canais que a pessoa escolheu na mão.</param>
    /// <param name="balance">O saldo conhecido do canal (null: ainda não leu).</param>
    /// <returns>Os canais que devem ficar abertos (na ordem da lista) e, para os que entraram agora numa vaga livre ou foram escolhidos na mão, o motivo.</returns>
    public static (List<string> Open, Dictionary<string, string> Why) Pick(IReadOnlyList<string> channels,
        IReadOnlyDictionary<string, bool?> live, int slots, IReadOnlyCollection<string> open, IReadOnlyCollection<string> manual,
        Func<string, double?> balance, IReadOnlyCollection<string>? avoid = null, Func<string, bool>? mayReplace = null, double margin = SwapMargin, Func<string, bool>? noBonus = null)
    {
        avoid ??= Array.Empty<string>();
        // Canal que comprovadamente não vende nenhum bônus do PokeIdle: nunca entra sozinho numa vaga (só se ela o escolher à mão).
        bool NoBonus(string c) => noBonus is not null && noBonus(c);
        bool Up(string c) => live.GetValueOrDefault(c) != false;
        var why = new Dictionary<string, string>();
        var kept = new List<string>();
        // 1º as escolhidas na mão (enquanto no ar), depois as que já estão abertas e no ar.
        foreach (var c in channels.Where(c => manual.Contains(c) && Up(c)))
            if (kept.Count < slots)
            {
                kept.Add(c);
                why[c] = WhyManual;
            }
        foreach (var c in channels.Where(c => open.Contains(c) && Up(c) && !kept.Contains(c) && !NoBonus(c)))
            if (kept.Count < slots)
                kept.Add(c);
        // Reavaliação: uma vaga AUTOMÁTICA (nem escolhida na mão, nem protegida por troca recente) cujo saldo é menor que o de um
        // canal NO AR (confirmado) de fora das vagas, por mais que a margem, passa para esse canal. No máximo 1 troca por chamada.
        if (mayReplace is not null)
        {
            var outside = channels.Where(c => live.GetValueOrDefault(c) == true && !kept.Contains(c) && !avoid.Contains(c) && !NoBonus(c) && balance(c) is not null)
                .OrderByDescending(c => balance(c)!.Value).ToList();
            if (outside.Count > 0)
                foreach (var victim in kept.Where(c => !why.ContainsKey(c) && mayReplace(c)).OrderBy(c => balance(c) ?? 0).ToList())
                {
                    var best = outside[0];
                    if (balance(best)!.Value >= (balance(victim) ?? 0) + margin)
                    {
                        kept.Remove(victim);
                        kept.Add(best);
                        why[best] = WhyBalance;
                    }
                    break;
                }
        }
        // A vaga livre vai para o maior saldo entre os que estão no ar (a ordem da lista desempata: OrderBy é estável).
        // Quem acabou de sair numa troca na mão (avoid) só volta se não sobrar outra live no ar para a vaga.
        var waiting = channels.Where(c => Up(c) && !kept.Contains(c) && !avoid.Contains(c) && !NoBonus(c)).ToList();
        var ranked = waiting.OrderByDescending(c => balance(c) ?? -1).ToList();
        if (ranked.Count < slots - kept.Count)
            ranked.AddRange(channels.Where(c => Up(c) && !kept.Contains(c) && avoid.Contains(c) && !NoBonus(c)).OrderByDescending(c => balance(c) ?? -1));
        foreach (var c in ranked.Take(Math.Max(0, slots - kept.Count)))
        {
            kept.Add(c);
            // O selo só quando o saldo decidiu: ele é maior que o de algum outro que estava esperando.
            if (balance(c) is double mine && waiting.Any(o => o != c && (balance(o) ?? -1) < mine))
                why[c] = WhyBalance;
        }
        return (channels.Where(kept.Contains).ToList(), why);
    }
}
