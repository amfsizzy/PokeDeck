using System.Text.RegularExpressions;

namespace PokeIdleMulti;

/// <summary>
/// Limpeza do TEXTO LIVRE do "Reportar bug / sugestão" (o diagnóstico tem a sua, em <see cref="DiagLimpo"/>).
/// O texto vira uma issue PÚBLICA no GitHub. Dado CERTO (e-mail, CPF com dígito verificador válido, token, chave longa, caminho, telefone formatado,
/// nick que o deck conhece e @menção) é limpo sozinho, com a contagem para a prévia avisar.
/// Trecho SUSPEITO (a palavra depois de "senha é", "nick:", "apelido", "usuário é"..., ou 11 dígitos que não parecem telefone nem são CPF válido) NÃO é trocado nem bloqueia:
/// vira um <see cref="Suspeito"/> e a janela DESTACA o trecho e pergunta "Isso é uma senha ou um nick?" (ou "Isso é um documento ou um telefone?" para número). Sim: vira [removido] em TODAS as
/// ocorrências do valor. Não: segue como está. Telefone com cara de telefone (DDD + 9 + 8 dígitos) é dado certo: limpo sozinho.
/// ORDEM (rodada 3 da revisão): (1) sobre o texto INTEIRO, as limpezas certas com padrão completo (e-mail com ponto, CPF/CNPJ, telefone, token, chave longa, caminho, nick conhecido): viram [e-mail], [documento]...
/// e ninguém pergunta nada sobre elas; (2) sobre o texto já limpo, o valor depois de senha/nick/usuário é detectado pela PALAVRA INTEIRA (espaço ou quebra de linha, sem aspas e pontuação das pontas): uma marca do
/// passo 1 nunca vira suspeita; (3) só então as regras fracas (e-mail sem ponto, @menção) rodam, com os trechos suspeitos escondidos. "Sim" tira o token inteiro; "Não" deixa como está (já passou pelo passo 1).
/// O Worker (servidor/worker.js) faz a mesma sequência como segunda barreira; mudou aqui, muda lá.
/// </summary>
internal static class RelatoLimpeza
{
    /// <summary>Um trecho que o deck não tem certeza se é dado pessoal: a pessoa responde. Vale para todas as ocorrências do mesmo valor.</summary>
    internal sealed record Suspeito(string Valor, string Motivo, string Pergunta, IReadOnlyList<(int Inicio, int Tamanho)> Ocorrencias);

    internal const string PerguntaSenhaNick = "Isso é uma senha ou um nick?";
    internal const string PerguntaNumero = "Isso é um documento ou um telefone?";

    /// <summary>Um pedaço da prévia: texto normal (<see cref="Suspeito"/> = -1) ou o trecho suspeito de índice N (já com [removido] se a pessoa disse que é).</summary>
    internal readonly record struct Pedaco(string Texto, int Suspeito);

    internal sealed record Resultado(string Texto, IReadOnlyDictionary<string, int> Trocas)
    {
        /// <summary>Trechos suspeitos, um por valor distinto, na ordem em que aparecem no texto.</summary>
        public IReadOnlyList<Suspeito> Suspeitos { get; init; } = Array.Empty<Suspeito>();

        public int Total => Trocas.Values.Sum();

        /// <summary>A limpeza não conseguiu terminar (texto hostil): nada pode ser enviado.</summary>
        public bool Recusado => Trocas.ContainsKey("texto");

        /// <summary>Pode enviar sem nenhuma pergunta: limpeza terminou e não há trecho suspeito.</summary>
        public bool PodeEnviar => !Recusado && Suspeitos.Count == 0;

        /// <summary>Pode enviar: limpeza terminou e cada trecho suspeito já foi respondido (true = é senha/nick, false = não é).</summary>
        public bool PodeEnviarCom(IReadOnlyList<bool?> respostas) =>
            !Recusado && respostas.Count == Suspeitos.Count && respostas.All(r => r.HasValue);

        /// <summary>A prévia em pedaços: o que está pendente ou foi mantido aparece como está; o que a pessoa disse "é" vira [removido].</summary>
        public IReadOnlyList<Pedaco> Pedacos(IReadOnlyList<bool?> respostas)
        {
            var lista = new List<(int Inicio, int Tamanho, int Idx)>();
            for (int i = 0; i < Suspeitos.Count; i++)
                foreach (var (ini, tam) in Suspeitos[i].Ocorrencias)
                    lista.Add((ini, tam, i));
            lista.Sort((x, y) => x.Inicio.CompareTo(y.Inicio));
            var saida = new List<Pedaco>();
            int pos = 0;
            foreach (var (ini, tam, idx) in lista)
            {
                if (ini > pos)
                    saida.Add(new Pedaco(Texto[pos..ini], -1));
                bool removido = idx < respostas.Count && respostas[idx] == true;
                saida.Add(new Pedaco(removido ? "[removido]" : Texto.Substring(ini, tam), idx));
                pos = ini + tam;
            }
            if (pos < Texto.Length)
                saida.Add(new Pedaco(Texto[pos..], -1));
            return saida;
        }

        /// <summary>O texto que vai ser enviado: os trechos respondidos "é" viram [removido]; os "não é" ficam como estão.</summary>
        public string TextoFinal(IReadOnlyList<bool?> respostas) => string.Concat(Pedacos(respostas).Select(p => p.Texto));

