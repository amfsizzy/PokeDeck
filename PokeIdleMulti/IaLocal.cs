using System.Globalization;
using System.Text.Json.Nodes;

namespace PokeIdleMulti;

/// <summary>
/// "IA local" da etapa 0.9 (decisão D14): NÃO é modelo de linguagem. É geração DETERMINÍSTICA de texto por modelos fixos (frases com buracos)
/// a partir de números que já existem no PC: o diário da noite (<see cref="Noite"/>) e a medição por caçada (<c>medicao-conta-N.json</c>).
/// Nada aqui calcula regra do jogo, chama rede, lê chat/amigos/bloqueios, guarda nick ou escreve em disco: recebe dados, devolve linhas.
/// Os números do texto são copiados dos dados (mesmo arredondamento do resto do app); a regra de cada aviso e seu limite estão nas constantes abaixo.
/// A explicação do "Vale comprar?" fica em simulador-tradutor.js (o motor mora lá e a explicação só repete o que ele devolveu).
/// </summary>
internal static class IaLocal
{
    private static readonly CultureInfo Br = new("pt-BR");

    /// <summary>Margem de erro do "Vale comprar?" (a mesma do simulador-tradutor.js, MARGEM_VALE_PCT): diferença menor que isso não vira sugestão.</summary>
    public const double MargemPct = 15;
    /// <summary>Pico de RAM só vira anomalia acima deste piso (MB) e acima de 1,5× a mediana dos minutos medidos.</summary>
    public const double RamPisoMb = 3072;
    public const double RamFator = 1.5;
    /// <summary>Pausas do AutoHunt: a partir deste número no período, ou o mesmo motivo repetido 2 vezes.</summary>
    public const int PausasMin = 3;
    /// <summary>Janela mínima (h) e fração mínima farmada para o aviso de "farmou pouco".</summary>
    public const double FarmJanelaH = 3;
    public const double FarmFracao = 0.5;
    /// <summary>Trecho medido com XP por minuto abaixo desta fração da mediana do mesmo pokémon e da mesma caçada (precisa de 3 trechos).</summary>
    public const double TrechoQuedaFracao = 0.5;
    public const int TrechosMin = 3;

    private static string N0(double v) => Math.Round(v, MidpointRounding.AwayFromZero).ToString("N0", Br);
    private static string N1(double v) => Math.Round(v, 1, MidpointRounding.AwayFromZero).ToString("0.0", Br);

    // ------------------------------------------------------------------------------------------------ resumo da noite

    /// <summary>O resumo da noite em 2 a 4 frases corridas. Cada número vem do mesmo <see cref="Noite.Resumo"/> das linhas do menu; nenhum nome de conta ou canal entra.</summary>
    public static List<string> NarrativaNoite(Noite.Resumo r)
    {
        var l = new List<string>();
        l.Add($"Entre {r.From:dd/MM HH:mm} e {r.To:dd/MM HH:mm} o deck ficou farmando por {Noite.Duracao(r.FarmSeg)}, dos quais {Noite.Duracao(r.SemUsoSeg)} sem ninguém mexer nele.");
        if (r.Pontos.Count == 0)
            l.Add("Nenhum ponto de live foi ganho nesse período.");
        else
        {
            double total = r.Pontos.Values.Sum();
            l.Add($"As lives renderam {total:0} pontos no total ({string.Join(", ", r.Pontos.OrderBy(p => p.Key, StringComparer.Ordinal).Select(p => $"{p.Key} {p.Value:0}"))}).");
        }
        l.Add((r.Bonus.Count == 0 ? "Nenhum bônus foi resgatado" : r.Bonus.Count == 1 ? "1 bônus foi resgatado" : $"{r.Bonus.Count} bônus foram resgatados")
            + (r.Baus == 0 ? " e nenhum baú foi aberto." : r.Baus == 1 ? $" e 1 baú foi aberto (+{r.BausPontos:0} pontos)." : $" e {r.Baus} baús foram abertos (+{r.BausPontos:0} pontos)."));
        l.Add((r.Pausas.Count == 0 ? "O AutoHunt não pausou." : r.Pausas.Count == 1 ? "O AutoHunt pausou 1 vez." : $"O AutoHunt pausou {r.Pausas.Count} vezes.")
            + (r.PicoMb <= 0 ? " Sem medição de RAM." : $" O pico de RAM foi {(r.PicoMb / 1024).ToString("0.0", Br)} GB às {r.PicoAt:HH:mm}."));
        return l;
    }

    // ------------------------------------------------------------------------------------------------ anomalias

    public sealed record Aviso(string Regra, string Texto);

