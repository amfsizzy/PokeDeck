namespace PokeIdleMulti;

/// <summary>O que mudou desde a última leitura do aviso "conta aberta em outro lugar".</summary>
internal enum MudancaTomada { Nenhuma, Nova, Saiu }

/// <summary>
/// O estado "aberta em outro lugar" de UMA conta (plano 1.0, marco 0.4 item 5). Quem lê o aviso da página (só leitura, sem clicar)
/// chama <see cref="Ver"/>; a máquina conta uma ocorrência por vez que o aviso APARECE, e decide se a pergunta (janela única por
/// conta) deve abrir. Nunca recarrega nada sozinha: "Retomar aqui" é a pessoa decidindo, e depois dele há uma carência para uma
/// falha imediata não virar laço nem contar duas vezes.
/// </summary>
internal sealed class SessaoTomada
{
    public static readonly TimeSpan Carencia = TimeSpan.FromMinutes(2);

    private DateTime? _carenciaAte;

    /// <summary>O aviso está na tela agora.</summary>
    public bool Ativa { get; private set; }

    /// <summary>A pessoa escolheu "Deixar fechada" nesta ocorrência: não pergunta de novo até o aviso sair e voltar.</summary>
    public bool Dispensada { get; private set; }

    /// <summary>A janela desta conta está aberta agora (uma só por conta).</summary>
    public bool PerguntaAberta { get; set; }

    /// <summary>Quantas vezes o aviso apareceu desde que o deck abriu (a contagem da noite vem do diário).</summary>
    public int Vezes { get; private set; }

    public bool DevePerguntar => Ativa && !Dispensada && !PerguntaAberta;

    public MudancaTomada Ver(bool visivel, DateTime agora)
    {
        if (visivel && !Ativa)
        {
            if (_carenciaAte is DateTime ate && agora < ate)
                return MudancaTomada.Nenhuma;
            Ativa = true;
            Dispensada = false;
            Vezes++;
            return MudancaTomada.Nova;
        }
        if (!visivel && Ativa)
        {
            Ativa = false;
            Dispensada = false;
            return MudancaTomada.Saiu;
        }
        return MudancaTomada.Nenhuma;
    }

    /// <summary>"Deixar fechada": a conta fica como está, o estado continua visível, sem nova pergunta nesta ocorrência.</summary>
    public void Dispensar() => Dispensada = true;

    /// <summary>A conta foi desligada: nada de aviso, pergunta, dispensa ou carência; o aviso que voltar depois conta como ocorrência nova.</summary>
    public void Reset()
    {
        Ativa = false;
        Dispensada = false;
        PerguntaAberta = false;
        _carenciaAte = null;
    }

    /// <summary>"Retomar aqui": a pessoa pediu para tomar a sessão de volta (a página recarrega uma vez, por ordem dela).</summary>
    public void Retomou(DateTime agora)
    {
        Ativa = false;
        Dispensada = false;
        _carenciaAte = agora + Carencia;
    }
}