        /// <summary>"3 perguntas" etc.: o que falta para liberar o envio, em português simples ("" quando não há pergunta).</summary>
        public string Pendencia(IReadOnlyList<bool?> respostas)
        {
            int faltam = Suspeitos.Count - respostas.Count(r => r.HasValue);
            if (Suspeitos.Count == 0 || faltam <= 0)
                return "";
            return faltam == 1 ? "Responda a pergunta acima para liberar o envio. Nada foi enviado." : $"Responda as {faltam} perguntas acima para liberar o envio. Nada foi enviado.";
        }

        /// <summary>O texto da confirmação antes de enviar: o que foi trocado sozinho e quantos trechos a pessoa mandou remover.</summary>
        public string Confirmacao(IReadOnlyList<bool?> respostas)
        {
            int removidos = respostas.Count(r => r == true);
            var partes = new List<string>();
            if (Total > 0)
                partes.Add("troquei " + Resumo());
            if (removidos > 0)
                partes.Add("removi " + removidos + (removidos == 1 ? " trecho que você marcou" : " trechos que você marcou"));
            if (partes.Count == 0)
                return "O relato vira uma issue PÚBLICA no GitHub, exatamente como na prévia. Enviar?";
            string frase = string.Join(" e ", partes);
            return char.ToUpper(frase[0]) + frase[1..] + " no seu texto, como na prévia. O relato vira uma issue PÚBLICA no GitHub. Enviar assim?";
        }

        /// <summary>"1 e-mail, 2 caminhos": para o aviso da prévia.</summary>
        public string Resumo() => string.Join(", ", Trocas.Select(t => $"{t.Value} {Rotulo(t.Key, t.Value)}"));

        private static string Rotulo(string tipo, int n) => tipo switch
        {
            "e-mail" => n == 1 ? "e-mail" : "e-mails",
            "caminho" => n == 1 ? "caminho de arquivo" : "caminhos de arquivo",
            "nick" => n == 1 ? "possível nick" : "possíveis nicks",
            "chave" => n == 1 ? "senha, chave ou código" : "senhas, chaves ou códigos",
            // (o rótulo cobre "senha: x", tokens e sequências longas)
            "documento" => n == 1 ? "documento (CPF, CNPJ)" : "documentos (CPF, CNPJ)",
            "telefone" => n == 1 ? "telefone" : "telefones",
            "nome" => n == 1 ? "nome de usuário, de PC ou de conta" : "nomes de usuário, de PC ou de conta",
            _ => tipo,
        };
    }


    private static readonly TimeSpan Limite = TimeSpan.FromMilliseconds(500);
    private const RegexOptions Opt = RegexOptions.CultureInvariant;

    private static Regex R(string padrao, RegexOptions extra = RegexOptions.None) => new(padrao, Opt | extra | RegexOptions.Compiled, Limite);

    // Palavras comuns que aparecem depois de "nick", "senha" etc. numa frase normal ("o nick do jogo não aparece", "esqueci a senha e não consigo entrar").
    // Valor de verdade tem dígito, símbolo ou palavra que não é daqui. Mesma lista do Worker (servidor/worker.js, COMUNS); mudou aqui, muda lá.
    private static readonly HashSet<string> Comuns = new(StringComparer.Ordinal)
    {
        "a", "o", "as", "os", "um", "uma", "uns", "umas", "e", "é", "eh", "ou", "do", "da", "dos", "das", "de", "no", "na", "nos", "nas", "em", "ao", "aos", "à",
        "pelo", "pela", "com", "sem", "para", "pra", "por", "que", "se", "me", "te", "lhe", "meu", "minha", "seu", "sua", "dele", "dela", "nosso",
        "não", "nao", "nem", "já", "ja", "ainda", "agora", "sempre", "nunca", "só", "so", "mais", "menos", "muito", "pouco", "também", "tambem", "talvez", "bem", "mal",
        "aqui", "ali", "lá", "la", "onde", "como", "quando", "porque", "porém", "mas", "então", "entao", "depois", "antes", "ontem", "hoje", "amanhã", "fora", "dentro",
        "está", "esta", "estava", "estão", "foi", "era", "são", "sao", "ser", "estar", "ter", "tem", "tinha", "fica", "ficou", "vai", "vou", "pode", "podia", "deve", "precisa", "quer", "tá", "ta",
        "isso", "isto", "esse", "essa", "esses", "essas", "este", "estes", "estas", "aquele", "aquela", "tudo", "nada", "algo", "outro", "outra", "outros", "mesmo", "mesma", "cada", "todo", "toda", "todos", "todas",
        "lento", "lenta", "rápido", "rapido", "rápida", "rapida", "premium", "gratuita", "gratuito", "grátis", "gratis", "forte", "fraca", "fraco", "ótimo", "otimo", "chato", "chata", "tarde", "admin",
        "sim", "ok", "certo", "certa", "errado", "errada", "correto", "correta", "igual", "diferente", "normal", "estranho", "estranha", "vazio", "vazia", "duplicado", "duplicada", "repetido", "repetida",
        "novo", "nova", "velho", "velha", "antigo", "antiga", "atual", "grande", "pequeno", "pequena", "longo", "longa", "curto", "curta", "bonito", "feio", "bugado", "bugada", "travado", "travada", "quebrado", "quebrada",
        "aparece", "aparecem", "some", "somem", "mostra", "mostram", "muda", "mudam", "volta", "voltam", "trava", "travam", "fecha", "abre", "carrega", "carregam", "funciona", "cai", "reseta", "perde", "sai", "vem", "fica", "sumindo", "jogo", "deck", "app", "conta", "senha", "nick", "login", "tela", "painel", "botão", "botao", "lista", "nome", "lado", "tempo", "hora", "vez", "dia", "dias",
        "the", "is", "was", "not", "and", "or", "in", "on", "at", "for", "of", "to", "it", "this", "that", "with", "from", "my", "your", "wrong", "missing", "empty", "same", "different", "new", "old", "shows", "show", "changed", "reset",
    };