    /// <summary>
    /// Anomalias por regra fixa (sob pedido). Cada aviso diz a regra e o número que a disparou; sem nenhum, diz o que foi conferido.
    /// Só números e rótulos de caçada (slug): nenhum nome de conta, canal, pokémon ou jogador entra no texto.
    /// </summary>
    public static List<Aviso> Anomalias(Noite.Resumo r, IReadOnlyList<Noite.Rec> recs, IReadOnlyList<Trecho> trechos)
    {
        var av = new List<Aviso>();
        var janela = recs.Where(x => x.At >= r.From && x.At <= r.To).ToList();
        var rams = janela.Where(x => x.K == "ram").Select(x => x.N).OrderBy(x => x).ToList();
        if (rams.Count >= 10)
        {
            double med = rams.Count % 2 == 1 ? rams[rams.Count / 2] : (rams[rams.Count / 2 - 1] + rams[rams.Count / 2]) / 2;
            if (r.PicoMb >= RamPisoMb && r.PicoMb >= med * RamFator)
                av.Add(new("ram-pico", $"RAM: o pico foi {N0(r.PicoMb)} MB às {r.PicoAt:HH:mm}, {N1(r.PicoMb / med)} vezes a mediana do período ({N0(med)} MB)."));
        }
        if (r.Pausas.Count >= PausasMin)
            av.Add(new("pausas-autohunt", $"AutoHunt: {r.Pausas.Count} pausas no período (aviso a partir de {PausasMin})."));
        else
            foreach (var g in r.Pausas.GroupBy(p => (p.Conta, p.Motivo)).Where(g => g.Count() >= 2))
                av.Add(new("pausa-repetida", $"AutoHunt: o mesmo motivo de pausa se repetiu {g.Count()} vezes na mesma conta: \"{LimparMotivo(g.Key.Motivo)}\"."));
        double horas = (r.To - r.From).TotalHours;
        // Tempo em que o deck esteve aberto: cada minuto com registro de RAM (o diário grava 1 por minuto com o deck aberto). Deck fechado não é "não farmou".
        // Sem nenhum registro de RAM no período, não há como saber: vale a janela inteira (como antes).
        double abertoH = rams.Count == 0 ? horas : Math.Min(horas, janela.Where(x => x.K == "ram").Select(x => x.At.Ticks / TimeSpan.TicksPerMinute).Distinct().Count() / 60.0);
        bool buraco = abertoH < horas * 0.9;
        double baseH = buraco ? abertoH : horas;
        if (baseH >= FarmJanelaH && r.FarmSeg < baseH * 3600 * FarmFracao)
            av.Add(new("farmou-pouco", $"Tempo: farmou {Noite.Duracao(r.FarmSeg)} de {N1(baseH)} h {(buraco ? "com o deck aberto (o resto do período ele estava fechado)" : "do período")} ({N0(r.FarmSeg / (baseH * 3600) * 100)}%; aviso abaixo de {N0(FarmFracao * 100)}%)."));
        foreach (var g in trechos.Where(t => t.Confiavel && t.XpMin > 0).GroupBy(t => (t.Conta, t.AtivoId, t.Slug)))
        {
            var lista = g.OrderBy(t => t.Ordem).ToList();
            if (lista.Count < TrechosMin)
                continue;
            var ant = lista.Take(lista.Count - 1).Select(t => t.XpMin).OrderBy(x => x).ToList();
            double med = ant.Count % 2 == 1 ? ant[ant.Count / 2] : (ant[ant.Count / 2 - 1] + ant[ant.Count / 2]) / 2;
            double ultimo = lista[^1].XpMin;
            if (med > 0 && ultimo < med * TrechoQuedaFracao)
                av.Add(new("trecho-caiu", $"Caçada medida {g.Key.Slug} (conta {g.Key.Conta}): o último trecho rendeu {N0(ultimo * 60)} XP por hora, abaixo de {N0(TrechoQuedaFracao * 100)}% da mediana dos anteriores ({N0(med * 60)} XP por hora)."));
        }
        return av;
    }

    public static List<string> LinhasAnomalias(IReadOnlyList<Aviso> av) => av.Count == 0
        ? new List<string> { $"Nenhuma anomalia pelas regras: pico de RAM (piso {N0(RamPisoMb)} MB e {N1(RamFator)}× a mediana), pausas do AutoHunt ({PausasMin} ou motivo repetido), farmou menos de {N0(FarmFracao * 100)}% do período (janelas de {N0(FarmJanelaH)} h ou mais) e trecho medido com menos de {N0(TrechoQuedaFracao * 100)}% da mediana." }
        : av.Select(a => a.Texto).ToList();

    private static string LimparMotivo(string s)
    {
        s = (s ?? "").Replace('\r', ' ').Replace('\n', ' ').Trim();
        return s.Length <= 60 ? s : s[..60];
    }

    // ------------------------------------------------------------------------------------------------ sugestão de caçada

    /// <summary>Um trecho medido (de medicao-conta-N.json). Só os que o assistente.js marcou como confiáveis (5 min e 30 abates, não parcial) têm XP por minuto.</summary>
    public sealed record Trecho(int Conta, string AtivoId, string Slug, double TempoSeg, double XpMin, bool Confiavel, int Ordem);

