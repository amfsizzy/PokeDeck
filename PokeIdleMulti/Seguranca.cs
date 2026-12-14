using System.Text.RegularExpressions;

namespace PokeIdleMulti;

/// <summary>
/// Regras de segurança sem dependência de tela, para o app e para o teste (PokeIdleMulti.Testes) usarem o mesmo código:
/// máscara do que vai no zip de diagnóstico, lista de sites que podem abrir janela dentro do perfil de uma conta
/// e a conferência de que uma página é mesmo do jogo.
/// </summary>
internal static class Seguranca
{
    // Endereço de proxy: segmentos separados por ';' ("http=u:p@h:1;https=u:p@h:1"), cada um com "protocolo=" e esquema opcionais.
    private static readonly Regex Segmento = new(@"^(?<chave>[A-Za-z]+=)?(?<esquema>[A-Za-z][A-Za-z0-9+.-]*://)?(?<resto>.*)$", RegexOptions.Compiled | RegexOptions.Singleline);

    /// <summary>Troca usuário e senha do endereço do proxy por ***, mantendo servidor e porta. Mascara tudo até o último '@' de cada
    /// segmento (a senha pode ter '/', '=' e '@') e some com a query e o fragmento de um endereço de script PAC (podem ter chave).</summary>
    public static string MascararProxy(string? proxy)
    {
        if (string.IsNullOrEmpty(proxy))
            return "";
        return string.Join(";", proxy.Split(';').Select(MascararSegmento));
    }

    private static string MascararSegmento(string seg)
    {
        var m = Segmento.Match(seg);
        string chave = m.Groups["chave"].Value, esquema = m.Groups["esquema"].Value, resto = m.Groups["resto"].Value;
        string cauda = "";
        if (esquema.Length > 0)
        {
            // A query começa no primeiro '?' ou '#'. Exceção que erra para o lado seguro: antes dele não há '/' (é só "usuário:senha" ou host)
            // e há '@' depois, então o '?' pode ser da própria senha: mascara tudo até o último '@' e não separa a query.
            int q = resto.IndexOfAny(new[] { '?', '#' });
            if (q >= 0 && !(resto.IndexOf('/') is var barra && (barra < 0 || barra > q) && resto.IndexOf('@', q) >= 0))
            {
                cauda = resto[q] + "***";
                resto = resto[..q];
            }
        }
        int at = resto.LastIndexOf('@');
        if (at >= 0)
            resto = "***@" + resto[(at + 1)..];
        return chave + esquema + resto + cauda;
    }

    /// <summary>Marca que o script de página troca (só no autoteste) pela guarda do site de mentira deck.test: em produção ela some.</summary>
    public const string MarcaTeste = "/*TESTE*/";

    /// <summary>O script de página pronto: com a guarda deck.test só no autoteste (ModoTeste), sem ela no uso normal.</summary>
    public static string AplicaTeste(string script) =>
        script.Replace(MarcaTeste, ModoTeste ? " || location.hostname === 'deck.test'" : "");

    /// <summary>Resumo do arquivo hosts sem copiar linha nenhuma: só quantas estão ativas e quantas citam o jogo ou o Cloudflare.</summary>
    public static string ResumoHosts(IEnumerable<string> linhasAtivas)
    {
        int total = 0, jogo = 0;
        foreach (var linha in linhasAtivas)
        {
            total++;
            if (linha.Contains("pokeidle", StringComparison.OrdinalIgnoreCase) || linha.Contains("cloudflare", StringComparison.OrdinalIgnoreCase))
                jogo++;
        }
        return $"{total} linhas ativas" + (jogo > 0 ? $"; {jogo} citam o jogo ou o Cloudflare (conteúdo não incluído)" : "");
    }

    /// <summary>O nome que vai no diagnóstico no lugar do apelido que a pessoa deu à conta.</summary>
    public static string NomeNoDiagnostico(int indice) => "conta " + (indice + 1);

    /// <summary>
    /// Troca cada apelido de conta que aparecer no texto por "conta N" (N = posição na lista, a partir de 1).
    /// Roda ao montar o zip, então cobre também logs gravados antes. Só casa o nome inteiro (sem letra ou número colado).
    /// </summary>
    public static string MascararNomes(string texto, IReadOnlyList<string> nomes)
    {
        var ordem = Enumerable.Range(0, nomes.Count).Where(i => !string.IsNullOrWhiteSpace(nomes[i]))
            .OrderByDescending(i => nomes[i].Length).ToList();
        foreach (int i in ordem)
        {
            string rotulo = NomeNoDiagnostico(i);
            if (string.Equals(nomes[i].Trim(), rotulo, StringComparison.OrdinalIgnoreCase))
                continue;
            texto = Regex.Replace(texto, @"(?<![\p{L}\p{N}])" + Regex.Escape(nomes[i].Trim()) + @"(?![\p{L}\p{N}])", rotulo,
                RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        }
        return texto;
    }

    // Sites que o login por popup realmente usa. O resto abre no navegador padrão.
    private static readonly string[] SitesDePopup =
    {
        "pokeidle.io", "discord.com", "discordapp.com", "accounts.google.com", "accounts.youtube.com", "twitch.tv", "kick.com",
    };

    /// <summary>Ligado só no autoteste: os sites de mentira (deck.test, kick.test, twitch.test) passam nas duas conferências.</summary>
    public static bool ModoTeste { get; set; }

    private static readonly string[] SitesDeTeste = { "deck.test", "kick.test", "twitch.test" };

    private static bool DoSite(string host, string site) =>
        host.Equals(site, StringComparison.OrdinalIgnoreCase) || host.EndsWith("." + site, StringComparison.OrdinalIgnoreCase);

    /// <summary>Pode abrir como janela dentro do perfil da conta (https, e só nos sites do login e do próprio jogo).</summary>
    public static bool PopupPermitido(string? uri)
    {
        if (!Uri.TryCreate(uri, UriKind.Absolute, out var u) || u.Scheme != Uri.UriSchemeHttps)
            return false;
        // O host vem do .NET já normalizado: "pokeidle.io.evil.com" e "evilpokeidle.io" não passam pelo ".site".
        return SitesDePopup.Any(site => DoSite(u.Host, site)) || (ModoTeste && SitesDeTeste.Any(site => DoSite(u.Host, site)));
    }

    /// <summary>Pedido de nova janela (window.open): "about:blank" é a janela vazia que o login preenche depois (cada navegação dela é conferida
    /// de novo em <see cref="NavegacaoDePopupPermitida"/>); o resto segue a lista de <see cref="PopupPermitido"/>.</summary>
    public static bool NovaJanelaPermitida(string? uri) => string.Equals(uri, "about:blank", StringComparison.OrdinalIgnoreCase) || PopupPermitido(uri);

    /// <summary>Cada navegação de dentro do popup (inclusive redirecionamentos): a janela vazia ou um site da lista. O resto é cancelado.</summary>
    public static bool NavegacaoDePopupPermitida(string? uri) => NovaJanelaPermitida(uri);

    /// <summary>A mensagem veio de uma página do jogo (pokeidle.io ou subdomínio, em https)? Usado para ignorar o resto.</summary>
    public static bool PaginaDoJogo(string? source)
    {
        if (!Uri.TryCreate(source, UriKind.Absolute, out var u) || u.Scheme != Uri.UriSchemeHttps)
            return false;
        return DoSite(u.Host, "pokeidle.io") || (ModoTeste && DoSite(u.Host, "deck.test"));
    }
}