    // Final de verbo: "travou", "sumiu", "mudando", "aparecer"... Só vale para frase corrida ("nick sumiu"), não para "nick: x" com rótulo explícito.
    private static readonly string[] SufixosVerbo = { "ou", "ei", "eu", "iu", "ando", "endo", "indo", "aram", "eram", "iram", "ava", "avam", "am", "mos", "ar", "er", "ir", "ado", "ada", "ido", "ida", "ados", "adas" };
    // Depois de "senha é" / "nick é" (verbo ser explícito) só particípio ("a senha é pedida") conta como frase: "hunter" e "gamer" terminam em "er" mas são valores.
    private static readonly string[] SufixosParticipio = { "ado", "ada", "ido", "ida", "ados", "adas" };

    private static readonly Regex MarcaRe = new(@"\[(?:e-mail|chave|caminho|documento|telefone|nome|nick|removido)\]", RegexOptions.CultureInvariant | RegexOptions.Compiled, Limite);

    /// <summary>O trecho só tem marcas do passo 1 (e pontuação): já está limpo, nunca é suspeito.</summary>
    internal static bool SoMarcas(string v) => MarcaRe.IsMatch(v) && !MarcaRe.Replace(v, "").Any(char.IsLetterOrDigit);

    /// <summary>A palavra inteira (espaço ou quebra de linha) sem aspas e pontuação das pontas: quantos caracteres saíram do começo e o miolo. Colchetes ficam (são as marcas).</summary>
    internal static (int Inicio, string Miolo) Aparar(string palavra)
    {
        int a = 0;
        while (a < palavra.Length && "\"'“‘(<{".IndexOf(palavra[a]) >= 0)
            a++;
        return (a, palavra[a..].TrimEnd('.', ',', ';', ':', '!', '?', ')', '"', '\'', '”', '’', '>', '}'));
    }

    /// <summary>
    /// O texto que veio depois de "nick", "senha"... tem cara de valor (e não de palavra comum de uma frase)? Dígito ou símbolo: sim.
    /// Só letras: sim, a menos que seja palavra comum (lista acima) ou, em frase corrida (<paramref name="livre"/>), verbo em minúsculas.
    /// </summary>
    internal static bool ParecerValor(string bruto, bool livre, bool depoisDeE = false)
    {
        string v = Aparar(bruto).Miolo;
        if (v.Length == 0 || SoMarcas(v) || v.Contains(Ini))
            return false; // vazio, uma marca que já foi trocada ou um trecho que outra regra já marcou como suspeito
        if (v.Any(c => !char.IsLetter(c)))
            return true; // dígito, "_", "-", "." no meio...: valor
        string baixo = v.ToLowerInvariant();
        if (Comuns.Contains(baixo))
            return false;
        if (livre && v == baixo && (depoisDeE ? SufixosParticipio : SufixosVerbo).Any(s => v.Length >= s.Length + 2 && v.EndsWith(s, StringComparison.Ordinal)))
            return false;
        return true;
    }

    // Um trecho suspeito vira uma marca interna ( N ) enquanto as regras rodam; no fim a marca volta a ser o texto original e a posição é guardada.
    private const char Ini = (char)1, Fim = (char)2;
    private static readonly Regex Marca = new(@"\u0001(\d+)\u0002",RegexOptions.CultureInvariant | RegexOptions.Compiled, Limite);

    private delegate string? Sub(Match m, List<(string Valor, string Motivo, string Pergunta)> suspeitos);

    private static Sub Fixa(string marca) => (_, _) => marca;

    /// <summary>Troca só o miolo do grupo "val" (a palavra inteira sem aspas e pontuação das pontas) pela marca; o rótulo e as pontas ficam. Só se tiver cara de valor (quando <paramref name="valida"/>) e o tamanho mínimo.</summary>
    private static Sub Valor(string marca, bool livre, bool valida, int minimo) => (m, _) =>
    {
        var g = m.Groups["val"];
        var (ini, miolo) = Aparar(g.Value);
        if (miolo.Length < minimo || (valida && !ParecerValor(miolo, livre)))
            return null;
        int i = g.Index - m.Index + ini;
        string novo = m.Value[..i] + marca + m.Value[(i + miolo.Length)..];
        return novo == m.Value ? null : novo;
    };

    /// <summary>Esconde o miolo da palavra (o token inteiro) atrás de uma marca interna e guarda o valor para a pergunta.</summary>
    private static string Suspeitar(Match m, Group g, int ini, string miolo, string motivo, string pergunta, List<(string Valor, string Motivo, string Pergunta)> suspeitos)
    {
        suspeitos.Add((miolo, motivo, pergunta));
        int i = g.Index - m.Index + ini;
        return m.Value[..i] + Ini + (suspeitos.Count - 1) + Fim + m.Value[(i + miolo.Length)..];
    }

