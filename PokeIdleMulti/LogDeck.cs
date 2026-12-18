using System.Text.RegularExpressions;

namespace PokeIdleMulti;

/// <summary>O nível de uma linha do deck.log.</summary>
internal enum NivelLog { Info, Aviso, Erro }

/// <summary>
/// O deck.log sem tela: o nível de cada linha, a máscara de dado sensível e a rotação por tamanho (deck.log, deck.1.log e deck.2.log,
/// cada um com no máximo <see cref="TetoBytes"/>). O <see cref="Diag"/> só chama estas funções.
/// </summary>
internal static class LogDeck
{
    /// <summary>Tamanho máximo de cada arquivo do log (5 MB, a confirmar com a dona do projeto) e quantos arquivos ficam (3).</summary>
    public const long TetoBytes = 5L * 1024 * 1024;
    public const int Arquivos = 3;

    private static readonly Regex ErroRx = new(@"(?<!\bsem\s)(?<!\bnenhum\s)(?<!\bnenhuma\s)(?<!\b0\s)\b(?:falhou|falha|erro|exce[cç][aã]o|exception|travou|n[aã]o abriu|n[aã]o deu|crash)\b", RegexOptions.Compiled | RegexOptions.IgnoreCase);
    private static readonly Regex AvisoRx = new(@"\b(?:aviso|recusad[ao]|ignorad[ao]|sem rede|sem conex[aã]o|n[aã]o consegui|demorou|lento|desligad[ao] por)\b", RegexOptions.Compiled | RegexOptions.IgnoreCase);

    /// <summary>O nível pelo texto da linha (as chamadas antigas de <c>Diag.Write</c> não dizem o nível).</summary>
    public static NivelLog Classificar(string texto) =>
        ErroRx.IsMatch(texto) ? NivelLog.Erro : AvisoRx.IsMatch(texto) ? NivelLog.Aviso : NivelLog.Info;

    private static string Rotulo(NivelLog n) => n switch { NivelLog.Erro => "ERRO", NivelLog.Aviso => "AVISO", _ => "INFO" };

    /// <summary>A linha pronta para o arquivo: data, nível e o texto já mascarado e em uma linha só.</summary>
    public static string Formatar(DateTime agora, string texto, NivelLog? nivel = null, DiagLimpo.Secrets? segredos = null)
    {
        var n = nivel ?? Classificar(texto);
        string limpo = DiagLimpo.CleanLine(texto.Replace('\r', ' ').Replace('\n', ' '), segredos, modoLog: true,
            tetoLog: n == NivelLog.Erro ? DiagLimpo.MaxLogCharsErro : DiagLimpo.MaxLogChars);
        return $"{agora:dd/MM/yy HH:mm:ss}  {Rotulo(n),-5} {limpo}";
    }

    /// <summary>Acrescenta a linha em &lt;pasta&gt;\deck.log; se o arquivo já passou do teto, gira antes (deck.log vira deck.1.log, este deck.2.log, o mais velho some).</summary>
    public static void Anexar(string pasta, string linha, long teto = TetoBytes)
    {
        Directory.CreateDirectory(pasta);
        string atual = Path.Combine(pasta, "deck.log");
        if (File.Exists(atual) && new FileInfo(atual).Length >= teto)
            Girar(pasta);
        File.AppendAllText(atual, linha + Environment.NewLine);
    }

    internal static void Girar(string pasta)
    {
        string Nome(int i) => Path.Combine(pasta, i == 0 ? "deck.log" : $"deck.{i}.log");
        int ultimo = Arquivos - 1;
        // Cada arquivo tem o seu try: um arquivo travado (antivírus, leitor aberto) não pode impedir o resto da rotação nem o log.
        TentaSemFalhar(() => { if (File.Exists(Nome(ultimo))) File.Delete(Nome(ultimo)); });
        for (int i = ultimo - 1; i >= 0; i--)
        {
            int de = i;
            if (!File.Exists(Nome(de)))
                continue;
            try
            {
                File.Move(Nome(de), Nome(de + 1), true);
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException)
            {
                // Não deu para renomear (arquivo aberto sem permissão de mover): copia e esvazia no lugar, para o log não passar do teto.
                TentaSemFalhar(() =>
                {
                    File.Copy(Nome(de), Nome(de + 1), true);
                    using var fs = new FileStream(Nome(de), FileMode.Truncate, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete);
                });
            }
        }
    }

    private static void TentaSemFalhar(Action acao)
    {
        try { acao(); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }
}
