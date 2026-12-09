using System.Globalization;
using System.Text;

namespace PokeIdleMulti;

/// <summary>
/// O diário do deck (noite.log, na pasta do deck) e o RESUMO DA NOITE feito dele: pontos ganhos por site, bônus resgatados,
/// baús, pausas do AutoHunt, picos de RAM e o tempo farmado SEM NINGUÉM MEXER no deck. Também a série de RAM das últimas
/// 2 horas, com os eventos que aconteceram em volta do pico (menu de Uso).
///
/// Cada linha do arquivo: <c>aaaa-MM-ddTHH:mm:ss \t tipo \t a \t b \t número</c>. Tipos: pts (a = site, número = pontos
/// ganhos), bonus (a = site, b = texto), bau (a = canal, número = pontos), hunt (a = conta, b = motivo da pausa), ev
/// (b = acontecimento, só para marcar o gráfico), ram (número = MB no pico daquele minuto), tempo (número = segundos com
/// alguma conta farmando; a = segundos em que o deck estava em uso), visto (o resumo foi mostrado).
/// Só guarda os últimos <see cref="KeepDays"/> dias. Nada aqui sai do PC.
/// </summary>
internal sealed class Noite
{
    public const int KeepDays = 3;
    private const string Fmt = "yyyy-MM-dd'T'HH:mm:ss";

    public sealed record Rec(DateTime At, string K, string A = "", string B = "", double N = 0);

    private readonly string? _file;
    private readonly List<Rec> _recs = new();

    // O minuto em andamento (vira uma linha de ram e uma de tempo quando o minuto muda).
    private DateTime _minute;
    private double _ramMax, _farm, _used;
    private DateTime _lastTick;

    public Noite(string? file)
    {
        _file = file;
        if (file is null || !File.Exists(file))
            return;
        try
        {
            var cutoff = DateTime.Now.AddDays(-KeepDays);
            var kept = File.ReadAllLines(file).Select(Parse).OfType<Rec>().Where(r => r.At >= cutoff).ToList();
            _recs.AddRange(kept);
            if (kept.Count < File.ReadAllLines(file).Length)
                File.WriteAllLines(file, kept.Select(Line));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            // Arquivo preso: segue só com o que está na memória.
        }
    }

    /// <summary>Uma cópia das linhas de agora (outras threads gravam enquanto se lê).</summary>
    public List<Rec> Snapshot()
    {
        lock (_recs)
            return _recs.ToList();
    }

    private static string Clean(string s) => s.Replace('\t', ' ').Replace('\r', ' ').Replace('\n', ' ');

    public static string Line(Rec r) =>
        string.Join('\t', r.At.ToString(Fmt, CultureInfo.InvariantCulture), r.K, Clean(r.A), Clean(r.B), r.N.ToString("0.##", CultureInfo.InvariantCulture));

    public static Rec? Parse(string line)
    {
        var p = line.Split('\t');
        if (p.Length < 5 || !DateTime.TryParseExact(p[0], Fmt, CultureInfo.InvariantCulture, DateTimeStyles.None, out var at)
            || !double.TryParse(p[4], NumberStyles.Float, CultureInfo.InvariantCulture, out double n))
            return null;
        return new Rec(at, p[1], p[2], p[3], n);
    }

