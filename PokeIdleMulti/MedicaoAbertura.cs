using System.Globalization;

namespace PokeIdleMulti;

/// <summary>
/// A medição local da abertura do deck (só números, nunca nick): quanto levou para a barra ficar pronta e para as contas
/// iniciarem, quando todas ficaram de pé e o pico de memória nos primeiros minutos. Sem tela, para o teste.
/// A linha vai para o consumo.log uma vez, quando a janela de medição fecha.
/// </summary>
internal sealed class MedicaoAbertura
{
    /// <summary>Quanto tempo depois de abrir o pico é acompanhado (o começo é o pesado; depois o consumo.log de 10 em 10 min cobre).</summary>
    public static readonly TimeSpan Janela = TimeSpan.FromMinutes(3);

    private readonly DateTime _inicio;
    private long _picoBytes;
    private int _amostras;
    private TimeSpan? _barra, _iniciadas, _prontas;
    private bool _emitida;

    public MedicaoAbertura(DateTime inicio) => _inicio = inicio;

    public long PicoBytes => _picoBytes;
    public int Amostras => _amostras;
    public bool Emitida => _emitida;

    /// <summary>A barra (HUD) avisou que está pronta; só a primeira vez conta.</summary>
    public void BarraPronta(DateTime agora) => _barra ??= agora - _inicio;

    /// <summary>As contas ligadas terminaram de iniciar o navegador (o jogo ainda pode estar carregando).</summary>
    public void ContasIniciadas(DateTime agora) => _iniciadas ??= agora - _inicio;

    /// <summary>"Todas prontas": há ao menos uma conta ligada e toda conta ligada está com o jogo no ar (sem conta ligada não é "pronta em 0 s").</summary>
    public static bool TodasProntas(IEnumerable<(bool Desligada, bool NoAr)> contas)
    {
        var ligadas = contas.Where(c => !c.Desligada).ToList();
        return ligadas.Count > 0 && ligadas.All(c => c.NoAr);
    }

    /// <summary>Uma medição do consumo total do deck; <paramref name="todasProntas"/>: toda conta ligada já está com o jogo no ar.</summary>
    public void Amostra(DateTime agora, long totalBytes, bool todasProntas)
    {
        if (_emitida || agora - _inicio > Janela + TimeSpan.FromMinutes(1))
            return;
        if (agora - _inicio <= Janela)
        {
            _amostras++;
            _picoBytes = Math.Max(_picoBytes, totalBytes);
        }
        if (todasProntas)
            _prontas ??= agora - _inicio;
    }

    /// <summary>A linha final (uma só vez, depois da janela); null antes disso.</summary>
    public string? Linha(DateTime agora)
    {
        if (_emitida || agora - _inicio < Janela)
            return null;
        _emitida = true;
        string S(TimeSpan? t) => t is TimeSpan v ? v.TotalSeconds.ToString("0.0", CultureInfo.InvariantCulture) + " s" : "não chegou";
        return $"{agora:dd/MM/yy HH:mm}  abertura: barra pronta em {S(_barra)}, contas iniciadas em {S(_iniciadas)}, " +
               $"jogos no ar em {S(_prontas)}, pico de memória {_picoBytes / 1048576} MB ({_amostras} medições nos primeiros {Janela.TotalMinutes:0} min)";
    }

    /// <summary>A linha "por conta" do histórico: memória do jogo e CPU (em núcleos) de cada conta, por número (nunca o apelido).</summary>
    public static string LinhaPorConta(DateTime agora, IReadOnlyList<(long Bytes, double Cores)> contas) =>
        $"{agora:dd/MM/yy HH:mm}  por conta | " + string.Join(" | ", contas.Select((c, i) =>
            c.Bytes > 0 ? $"conta {i + 1} {c.Bytes / 1048576} MB {c.Cores.ToString("0.00", CultureInfo.InvariantCulture)}" : $"conta {i + 1} sem jogo"));
}

/// <summary>O intervalo entre uma conta e a seguinte na abertura do deck.</summary>
internal static class AberturaEscalonada
{
    public static readonly TimeSpan Intervalo = TimeSpan.FromSeconds(1.5);

    /// <summary>Quanto a conta de posição <paramref name="posicao"/> (0 = a primeira) espera para abrir; o autoteste não espera.</summary>
    public static TimeSpan Espera(int posicao, bool autoteste) => autoteste || posicao <= 0 ? TimeSpan.Zero : TimeSpan.FromTicks(Intervalo.Ticks * posicao);

    /// <summary>
    /// Depois da espera (ou ao ligar a conta), ainda pode criar o navegador dela? Não, se o deck está fechando, se a conta foi
    /// desligada nesse meio tempo, se o navegador já existe ou se outra abertura da mesma conta já está em curso
    /// (criar duas vezes duplicaria os ouvintes e os scripts e faria o jogo abrir "em outro lugar").
    /// </summary>
    public static bool PodeAbrir(bool saindo, bool desligada, bool temNavegador, bool abrindo) =>
        !saindo && !desligada && !temNavegador && !abrindo;

    /// <summary>
    /// Depois da abertura das contas, o deck segue (relógio, lives, contador)? Não, se ele está fechando: o relógio que o
    /// fechamento acabou de parar não pode ser religado, e janela de lives não abre num deck que está saindo.
    /// </summary>
    public static bool Seguir(bool saindo, bool cancelada, bool descartado) => !saindo && !cancelada && !descartado;

    /// <summary>
    /// Ligar a conta que já tem navegador: navega (recarrega o jogo)? Não, se a abertura dela ainda está em curso, pois ela mesma
    /// navega no fim; navegar antes carregaria o jogo duas vezes, a primeira sem os scripts do deck.
    /// </summary>
    public static bool NavegarAoLigar(bool abrindo) => !abrindo;

    /// <summary>
    /// O navegador da conta falhou ao abrir: o erro sobe (autoteste, que precisa reportar)? Fora dele, a falha é registrada, a
    /// conta fica em "falhou" e as outras contas seguem abrindo; com o deck fechando, nem isso.
    /// </summary>
    public static FalhaAbertura TratarFalha(bool autoteste, bool saindo) =>
        autoteste ? FalhaAbertura.Propagar : saindo ? FalhaAbertura.Ignorar : FalhaAbertura.Registrar;
}

internal enum FalhaAbertura { Propagar, Registrar, Ignorar }
