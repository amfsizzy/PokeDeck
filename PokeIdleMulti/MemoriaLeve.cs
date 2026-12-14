namespace PokeIdleMulti;

/// <summary>
/// As regras (sem tela, para o autoteste) do cuidado com a memória das contas paradas:
/// voltar ao modo leve (ULTRA) a conta que ninguém mexe e renovar a sessão da conta que cresceu.
/// </summary>
internal static class MemoriaLeve
{
    /// <summary>Sem mexer na conta há quanto tempo ela volta ao modo leve.</summary>
    public static readonly TimeSpan LeveDepois = TimeSpan.FromMinutes(5);

    /// <summary>Sem mexer na conta há quanto tempo a renovação automática pode abrir uma sessão nova dela.</summary>
    public static readonly TimeSpan RenovarParadaDepois = TimeSpan.FromMinutes(10);

    /// <summary>Depois de abrir ou renovar, quanto esperar para tirar a memória "de partida" da conta (o começo é pesado).</summary>
    public static readonly TimeSpan BaseDepois = TimeSpan.FromMinutes(3);

    /// <summary>No mínimo isto entre duas renovações automáticas da mesma conta (trava contra repetir sem fim).</summary>
    public static readonly TimeSpan EntreRenovacoes = TimeSpan.FromHours(2);

    /// <summary>Depois de um baú (ou de o player leve abrir), quanto esperar antes de mexer na conta.</summary>
    public static readonly TimeSpan EntreBaus = TimeSpan.FromSeconds(120);

    /// <summary>Com o deck na bandeja ou minimizado ninguém está jogando: a conta pode voltar ao leve já com 1 min parada.</summary>
    public static readonly TimeSpan LeveEscondido = TimeSpan.FromMinutes(1);

    /// <summary>Com o deck à vista mas sem o foco (a pessoa está em outro programa) ou a conta fora da tela: 3 min parada.</summary>
    public static readonly TimeSpan LeveSemFoco = TimeSpan.FromMinutes(3);

    /// <summary>
    /// Quanto tempo parada a conta pode ficar fora do leve: o prazo normal só vale com a conta à vista e o deck em uso;
    /// nunca passa do prazo normal (o autoteste encurta o normal e o resto acompanha).
    /// </summary>
    public static TimeSpan Prazo(TimeSpan normal, bool deckEscondido, bool deckSemFocoOuContaFora) =>
        deckEscondido ? Min(normal, LeveEscondido) : deckSemFocoOuContaFora ? Min(normal, LeveSemFoco) : normal;

    /// <summary>Quanto além do prazo uma conta ocupada (resgate, voto, recompra, PvP) ainda é esperada antes de voltar ao leve assim mesmo.</summary>
    public static readonly TimeSpan EsperaOcupada = TimeSpan.FromMinutes(5);

    /// <summary>
    /// A conta tem algo em andamento e ainda está dentro do tempo de espera: não vai ao leve agora. Passado o limite
    /// (<see cref="EsperaOcupada"/> depois do prazo), uma conta presa não fica fora do leve para sempre.
    /// </summary>
    public static bool SegurarOcupada(bool ocupada, TimeSpan parada, TimeSpan prazo) =>
        ocupada && parada < prazo + EsperaOcupada;

    private static TimeSpan Min(TimeSpan a, TimeSpan b) => a < b ? a : b;

    /// <summary>
    /// A conta saiu do modo leve (o jogador apertou "Voltar ao jogo") e está parada: volta a ele. O deck só mexe
    /// em conta que o ULTRA dele pede ligado (UltraBy), que carregou e que ninguém está usando.
    /// </summary>
    public static bool VoltarAoLeve(bool ultraPedido, string? estadoDoJogo, bool emUso, bool pronta) =>
        ultraPedido && pronta && !emUso && estadoDoJogo == "normal";

    /// <summary>
    /// O motivo de renovar a sessão da conta parada (null: ainda não). <paramref name="acima"/> é quanto a memória do jogo
    /// da conta passou da que tinha logo depois de abrir; <paramref name="aberta"/>, há quanto tempo a sessão está aberta.
    /// </summary>
    public static string? MotivoRenovar(long acimaBytes, TimeSpan aberta, int limiteMb, int limiteHoras)
    {
        if (limiteMb > 0 && acimaBytes >= limiteMb * 1024L * 1024L)
            return $"a memória do jogo passou {acimaBytes / 1048576} MB do valor de partida (limite {limiteMb} MB)";
        if (limiteHoras > 0 && aberta >= TimeSpan.FromHours(limiteHoras))
            return $"a sessão está aberta há {aberta.TotalHours:0.#} h (limite {limiteHoras} h)";
        return null;
    }
}
