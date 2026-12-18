namespace PokeIdleMulti;

/// <summary>
/// D7 (dona do projeto 15/12): a largura do painel da direita (simulador) é arrastável pela borda esquerda. Aqui ficam só as contas, sem interface,
/// para poder provar por teste: limites mínimo e máximo, o teto que deixa sempre espaço para as contas e o valor lembrado.
/// Todos os números estão em pixels a 96 dpi (a janela converte pela escala da tela).
/// </summary>
internal static class PainelLargura
{
    /// <summary>Largura de antes e a que vale enquanto a pessoa nunca arrastou.</summary>
    public const int Padrao = 400;
    public const int Minima = 320;
    public const int Maxima = 720;
    /// <summary>Largura mínima da área das contas: o painel nunca come mais que isso do deck.</summary>
    public const int MinimaDasContas = 480;
    /// <summary>Largura visível da alça de arraste (a área que pega o mouse): no mínimo 8 px.</summary>
    public const int Alca = 10;
    /// <summary>Passo do teclado (setas na alça).</summary>
    public const int PassoTeclado = 16;

    /// <summary>Deixa a largura dentro dos limites; <paramref name="larguraDoDeck"/> (a 96 dpi, 0 = desconhecida) reduz o teto para as contas não sumirem.</summary>
    public static int Limitar(int largura, int larguraDoDeck = 0)
    {
        int teto = Maxima;
        if (larguraDoDeck > 0)
            teto = Math.Min(teto, larguraDoDeck - MinimaDasContas);
        teto = Math.Max(teto, Minima); // deck estreito: o painel nunca fica abaixo do mínimo
        return Math.Clamp(largura, Minima, teto);
    }

    /// <summary>O valor guardado no deck.json: 0 (nunca arrastou) = padrão; fora da faixa é LIMITADO ao mínimo ou ao máximo, não vira o padrão. Nunca lança.</summary>
    public static int Lida(int guardada, int larguraDoDeck = 0) =>
        guardada <= 0 ? Padrao : Limitar(guardada, larguraDoDeck);

    /// <summary>Como <see cref="Lida"/>, mas com a largura do deck em pixels REAIS (ClientSize.Width) e o dpi da tela: converte para 96 dpi antes de limitar.</summary>
    public static int LidaDoDeck(int guardada, int larguraDoDeckPx, int dpi) => Lida(guardada, ParaLogica(larguraDoDeckPx, dpi));

    /// <summary>A largura (a 96 dpi) que o painel deve ter depois que o deck mudou de tamanho: relimita pelo novo teto (o deck encolheu) sem perder o valor lembrado quando ele volta a caber.</summary>
    public static int AoMudarODeck(int larguraLogica, int larguraDoDeckPx, int dpi) => Limitar(larguraLogica, ParaLogica(larguraDoDeckPx, dpi));

    /// <summary>A nova largura depois de arrastar: a borda esquerda anda para a esquerda (dx negativo) e o painel cresce.</summary>
    public static int Arrastada(int larguraNoInicio, int dx, int larguraDoDeck = 0) =>
        Limitar(larguraNoInicio - dx, larguraDoDeck);

    /// <summary>Pixels reais para pixels a 96 dpi e de volta.</summary>
    public static int ParaLogica(int px, int dpi) => (int)Math.Round(px * 96.0 / Math.Max(dpi, 96));
    public static int ParaPx(int logica, int dpi) => (int)Math.Round(logica * Math.Max(dpi, 96) / 96.0);
}

/// <summary>
/// O estado do arraste da alça, sem interface (para provar por teste): termina UMA vez só, seja por soltar o botão ou por a captura do mouse cair no meio
/// (Alt+Tab, tecla Windows). Quem encerra de verdade (<see cref="Terminar"/> devolve true) avisa a largura nova; o segundo aviso não vale.
/// </summary>
internal sealed class ArrastePainel
{
    private int _xInicio;
    private int _larguraInicio;

    public bool Ativo { get; private set; }

    public void Iniciar(int x, int larguraAtual)
    {
        Ativo = true;
        _xInicio = x;
        _larguraInicio = larguraAtual;
    }

    /// <summary>A largura (px) para a posição atual do mouse; null quando não está arrastando (um mouse que só passa pela alça não muda nada).</summary>
    public int? Mover(int x) => Ativo ? _larguraInicio - (x - _xInicio) : null;

    /// <summary>Encerra o arraste; true só na primeira vez (aí a largura é lembrada).</summary>
    public bool Terminar()
    {
        bool estava = Ativo;
        Ativo = false;
        return estava;
    }
}
