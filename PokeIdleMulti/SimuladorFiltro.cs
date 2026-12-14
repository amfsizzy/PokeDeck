using System.Text.Json.Nodes;

namespace PokeIdleMulti;

/// <summary>
/// Antes de entregar à página do simulador o resumo que o Modo assistente guarda, corta tudo que ela não usa: nick, ouro, diamantes, bolsa,
/// caixas, lista dos outros pokémons etc. Fica só o pokémon ativo (com os campos que o cálculo lê), a caçada e o bônus de XP.
/// Lista de permitidos: campo novo do assistente NÃO passa até alguém acrescentar aqui.
/// </summary>
internal static class SimuladorFiltro
{
    private static readonly string[] EstadoPermitido = ["activeId", "huntSlug"];
    private static readonly string[] FichaPermitida = ["id", "nome", "level", "quality", "potencia", "shiny", "tmAoe", "tmElemental", "zMove", "zmove", "z", "zMoveAtivo"];
    private static readonly string[] IvPermitido = ["hp", "atk", "def", "spAtk", "spDef", "speed"];
    private static readonly string[] RefinoPermitido = ["hp", "atk", "def", "spAtk", "spDef"];
    // Medicao da cacada (leitura.contadores.medicao): so numeros e booleano, mais o slug da cacada. Campo novo NAO passa sem entrar aqui.
    private static readonly string[] MedicaoNumeros = ["ativoId", "tempoAtivoSeg", "abates", "xpBase", "xpTreinador", "ouro", "drops", "ondas", "selvagensPorOnda", "nivelMin", "nivelMax"];
    private static readonly string[] MedicaoPorMinuto = ["abates", "xpTreinador", "ouro", "drops"];
    private static readonly System.Text.RegularExpressions.Regex SlugOk = new(@"^[a-z0-9][a-z0-9_\-]{0,39}\z");

    /// <summary>Entrega o agregado já baixado (só leitura) das células da caçada; null quando a opção de medições está desligada. Posto pelo deck.</summary>
    internal static Func<string, JsonNode?>? AgregadoDe { get; set; }

    /// <summary>Devolve um resumo novo { conta: { estado }, deposito: { pokemons } } só com o necessário; null entra, null sai.</summary>
    public static JsonNode? Filtrar(JsonNode? snapshot)
    {
        if (snapshot is not JsonObject raiz)
            return null;
        var estadoOrig = raiz["conta"]?["estado"] as JsonObject;
        var estado = estadoOrig is null ? null : Copiar(estadoOrig, EstadoPermitido);
        if (estado is not null && estadoOrig!["bonusXp"] is JsonObject bonus && bonus["tr"] is JsonValue tr)
            estado["bonusXp"] = new JsonObject { ["tr"] = tr.DeepClone() };

        var pokemons = new JsonArray();
        if (raiz["deposito"]?["pokemons"] is JsonArray lista)
        {
            string? ativo = estadoOrig?["activeId"]?.ToJsonString();
            foreach (var item in lista)
            {
                if (item is not JsonObject p || ativo is null || p["id"]?.ToJsonString() != ativo)
                    continue; // a janela só usa o pokémon ativo
                var ficha = Copiar(p, FichaPermitida);
                if (p["ivs"] is JsonObject ivs)
                    ficha["ivs"] = Copiar(ivs, IvPermitido);
                if (p["refino"] is JsonObject refino)
                    ficha["refino"] = Copiar(refino, RefinoPermitido);
                pokemons.Add(ficha);
            }
        }
        var resultado = new JsonObject();
        resultado["conta"] = new JsonObject { ["estado"] = estado };
        resultado["deposito"] = raiz["deposito"]?["pokemons"] is JsonArray ? new JsonObject { ["pokemons"] = pokemons } : null;
        if (raiz["leitura"]?["contadores"]?["medicao"] is JsonObject med)
        {
            var saida = new JsonObject { ["atual"] = CopiarTrecho(med["atual"] as JsonObject) };
            var anteriores = new JsonArray();
            if (med["anteriores"] is JsonArray ant)
                foreach (var t in ant.Take(30))
                    if (CopiarTrecho(t as JsonObject) is JsonObject c)
                        anteriores.Add(c);
            saida["anteriores"] = anteriores;
            resultado["medicao"] = saida;
        }
        // O agregado (média dos jogadores) é só para COMPARAR; não entra na medição da pessoa nem muda o que foi medido.
        if (estadoOrig?["huntSlug"] is JsonValue hs && hs.TryGetValue<string>(out var slugHunt) && AgregadoDe?.Invoke(slugHunt) is JsonNode agregado)
            resultado["agregado"] = agregado;
        // Anuncios que a pessoa viu no mercado (so a ficha e o preco; vendedor, quem capturou e apelido nunca passam).
        if (raiz["anuncios"] is JsonObject anuncios && CopiarAnuncios(anuncios) is JsonObject an)
            resultado["anuncios"] = an;
        return resultado;
    }