    public void Add(Rec r)
    {
        lock (_recs)
            _recs.Add(r);
        if (_file is null)
            return;
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(_file)!);
            File.AppendAllText(_file, Line(r) + Environment.NewLine);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            // Não gravar o diário não pode derrubar o deck.
        }
    }

    public void Add(string kind, string a = "", string b = "", double n = 0, DateTime? at = null) => Add(new Rec(at ?? DateTime.Now, kind, a, b, n));

    /// <summary>
    /// A cada ~5 s: <paramref name="farming"/> (alguma conta aberta no jogo) e <paramref name="inUse"/> (o deck é a janela
    /// da frente e alguém mexeu no mouse ou no teclado há pouco). Soma os segundos do minuto e grava ao virar o minuto.
    /// </summary>
    public void Tick(DateTime now, bool farming, bool inUse, double ramMb)
    {
        double dt = _lastTick == default ? 0 : Math.Min(30, (now - _lastTick).TotalSeconds);
        _lastTick = now;
        var minute = new DateTime(now.Year, now.Month, now.Day, now.Hour, now.Minute, 0);
        if (_minute != default && minute != _minute)
            Flush();
        if (_minute == default || minute != _minute)
            _minute = minute;
        if (farming)
            _farm += dt;
        if (farming && inUse)
            _used += dt;
        if (ramMb > _ramMax)
            _ramMax = ramMb;
    }

    /// <summary>Grava o minuto em andamento (também ao fechar o deck ou ir para a bandeja).</summary>
    public void Flush()
    {
        if (_minute == default)
            return;
        if (_ramMax > 0)
            Add("ram", n: Math.Round(_ramMax), at: _minute);
        if (_farm > 0)
            Add("tempo", a: Math.Round(_used).ToString(CultureInfo.InvariantCulture), n: Math.Round(_farm), at: _minute);
        _ramMax = _farm = _used = 0;
        _minute = default;
    }

    /// <summary>Desde quando o resumo vale: da última vez que foi visto (no máximo 24 h atrás; no mínimo 1 h atrás).</summary>
    public DateTime Since(DateTime now)
    {
        DateTime seen;
        lock (_recs)
            seen = _recs.Where(r => r.K == "visto").Select(r => r.At).DefaultIfEmpty(DateTime.MinValue).Max();
        var min = now.AddHours(-24);
        var max = now.AddHours(-1);
        return seen < min ? min : seen > max ? max : seen;
    }

    // ---------- O resumo ----------

    public sealed record Resumo(DateTime From, DateTime To, Dictionary<string, double> Pontos, List<string> Bonus, int Baus,
        double BausPontos, List<(DateTime At, string Conta, string Motivo)> Pausas, double PicoMb, DateTime PicoAt,
        double FarmSeg, double UsoSeg)
    {
        /// <summary>Segundos farmando sem ninguém mexer no deck.</summary>
        public double SemUsoSeg => Math.Max(0, FarmSeg - UsoSeg);
    }

    public static Resumo Build(IEnumerable<Rec> recs, DateTime from, DateTime to)
    {
        var pts = new Dictionary<string, double>();
        var bonus = new List<string>();
        var pausas = new List<(DateTime, string, string)>();
        int baus = 0;
        double bausPts = 0, peak = 0, farm = 0, used = 0;
        var peakAt = from;
        foreach (var r in recs.Where(r => r.At >= from && r.At <= to))
        {
            switch (r.K)
            {
                case "pts": pts[r.A] = pts.GetValueOrDefault(r.A) + r.N; break;
                case "bonus": bonus.Add($"{r.At:HH:mm} {r.A}: {r.B}"); break;
                case "bau": baus++; bausPts += r.N; break;
                case "hunt": pausas.Add((r.At, r.A, r.B)); break;
                case "ram": if (r.N > peak) { peak = r.N; peakAt = r.At; } break;
                case "tempo": farm += r.N; used += double.TryParse(r.A, NumberStyles.Float, CultureInfo.InvariantCulture, out double u) ? u : 0; break;
            }
        }
        return new Resumo(from, to, pts, bonus, baus, bausPts, pausas, peak, peakAt, farm, used);
    }

    /// <summary>"3 h 05 min", "12 min", "menos de 1 min".</summary>
    public static string Duracao(double seg)
    {
        int min = (int)Math.Round(seg / 60);
        return min < 1 ? "menos de 1 min" : min < 60 ? $"{min} min" : $"{min / 60} h {min % 60:00} min";
    }

    /// <summary>As linhas do resumo, curtas, para o menu e para o assistente.</summary>
    public static List<string> Linhas(Resumo r)
    {
        var l = new List<string>
        {
            $"De {r.From:dd/MM HH:mm} até {r.To:dd/MM HH:mm}",
            $"Farmando: {Duracao(r.FarmSeg)} · sem ninguém mexer no deck: {Duracao(r.SemUsoSeg)}",
        };
        l.Add(r.Pontos.Count == 0 ? "Pontos das lives: nenhum ganho registrado"
            : "Pontos das lives: " + string.Join(" · ", r.Pontos.OrderBy(p => p.Key).Select(p => $"{p.Key} +{p.Value:0}")));
        l.Add(r.Bonus.Count == 0 ? "Bônus resgatados: nenhum" : $"Bônus resgatados: {r.Bonus.Count}");
        l.AddRange(r.Bonus.TakeLast(5).Select(b => "  " + b));
        l.Add(r.Baus == 0 ? "Baús: nenhum" : $"Baús: {r.Baus} (+{r.BausPontos:0} pontos)");
        l.Add(r.Pausas.Count == 0 ? "AutoHunt: sem pausas" : $"AutoHunt: {r.Pausas.Count} pausa(s)");
        l.AddRange(r.Pausas.TakeLast(4).Select(p => $"  {p.At:HH:mm} {p.Conta}: {p.Motivo}"));
        l.Add(r.PicoMb <= 0 ? "Pico de RAM: sem medição" : $"Pico de RAM: {r.PicoMb / 1024:0.0} GB às {r.PicoAt:HH:mm}");
        return l;
    }

    // ---------- O gráfico de RAM (2 h) ----------

    /// <summary>Os pontos do gráfico: um por minuto (MB), das últimas <paramref name="hours"/> horas.</summary>
    public static List<(DateTime At, double Mb)> Serie(IEnumerable<Rec> recs, DateTime now, double hours = 2) =>
        recs.Where(r => r.K == "ram" && r.At >= now.AddHours(-hours) && r.At <= now).OrderBy(r => r.At).Select(r => (r.At, r.N)).ToList();

    /// <summary>
    /// Os acontecimentos marcados no gráfico: o que aconteceu até 6 min antes de cada pico (os 3 maiores minutos) e no
    /// minuto dele ("player leve abriu 2×", "resgate Kick", "AutoHunt parou").
    /// </summary>
    public static List<(DateTime At, double Mb, string Evento)> Marcas(IEnumerable<Rec> recs, DateTime now, double hours = 2)
    {
        var list = recs.ToList();
        var serie = Serie(list, now, hours);
        var tops = serie.OrderByDescending(s => s.Mb).Take(3).OrderBy(s => s.At).ToList();
        var marks = new List<(DateTime, double, string)>();
        foreach (var (at, mb) in tops)
        {
            var near = list.Where(r => r.K is "ev" or "bonus" or "bau" or "hunt" && r.At >= at.AddMinutes(-6) && r.At <= at.AddMinutes(1))
                .Select(r => r.K switch
                {
                    "bonus" => $"resgate {r.A}",
                    "bau" => $"baú {r.A}",
                    "hunt" => "AutoHunt parou",
                    _ => r.B,
                }).Distinct().ToList();
            marks.Add((at, mb, near.Count == 0 ? "sem evento registrado" : string.Join(", ", near)));
        }
        return marks;
    }

    /// <summary>
    /// Os acontecimentos do gráfico de RAM (as bolinhas): baú, Nova sessão (manual ou renovação automática) e conta aberta nas
    /// últimas <paramref name="hours"/> horas, cada um na altura da RAM daquele minuto. No máximo os 14 mais recentes.
    /// </summary>
    public static List<(DateTime At, double Mb, string Evento)> Eventos(IEnumerable<Rec> recs, DateTime now, double hours = 2)
    {
        var list = recs.ToList();
        var serie = Serie(list, now, hours);
        var result = new List<(DateTime, double, string)>();
        if (serie.Count == 0)
            return result;
        foreach (var r in list.Where(r => r.At >= now.AddHours(-hours) && r.At <= now).OrderBy(r => r.At))
        {
            string? text = null;
            if (r.K == "bau")
                text = string.IsNullOrWhiteSpace(r.A) ? "Baú aberto" : $"Baú aberto, {r.A}";
            else if (r.K == "ev")
            {
                var conta = System.Text.RegularExpressions.Regex.Match(r.B, @"conta (\d)");
                string n = conta.Success ? $", conta {conta.Groups[1].Value}" : "";
                if (r.B.StartsWith("Nova sessão (automática", StringComparison.Ordinal))
                    text = "Renovação automática" + n;
                else if (r.B.StartsWith("Nova sessão", StringComparison.Ordinal))
                    text = "Nova sessão" + n;
                else if (r.B.StartsWith("abriu conta", StringComparison.Ordinal))
                    text = conta.Success ? $"Conta {conta.Groups[1].Value} aberta" : "Conta aberta";
            }
            if (text is null)
                continue;
            var near = serie.OrderBy(s => Math.Abs((s.At - r.At).TotalSeconds)).First();
            result.Add((r.At, near.Mb, text));
        }
        return result.Count <= 14 ? result : result.Skip(result.Count - 14).ToList();
    }
}