    /// <summary>A palavra inteira do grupo "val" é SUSPEITA (a pessoa responde); só se tiver cara de valor, não for dado certo e tiver o tamanho mínimo.</summary>
    private static Sub Suspeita(string motivo, bool livre, int minimo) => (m, sus) =>
    {
        var g = m.Groups["val"];
        var (ini, miolo) = Aparar(g.Value);
        if (m.Groups["art"].Success && !ValorForte(miolo))
        {
            // "meu nick é An e esqueci a senha": depois do artigo vem palavra fraca, então o artigo é que pode ser o valor (o nick "An")
            var art = m.Groups["art"];
            string a = art.Value.TrimEnd();
            if (a.Length < minimo || !ParecerValor(a, livre, m.Groups["e"].Success) || TemDadoCerto(a))
                return null;
            return Suspeitar(m, art, 0, a, motivo, PerguntaSenhaNick, sus);
        }
        if (miolo.Length < minimo || !ParecerValor(miolo, livre, m.Groups["e"].Success) || TemDadoCerto(miolo))
            return null;
        return Suspeitar(m, g, ini, miolo, motivo, PerguntaSenhaNick, sus);
    };

    /// <summary>O casamento inteiro é SUSPEITO (número de 11 ou 14 dígitos). Com <paramref name="exceto"/>, o que ele aceita fica de fora (segue para as regras seguintes).</summary>
    private static Sub SuspeitaTudo(string motivo, Func<string, bool>? exceto = null) => (m, sus) =>
        exceto is not null && exceto(m.Value) ? null : Suspeitar(m, m.Groups[0], 0, m.Value, motivo, PerguntaNumero, sus);

    /// <summary>11 dígitos com cara de telefone brasileiro (DDD, 9, mais oito dígitos): dado certo, limpo sozinho como [telefone].</summary>
    internal static bool CaraDeTelefone(string d) => d.Length == 11 && d[0] is >= '1' and <= '9' && d[1] is >= '1' and <= '9' && d[2] == '9' && d.All(char.IsAsciiDigit);

    /// <summary>Valor "forte": começa com maiúscula ou tem dígito/símbolo. Depois de um artigo ("é o Ash123") só isso conta como valor.</summary>
    internal static bool ValorForte(string v) => v.Length > 0 && (char.IsUpper(v[0]) || v.Any(c => !char.IsLetter(c)));

    /// <summary>O token INTEIRO (a palavra depois de um rótulo de senha ou nick) já é, sozinho, dado certo que as regras de limpeza trocam por marcas (e-mail, @menção, chave longa, CPF válido...): então não pergunta, só limpa.
    /// Se as regras limpariam só um PEDAÇO dele ("Joao$@2024" -> "Joao$[nick]"), o token continua suspeito inteiro.</summary>
    internal static bool TemDadoCerto(string valor)
    {
        string v = Aparar(valor).Miolo;
        if (v.Length == 0)
            return false;
        if (SoMarcas(v))
            return true;
        try
        {
            var nenhum = new List<(string Valor, string Motivo, string Pergunta)>();
            string s = Aplicar(Fracas, OpacoLimpo(Aplicar(Completas, v, nenhum, null)), nenhum, null);
            return s != v && SoMarcas(s);
        }
        catch (RegexMatchTimeoutException)
        {
            return false; // na dúvida, pergunta
        }
    }

    private static bool OpacoDeVerdade(string v) => (v.Any(char.IsDigit) && v.Any(char.IsLetter)) || v.All(Uri.IsHexDigit);

    /// <summary>CPF (11 dígitos) ou CNPJ (14) com os dois dígitos verificadores certos: é documento de verdade, limpa sozinho.</summary>
    internal static bool DocumentoValido(string digitos)
    {
        if (digitos.Length is not (11 or 14) || digitos.Distinct().Count() == 1)
            return false;
        int[] d = digitos.Select(c => c - '0').ToArray();
        int Dig(int n, int[] pesos)
        {
            int soma = 0;
            for (int i = 0; i < n; i++)
                soma += d[i] * pesos[i];
            int r = soma % 11;
            return r < 2 ? 0 : 11 - r;
        }
        if (digitos.Length == 11)
            return Dig(9, new[] { 10, 9, 8, 7, 6, 5, 4, 3, 2 }) == d[9] && Dig(10, new[] { 11, 10, 9, 8, 7, 6, 5, 4, 3, 2 }) == d[10];
        return Dig(12, new[] { 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2 }) == d[12] && Dig(13, new[] { 6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2 }) == d[13];
    }