    /// <summary>Lê os arquivos medicao-conta-N.json (já em JSON) e devolve os trechos; JSON estranho é ignorado. A mesma chave de MedicaoDisco evita duplicata.</summary>
    public static List<Trecho> LerTrechos(IEnumerable<(int Conta, JsonNode? Arquivo)> arquivos)
    {
        var saida = new List<Trecho>();
        var vistos = new HashSet<string>();
        int ordem = 0;
        foreach (var (conta, arq) in arquivos)
        {
            if (arq is not JsonObject o)
                continue;
            var todos = new List<JsonObject>();
            if (o["historico"] is JsonArray h)
                todos.AddRange(h.OfType<JsonObject>());
            if (o["atual"] is JsonObject a)
                todos.Add(a);
            foreach (var t in todos)
            {
                string slug = t["slug"] is JsonValue sv && sv.TryGetValue<string>(out var s) ? s : "";
                string ativo = t["ativoId"] is JsonValue av && av.TryGetValue<string>(out var avs) ? avs : t["ativoId"]?.ToJsonString() ?? "";
                double seg = Num(t["tempoAtivoSeg"]);
                if (slug.Length == 0 || ativo.Length == 0 || !(seg > 0) || !vistos.Add($"{conta}|{slug}|{ativo}|{seg}|{Num(t["abates"])}"))
                    continue;
                bool conf = t["confiavel"] is JsonValue cv && cv.TryGetValue<bool>(out var c) && c;
                double xp = t["porMinuto"] is JsonObject pm ? Num(pm["xpTreinador"]) : 0;
                saida.Add(new Trecho(conta, ativo, slug, seg, xp, conf && xp > 0, ordem++));
            }
        }
        return saida;
    }

    private static double Num(JsonNode? n) => n is JsonValue v && v.TryGetValue<double>(out var d) && double.IsFinite(d) ? d : 0;

    public sealed record Medida(int Conta, string AtivoId, string Slug, double Minutos, double XpHora);

    /// <summary>
    /// Sugestão de caçada SÓ entre caçadas medidas e confiáveis, e só comparando o MESMO pokémon (mesma conta e mesmo id): trecho a trecho,
    /// média ponderada pelo tempo ativo. Não consulta o motor (não sabe se o pokémon aguenta uma caçada que ainda não mediu) e nada é trocado sozinho.
    /// </summary>
    public static (List<string> Linhas, List<Medida> Medidas) SugerirCacada(IReadOnlyList<Trecho> trechos)
    {
        var linhas = new List<string>();
        var medidas = new List<Medida>();
        var boas = trechos.Where(t => t.Confiavel && t.XpMin >= 1.0 / 60).ToList(); // XP por hora arredondado nunca é 0
        if (boas.Count == 0)
        {
            linhas.Add("Ainda não há caçada medida de forma confiável (precisa de 5 min e 30 abates por trecho, com o Modo assistente ligado). Não sugiro nenhuma.");
            return (linhas, medidas);
        }
        foreach (var grupo in boas.GroupBy(t => (t.Conta, t.AtivoId)).OrderBy(g => g.Key.Conta).ThenBy(g => g.Key.AtivoId, StringComparer.Ordinal))
        {
            var porSlug = grupo.GroupBy(t => t.Slug).Select(g =>
            {
                double seg = g.Sum(t => t.TempoSeg);
                return new Medida(grupo.Key.Conta, grupo.Key.AtivoId, g.Key, Math.Round(seg / 60, 1), Math.Round(g.Sum(t => t.XpMin * t.TempoSeg) / seg * 60));
            }).OrderByDescending(m => m.XpHora).ThenBy(m => m.Slug, StringComparer.Ordinal).ToList();
            medidas.AddRange(porSlug);
            if (porSlug.Count == 1)
            {
                linhas.Add($"Conta {grupo.Key.Conta}: só há uma caçada medida para o pokémon {grupo.Key.AtivoId} ({porSlug[0].Slug}, {N0(porSlug[0].XpHora)} XP por hora em {N1(porSlug[0].Minutos)} min). Sem comparação, não sugiro trocar.");
                continue;
            }
            var a = porSlug[0];
            var b = porSlug[1];
            double pct = Math.Round((a.XpHora / b.XpHora - 1) * 1000) / 10;
            string lista = string.Join("; ", porSlug.Select(m => $"{m.Slug} {N0(m.XpHora)} XP por hora ({N1(m.Minutos)} min)"));
            linhas.Add(pct > MargemPct
                ? $"Conta {grupo.Key.Conta}, pokémon {grupo.Key.AtivoId}: entre as caçadas medidas, {a.Slug} rende {N1(pct)}% a mais de XP por hora que {b.Slug}. Medidas: {lista}."
                : $"Conta {grupo.Key.Conta}, pokémon {grupo.Key.AtivoId}: {a.Slug} está só {N1(pct)}% à frente de {b.Slug}, dentro da margem de {N0(MargemPct)}%; não sugiro trocar. Medidas: {lista}.");
        }
        linhas.Add("Só comparei caçadas que foram medidas aqui, com o mesmo pokémon. As medições foram feitas em momentos diferentes: nível, refino e bônus de XP podem ter mudado entre elas. Não consultei o motor do simulador nem sei se o pokémon aguenta uma caçada que ainda não foi medida; nada é trocado sozinho.");
        return (linhas, medidas);
    }
}
