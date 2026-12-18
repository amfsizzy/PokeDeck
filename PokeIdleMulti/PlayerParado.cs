using System.Globalization;

namespace PokeIdleMulti;

/// <summary>
/// A decisão de "o vídeo da live está parado?" sem tela nem relógio de verdade: cada conferência traz a leitura do player
/// ("pausado prontidão tempo", ou "sem", "travada", "carregando") e o resultado diz se o vídeo andou e se a página deve ser recarregada.
/// O "relógio" é o tempo do vídeo que vem na leitura, então o teste injeta a sequência de leituras que quiser.
/// </summary>
internal static class PlayerParado
{
    /// <summary>Onde o vídeo estava na última conferência, quantas seguidas ele não andou, quantas recargas seguidas e o total de recargas.</summary>
    internal readonly record struct Estado(double? VideoTime, int Stalls, int Retries, int Reloads);

    /// <summary>
    /// Andando = não pausado e o tempo do vídeo passou do da conferência anterior. Parado em duas conferências seguidas (depois 4 e 8,
    /// conforme as recargas seguidas) manda recarregar só aquela página.
    /// </summary>
    internal static (Estado Novo, bool? Andando, bool Recarregar) Avaliar(Estado e, string leitura)
    {
        var parts = leitura.Split(' ');
        bool moving = false;
        var tempo = e.VideoTime;
        if (parts.Length == 3 && parts[0] == "false"
            && double.TryParse(parts[2], NumberStyles.Float, CultureInfo.InvariantCulture, out double time))
        {
            moving = e.VideoTime is not double last || time > last;
            tempo = time;
        }
        if (moving)
            return (e with { VideoTime = tempo, Stalls = 0, Retries = 0 }, true, false);
        int stalls = e.Stalls + 1;
        if (stalls >= 2 << Math.Min(e.Retries, 2))
            return (e with { VideoTime = tempo, Stalls = stalls, Retries = e.Retries + 1, Reloads = e.Reloads + 1 }, false, true);
        return (e with { VideoTime = tempo, Stalls = stalls }, false, false);
    }
}