    // Passo 2: rótulos que quase sempre trazem uma senha ou um nick. O valor é a PALAVRA INTEIRA (espaço ou quebra de linha), sem aspas e pontuação das pontas; se tem cara de valor e não é dado certo, vira trecho SUSPEITO
    // (a pessoa responde). Rodam sobre o texto que o passo 1 já limpou, e escondem o token atrás da marca interna: nenhuma regra seguinte limpa um pedaço dele ("Joao$@2024" nunca vira "Joao$[nick]").
    // Até 3 palavras entre o rótulo e o "é" ("minha senha nova é X", "meu nick no jogo é X", "minha senha do jogo é X"): só quando depois delas vem mesmo um "é"/"era"/"is"/"was"/"=".
    // A lacuna PARA no primeiro "é"/"e"/"eh"/"era"/"is"/"was"/"mas"/"ou" e nunca atravessa vírgula, ponto e vírgula, ":" ou "=" ("minha senha é Tigre77, é isso" não engole o verbo e o valor).
    private const string Lacuna = @"(?:(?:\s+(?!(?:não|nao|nem|nunca|ainda|já|ja|é|e|eh|era|is|was|mas|ou)(?=\s))[^\s:=,;]+){1,3}?(?=\s+(?:é|era|is|was|=)\s))?";
    // Artigo antes do valor ("meu nick é o Ash123"): só vale se a palavra seguinte tem cara de valor forte (maiúscula ou dígito/símbolo), senão "a senha é o problema" perguntaria à toa.
    private const string Artigo = @"(?<art>(?:o|a|os|as|um|uma|the|an)\s+)?";
    private static readonly (Regex Re, Sub Sub)[] RegrasRotulo =
    {
        (R(@"(?<!\b(?:battle|season)\s+)\b(?:password|passwd|pwd|pass|senha)(?:\s*(?:=>|->|[:=])|\s+[-–—](?=\s))\s*(?<val>\S+)", RegexOptions.IgnoreCase), Suspeita("depois de \"senha\" (ou \"password\") com \":\" ou \"=\": pode ser uma senha", livre: false, minimo: 3)),
        (R(@"\b(?:password|passwd|pwd|senha)" + Lacuna + @"\s+(?<e>é|e|eh|era|is|was)\s+" + Artigo + @"(?<val>\S+)", RegexOptions.IgnoreCase), Suspeita("depois de \"senha é\" (ou \"password is\"): pode ser uma senha", livre: true, minimo: 3)),// "minha senha é X", "minha senha nova é X", "password is X" (sem dois-pontos)
        (R(@"\b(?:meu|minha|my)\s+(?:nick|apelido|nome\s+no\s+jogo|nickname|usu[aá]rio|username|conta|login)" + Lacuna + @"\s+(?<e>é|e|eh|is|=)\s+" + Artigo + @"(?<val>\S+)", RegexOptions.IgnoreCase), Suspeita("depois de \"meu nick é\" (ou apelido, usuário, conta, login): pode ser um nick", livre: true, minimo: 2)),
        (R(@"\b(?:nick|nickname|apelido|jogador|player|usuario|usuário|username|account|(?:nick|nome|apelido)\s+(?:no|do)\s+jogo)\s*[:=]\s*(?<val>\S+)", RegexOptions.IgnoreCase), Suspeita("depois de \"nick:\" (ou apelido, usuário, jogador): pode ser um nick", livre: false, minimo: 2)),
        (R(@"\b(?:nick|nickname|apelido)\s+(?:(?:no|do|da)\s+jogo\s+)?(?:(?<e>é|eh|is)\s+)?" + Artigo + @"(?<val>\S+)", RegexOptions.IgnoreCase), Suspeita("depois de \"nick\" (ou apelido): pode ser um nick", livre: true, minimo: 2)),
        (R(@"\b(?:usu[aá]rio|username|user|login)" + Lacuna + @"\s+(?<e>é|eh|is)\s+" + Artigo + @"(?<val>\S+)", RegexOptions.IgnoreCase), Suspeita("depois de \"usuário é\": pode ser um nome de usuário", livre: true, minimo: 2)),
    };