    private static readonly System.Text.RegularExpressions.Regex NomeOk = new(@"^[\p{L}\p{N}][\p{L}\p{N} .'+\-:♀♂]{0,39}\z");
    private static readonly System.Text.RegularExpressions.Regex ElementoOk = new(@"^[A-Z]{3,12}$");
    private const int AnunciosMax = 50;

    /// <summary>A lista de anuncios reduzida: so numero, booleano e o texto do nome da especie; qualquer outro campo fica de fora. Sem linha valida, null.</summary>
    internal static JsonObject? CopiarAnuncios(JsonObject a)
    {
        var linhas = new JsonArray();
        if (a["linhas"] is JsonArray lista)
            foreach (var item in lista)
            {
                if (linhas.Count >= AnunciosMax)
                    break;
                if (item is JsonObject l && CopiarAnuncio(l) is JsonObject c)
                    linhas.Add(c);
            }
        if (linhas.Count == 0)
            return null;
        var saida = new JsonObject();
        if (a["em"] is JsonValue ev && ev.TryGetValue<string>(out var em) && em.Length <= 40 && DateTime.TryParse(em, null, System.Globalization.DateTimeStyles.RoundtripKind, out _))
            saida["em"] = em;
        foreach (var c in new[] { "pagina", "total" })
            if (Numero(a[c]) is JsonNode n)
                saida[c] = n;
        saida["linhas"] = linhas;
        return saida;
    }

    private static JsonObject? CopiarAnuncio(JsonObject l)
    {
        if (l["ficha"] is not JsonObject f || f["nome"] is not JsonValue nv || !nv.TryGetValue<string>(out var nome) || !NomeOk.IsMatch(nome))
            return null;
        var ficha = new JsonObject { ["nome"] = nome };
        foreach (var c in new[] { "id", "speciesId", "level", "quality", "potencia" })
            if (Numero(f[c]) is JsonNode n)
                ficha[c] = n;
        foreach (var c in new[] { "shiny", "tmAoe" })
            if (f[c] is JsonValue bv && bv.TryGetValue<bool>(out var b))
                ficha[c] = b;
        if (f["tmElemental"] is JsonValue ev && ev.TryGetValue<string>(out var el) && ElementoOk.IsMatch(el))
            ficha["tmElemental"] = el;
        if (Completo(f["ivs"], IvPermitido) is JsonObject ivs)
            ficha["ivs"] = ivs;
        if (Completo(f["refino"], RefinoPermitido) is JsonObject refino)
            ficha["refino"] = refino;
        var saida = new JsonObject();
        foreach (var c in new[] { "id", "pokemonId", "preco" })
            if (Numero(l[c]) is JsonNode n)
                saida[c] = n;
        saida["moeda"] = l["moeda"] is JsonValue mv && mv.TryGetValue<string>(out var moeda) && (moeda == "gold" || moeda == "orb") ? moeda : null;
        saida["estado"] = l["estado"] is JsonValue sv && sv.TryGetValue<string>(out var estado) && estado == "aberto" ? estado : null;
        saida["ficha"] = ficha;
        return saida;
    }

    /// <summary>Um grupo de numeros (IVs, refino) so passa inteiro: faltando um, o grupo todo fica de fora.</summary>
    private static JsonObject? Completo(JsonNode? no, string[] campos)
    {
        if (no is not JsonObject o)
            return null;
        var saida = new JsonObject();
        foreach (var c in campos)
        {
            if (Numero(o[c]) is not JsonNode n)
                return null;
            saida[c] = n;
        }
        return saida;
    }

    /// <summary>Um trecho medido: so numero, booleano e o slug no padrao do jogo; qualquer outra coisa fica de fora.</summary>
    internal static JsonObject? CopiarTrecho(JsonObject? t)
    {
        if (t is null)
            return null;
        var saida = new JsonObject();
        if (t["slug"] is JsonValue sv && sv.TryGetValue<string>(out var slug) && SlugOk.IsMatch(slug))
            saida["slug"] = slug;
        foreach (var c in MedicaoNumeros)
            if (Numero(t[c]) is JsonNode n)
                saida[c] = n;
        if (t["confiavel"] is JsonValue cv && cv.TryGetValue<bool>(out var conf))
            saida["confiavel"] = conf;
        if (t["porMinuto"] is JsonObject pm)
        {
            var o = new JsonObject();
            foreach (var c in MedicaoPorMinuto)
                if (Numero(pm[c]) is JsonNode n)
                    o[c] = n;
            saida["porMinuto"] = o;
        }
        else if (t.ContainsKey("porMinuto"))
            saida["porMinuto"] = null;
        return saida;
    }

    private static JsonNode? Numero(JsonNode? v) =>
        v is JsonValue jv && (jv.TryGetValue<double>(out var d) && double.IsFinite(d) && Math.Abs(d) < 1e15) && !(jv.TryGetValue<string>(out _)) ? JsonValue.Create(d) : null;

    private static JsonObject Copiar(JsonObject origem, string[] campos)
    {
        var saida = new JsonObject();
        foreach (var c in campos)
            if (origem[c] is JsonNode v)
                saida[c] = v.DeepClone();
        return saida;
    }
}