    // Passo 1: limpezas COMPLETAS (o padrão inteiro do dado, nunca um pedaço dele), sobre o texto todo. Mesma ordem e mesmos padrões do Worker (todos lineares: sem repetição aninhada).
    private static readonly (Regex Re, string Tipo, Sub Sub)[] Completas =
    {
        (R(@"[A-Za-zÀ-ÿ0-9._%+\-]{1,64}@[A-Za-z0-9\-]{1,63}(?:\.[A-Za-z0-9\-]{1,63}){1,8}"), "e-mail", Fixa("[e-mail]")),
        (R(@"\beyJ[A-Za-z0-9_\-]{5,}(?:\.[A-Za-z0-9_\-]*){0,2}"), "chave", Fixa("[chave]")),
        (R(@"\b(?:ghp|gho|ghs|github_pat|sk|pk|xox[a-z]?)[_-][A-Za-z0-9_\-]{10,}"), "chave", Fixa("[chave]")),
        (R(@"\b(?:Bearer|Basic|OAuth)\s+[A-Za-z0-9._~+/=\-]{8,}", RegexOptions.IgnoreCase), "chave", Fixa("[chave]")),
        (R(@"\b[A-Za-z]:\\(?:[^\\\r\n""'<>|]+\\)*[^\\\s""'<>|]*"), "caminho", Fixa("[caminho]")),
        (R(@"\b[A-Za-z]:/[^\s""'<>|]*"), "caminho", Fixa("[caminho]")),
        (R(@"[\\][\\][A-Za-z0-9._$\-]+[\\][^\s""'<>|]*"), "caminho", Fixa("[caminho]")),
        (R(@"(?:/Users|/home)/[^\s""'<>|]+"), "caminho", Fixa("[caminho]")),
        (R(@"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b"), "chave", Fixa("[chave]")), // chave Pix aleatória, ids
        (R(@"(?<![\d.,/-])\d{3}\.\d{3}\.\d{3}-\d{2}(?!\d)"), "documento", Fixa("[documento]")),
        (R(@"(?<![\d.,/-])\d{2}\.\d{3}\.\d{3}/\d{4}-\d{2}(?!\d)"), "documento", Fixa("[documento]")),
        // CPF/CNPJ só com dígitos: com os dígitos verificadores certos é documento de verdade e limpa sozinho. Sem isso (com contexto de documento por perto, ou 11 dígitos soltos)
        // NÃO é trocado aqui: vira trecho suspeito no passo 2 (RegrasNumero). Tudo antes da regra de telefone, que também casaria 11 dígitos.
        (R(@"(?<!\d)\d{11}(?:\d{3})?(?!\d)"), "documento", (m, _) => DocumentoValido(m.Value) ? "[documento]" : null),
        (R(@"(?<!\d)[1-9][1-9]9\d{8}(?!\d)"), "telefone", Fixa("[telefone]")), // 11 dígitos com cara de telefone (DDD, 9, oito dígitos)
        (R(@"(?<![\d.,/-])\d{3}[. ]\d{3}[. ]\d{3}[-. ]\d{2}(?![\d.,/-])"), "documento", (m, _) => DocumentoValido(string.Concat(m.Value.Where(char.IsAsciiDigit))) ? "[documento]" : null), // CPF com espaço ou ponto no lugar do traço ("529 982 247 25"): só com os dígitos verificadores certos
        (R(@"\b(?:rg|identidade)\b[^\n\d]{0,10}(?<val>\d{1,2}\.?\d{3}\.?\d{3}-?[\dXx])(?!\d)", RegexOptions.IgnoreCase), "documento", Valor("[documento]", livre: false, valida: false, minimo: 3)), // RG, só com "rg" ou "identidade" por perto
        (R(@"(?<![\d.,/-])\d{9}-\d{2}(?!\d)"), "documento", (m, _) => DocumentoValido(m.Value.Replace("-", "")) ? "[documento]" : null), // CPF escrito 123456789-09: só com os dígitos verificadores certos
        (R(@"(?<!\d)(?:\+?55\s?)?0?\(?\d{2}\)?[\s.-]?(?:9[\s.-]?)?\d{4}[-.\s]?\d{4}(?!\d)"), "telefone", (m, _) => m.Value.Length == 11 && m.Value.All(char.IsAsciiDigit) ? null : "[telefone]"), // 11 dígitos soltos sem cara de telefone: passo 2
        (R(@"%[A-Za-z_][A-Za-z0-9_]{1,30}%[\\/][^\s""'<>|]*"), "caminho", Fixa("[caminho]")),
        (R(@"(?:\bAppData|\bLocalAppData|\bDesktop|\bDocuments|\bDownloads)[\\/][^\s""'<>|]+", RegexOptions.IgnoreCase), "caminho", Fixa("[caminho]")),
        (R(@"\bAKIA[0-9A-Z]{16}\b"), "chave", Fixa("[chave]")),
        (R(@"\b(?:secret|token|api[_-]?key)(?:\s+d[oae]s?\s+[^\s:=]+)?\s*[:=]\s*(?<val>\S+)", RegexOptions.IgnoreCase), "chave", Valor("[chave]", livre: false, valida: false, minimo: 3)), // token e chave de API ("token:", "token do bot:"): dado certo, limpa sozinho
        (R(@"\b(?:secret|token|api[_-]?key)(?:\s+d[oae]s?\s+[^\s:=]+)?\s+(?:é|eh|is)\s+(?<val>(?=\S*[\d_@#$%&*+=/\\-])\S+)", RegexOptions.IgnoreCase), "chave", Valor("[chave]", livre: false, valida: false, minimo: 3)), // "meu token é abc123def456" (sem dois-pontos; precisa de dígito ou símbolo)
        (R(@"(?<![A-Za-z0-9_\-])[A-Za-z0-9_\-]{20,}\.[A-Za-z0-9_\-]{5,}\.[A-Za-z0-9_\-]{10,}(?![A-Za-z0-9_\-])"), "chave", Fixa("[chave]")), // token em 3 partes separadas por ponto (formato do Discord)
        (R(@"\b[A-Za-z0-9._%+\-]{1,64}\s+(?:at|arroba)\s+[A-Za-z0-9\-]{1,63}\s+(?:dot|ponto)\s+[A-Za-z]{2,10}\b", RegexOptions.IgnoreCase), "e-mail", Fixa("[e-mail]")),
        // Rótulos genéricos ("conta: principal", "login: falhou", "nome: Pikachu", "user: x"): só limpam, não perguntam.
        (R(@"\b(?:conta|nome|login|user)\s*[:=]\s*(?<val>\S+)", RegexOptions.IgnoreCase), "nome", Valor("[nome]", livre: false, valida: false, minimo: 2)),
    };

    // Passo 2 (números): 11 ou 14 dígitos que não são CPF/CNPJ válido nem têm cara de telefone: a pessoa responde.
    private static readonly (Regex Re, string Tipo, Sub Sub)[] RegrasNumero =
    {
        (R(@"(?<=\b(?:pix|cpf|cnpj|rg|doc|documento)\b[^\n\d]{0,20})(?<!\d)\d{11}(?:\d{3})?(?!\d)", RegexOptions.IgnoreCase), "suspeito", SuspeitaTudo("número de 11 ou 14 dígitos perto de \"cpf\", \"cnpj\", \"rg\" ou \"pix\": pode ser documento", CaraDeTelefone)),
        (R(@"(?<!\d)\d{11}(?:\d{3})?(?!\d)(?=[^\n\d]{0,20}\b(?:cpf|cnpj|rg|doc|documento)\b)", RegexOptions.IgnoreCase), "suspeito", SuspeitaTudo("número de 11 ou 14 dígitos perto de \"cpf\", \"cnpj\", \"rg\" ou \"pix\": pode ser documento", CaraDeTelefone)),
        (R(@"(?<!\d)\d{11}(?!\d)"), "suspeito", SuspeitaTudo("11 números seguidos que não parecem telefone: pode ser CPF", CaraDeTelefone)),
    };

    // Passo 3: regras FRACAS (casam um pedaço de uma palavra: "ana@x", "@ricardo"). Rodam por último, com os trechos suspeitos escondidos.
    private static readonly (Regex Re, string Tipo, Sub Sub)[] Fracas =
    {
        (R(@"[A-Za-zÀ-ÿ0-9._%+\-]{1,64}@[A-Za-z0-9\-]{1,63}"), "e-mail", Fixa("[e-mail]")),
        (R(@"(?<![A-Za-zÀ-ÿ0-9._%+\-])@[A-Za-z0-9_]{2,30}"), "nick", Fixa("[nick]")),
    };

    private static readonly Regex OpacoRe = R(@"[A-Za-z0-9_\-+/=]{32,}");

    private static string OpacoLimpo(string t, Action<string>? conta = null) =>
        OpacoRe.Replace(t, m =>
        {
            if (!OpacoDeVerdade(m.Value))
                return m.Value;
            conta?.Invoke("chave");
            return "[chave]";
        });

    private static string Aplicar((Regex Re, string Tipo, Sub Sub)[] regras, string t, List<(string Valor, string Motivo, string Pergunta)> suspeitos, Action<string>? conta)
    {
        foreach (var (re, tipo, sub) in regras)
            t = re.Replace(t, m =>
            {
                var novo = sub(m, suspeitos);
                if (novo is null || novo == m.Value)
                    return m.Value; // não é dado (ou nada mudou): fica como está
                if (tipo != "suspeito")
                    conta?.Invoke(tipo); // trecho suspeito não é trocado nem contado: a pessoa responde
                return novo;
            });
        return t;
    }

    internal static Resultado Limpar(string? texto, DiagLimpo.Secrets? secrets = null)
    {
        var trocas = new Dictionary<string, int>();
        void Conta(string tipo) => trocas[tipo] = trocas.GetValueOrDefault(tipo) + 1;
        string t = (texto ?? "").Replace("\r\n", "\n").Replace('\r', '\n').Replace(Ini.ToString(), "").Replace(Fim.ToString(), "");
        var suspeitos = new List<(string Valor, string Motivo, string Pergunta)>();
        try
        {
            // 1) limpezas certas, sobre o texto INTEIRO: primeiro os nomes que o deck conhece (contas, nicks lidos do jogo, usuário do Windows), só como palavra inteira ("Ana" não casa em "semana");
            // usuário do Windows e nome do PC só limpam (tipo "nome"). Depois e-mail, CPF/CNPJ, telefone, token, chave longa, caminho.
            if (secrets is not null)
                foreach (var nome in secrets.Names.OrderByDescending(n => n.Length))
                {
                    bool soLimpa = secrets.SoLimpar.Contains(nome);
                    t = Regex.Replace(t, @"(?<![\p{L}\p{N}])" + Regex.Escape(nome) + @"(?![\p{L}\p{N}])",
                        _ => { Conta(soLimpa ? "nome" : "nick"); return soLimpa ? "[nome]" : "[nick]"; }, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, Limite);
                }
            t = Aplicar(Completas, t, suspeitos, Conta);
            t = OpacoLimpo(t, Conta); // sequência longa e opaca (letras e números misturados, ou só hexadecimal)
            // 2) o que sobrou: a palavra inteira depois de senha/nick/usuário vira trecho suspeito (uma marca do passo 1 nunca vira suspeita)...
            // cada valor novo some de TODO o texto (palavra inteira, também no embrulho ` « * ~ [ ]) na hora: nenhuma regra seguinte limpa um pedaço dele nem o lê como outro número
            foreach (var (re, sub) in RegrasRotulo)
            {
                int antes = suspeitos.Count;
                t = re.Replace(t, m => sub(m, suspeitos) ?? m.Value);
                if (suspeitos.Count > antes)
                    t = EsconderIguais(t, suspeitos, antes);
            }
            // ...e número de 11 ou 14 dígitos que não parece telefone nem é CPF válido
            t = Aplicar(RegrasNumero, t, suspeitos, Conta);
            // 3) regras fracas, com os suspeitos escondidos atrás da marca interna
            t = Aplicar(Fracas, t, suspeitos, Conta);
        }
        catch (RegexMatchTimeoutException)
        {
            // Texto hostil que travaria a limpeza: não manda nada (melhor recusar do que publicar sem limpar).
            return new Resultado("[o texto era complicado demais para limpar; escreva de novo com menos símbolos]", new Dictionary<string, int> { ["texto"] = 1 });
        }
        return Resolver(t.Trim(), trocas, suspeitos);
    }

    /// <summary>O valor sem o embrulho que a pessoa pôs em volta (` « » * ~ [ ]): "`Tigre#77`" e "[Lince#5]" dão "Tigre#77" e "Lince#5". Null quando não há embrulho.</summary>
    internal static string? SemEmbrulho(string v)
    {
        if (SoMarcas(v))
            return null;
        int a = 0, b = v.Length;
        while (a < b && "`«*~[".IndexOf(v[a]) >= 0)
            a++;
        while (b > a && "`»*~]".IndexOf(v[b - 1]) >= 0)
            b--;
        string r = v[a..b];
        return r.Length < 2 || r == v || SoMarcas(r) ? null : r;
    }

    /// <summary>Esconde, atrás da marca interna, as outras ocorrências (palavra inteira, sem maiúscula/minúscula) dos suspeitos novos e do valor sem embrulho. Elas entram no mesmo trecho (Resolver junta).</summary>
    private static string EsconderIguais(string t, List<(string Valor, string Motivo, string Pergunta)> suspeitos, int de)
    {
        var variantes = new Dictionary<string, (string Motivo, string Pergunta)>(StringComparer.OrdinalIgnoreCase);
        for (int i = de; i < suspeitos.Count; i++)
        {
            var (v, motivo, pergunta) = suspeitos[i];
            variantes.TryAdd(v, (motivo, pergunta));
            if (SemEmbrulho(v) is { } sem)
                variantes.TryAdd(sem, (motivo, pergunta));
        }
        var lista = variantes.Keys.Where(v => v.Length > 0).OrderByDescending(v => v.Length).Select(Regex.Escape).ToList();
        if (lista.Count == 0)
            return t;
        string padrao = @"\u0001\d+\u0002|(?<![\p{L}\p{N}@])(?:" + string.Join("|", lista) + @")(?![\p{L}\p{N}@])";
        string origem = t;
        return Regex.Replace(origem, padrao, m =>
        {
            if (m.Value[0] == Ini || DentroDeColchetes(origem, m.Index, m.Index + m.Length) || !variantes.TryGetValue(m.Value, out var info))
                return m.Value;
            suspeitos.Add((m.Value, info.Motivo, info.Pergunta));
            return Ini + (suspeitos.Count - 1).ToString() + Fim;
        }, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, Limite);
    }

    /// <summary>A ocorrência está dentro de uma marca [..] ("[e-mail]" não é a palavra "mail"): fica de fora.</summary>
    private static bool DentroDeColchetes(string s, int i, int fim)
    {
        int ab = i > 0 ? s.LastIndexOf('[', i - 1) : -1;
        if (ab < 0 || (i > 0 && s.LastIndexOf(']', i - 1) > ab))
            return false;
        int fe = s.IndexOf(']', fim);
        int abDepois = s.IndexOf('[', fim);
        return fe >= 0 && (abDepois < 0 || fe < abDepois);
    }

    /// <summary>Devolve as marcas internas ao texto original e guarda onde cada trecho suspeito ficou (um item por valor distinto).</summary>
    private static Resultado Resolver(string t, Dictionary<string, int> trocas, List<(string Valor, string Motivo, string Pergunta)> suspeitos)
    {
        if (suspeitos.Count == 0)
            return new Resultado(t, trocas);
        var sb = new System.Text.StringBuilder();
        var porValor = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var itens = new List<(string Valor, string Motivo, string Pergunta, List<(int, int)> Oc)>();
        int pos = 0;
        foreach (Match m in Marca.Matches(t))
        {
            sb.Append(t, pos, m.Index - pos);
            pos = m.Index + m.Length;
            int idx = int.Parse(m.Groups[1].Value);
            if (idx < 0 || idx >= suspeitos.Count)
                continue;
            var (valor, motivo, pergunta) = suspeitos[idx];
            if (!porValor.TryGetValue(valor, out int k))
            {
                k = itens.Count;
                porValor[valor] = k;
                itens.Add((valor, motivo, pergunta, new List<(int, int)>()));
            }
            itens[k].Oc.Add((sb.Length, valor.Length));
            sb.Append(valor);
        }
        sb.Append(t, pos, t.Length - pos);
        string final = sb.ToString();
        // o valor sem embrulho ("Tigre#77" de "`Tigre#77`") é o mesmo trecho: junta as ocorrências no primeiro item
        for (int b = itens.Count - 1; b >= 0; b--)
        {
            int a = itens.FindIndex(x => SemEmbrulho(x.Valor) is { } sem && string.Equals(sem, itens[b].Valor, StringComparison.OrdinalIgnoreCase));
            if (a < 0 || a == b)
                continue;
            itens[a].Oc.AddRange(itens[b].Oc);
            itens.RemoveAt(b);
        }
        itens.Sort((x, y) => x.Oc.Min(o => o.Item1).CompareTo(y.Oc.Min(o => o.Item1)));
        // "Sim" tira o valor do texto inteiro: as outras ocorrências do mesmo valor (palavra inteira, sem maiúscula/minúscula) entram no mesmo trecho.
        var usados = itens.SelectMany(i => i.Oc).ToList();
        foreach (var item in itens)
        {
            int de = 0;
            while (item.Valor.Length > 0 && de <= final.Length - item.Valor.Length)
            {
                int i = final.IndexOf(item.Valor, de, StringComparison.OrdinalIgnoreCase);
                if (i < 0)
                    break;
                int fim = i + item.Valor.Length;
                bool dentroDeMarca = DentroDeColchetes(final, i, fim);
                bool inteira = !dentroDeMarca && (i == 0 || !char.IsLetterOrDigit(final[i - 1])) && (fim >= final.Length || !char.IsLetterOrDigit(final[fim]));
                if (inteira && !usados.Any(u => i < u.Item1 + u.Item2 && fim > u.Item1))
                {
                    item.Oc.Add((i, item.Valor.Length));
                    usados.Add((i, item.Valor.Length));
                }
                de = i + 1;
            }
            item.Oc.Sort((x, y) => x.Item1.CompareTo(y.Item1));
        }
        return new Resultado(final, trocas) { Suspeitos = itens.Select(i => new Suspeito(i.Valor, i.Motivo, i.Pergunta, i.Oc.Select(o => (o.Item1, o.Item2)).ToList())).ToList() };
    }
}
