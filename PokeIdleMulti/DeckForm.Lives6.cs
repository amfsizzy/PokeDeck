using System.Text.Json;

namespace PokeIdleMulti;

/// <summary>
/// Etapa 6: o aviso rápido do baú resgatado e o modo de teste das lives (--test-lives), que roda a MESMA regra de escolha
/// (<see cref="LivePicker"/>) com canais, saldos e quem está no ar inventados, sem login nem rede, e mostra o resultado no
/// menu Lives da conta 1.
/// </summary>
internal sealed partial class DeckForm
{
    // ---------- Aviso do baú ----------

    private readonly List<(string Channel, int Amount)> _chestPending = new();
    private System.Windows.Forms.Timer? _chestTimer;

    /// <summary>O baú foi resgatado (em qualquer thread): junta os que vêm em 1,5 s num aviso só.</summary>
    private void OnChestClaimed(int account, string channel, int amount)
    {
        if (InvokeRequired)
        {
            BeginInvoke(() => OnChestClaimed(account, channel, amount));
            return;
        }
        _chestPending.Add((channel, amount));
        if (_chestTimer is null)
        {
            _chestTimer = new System.Windows.Forms.Timer { Interval = 1500 };
            _chestTimer.Tick += (_, _) =>
            {
                _chestTimer.Stop();
                if (_chestPending.Count == 0)
                    return;
                var names = _chestPending.Select(c => c.Channel).Distinct().ToList();
                int total = _chestPending.Sum(c => c.Amount);
                string text = _chestPending.Count == 1
                    ? $"Baú resgatado · {names[0]} · +{total}"
                    : $"{_chestPending.Count} baús resgatados · {string.Join(", ", names.Take(3))}{(names.Count > 3 ? $" +{names.Count - 3}" : "")} · +{total}";
                _chestPending.Clear();
                PostHud(new { t = "chest", text });
            };
        }
        _chestTimer.Stop();
        _chestTimer.Start();
    }

    // ---------- Modo de teste (--test-lives) ----------

    private sealed class FakeSite
    {
        public List<string> Channels = new();
        public Dictionary<string, bool?> Live = new();
        public Dictionary<string, double> Points = new();
        public HashSet<string> Manual = new();
        public Dictionary<string, string> Why = new();
        public List<string> Open = new();
        public int Slots = 2;
    }

#if TESTE
    private Dictionary<LiveSite, FakeSite>? _testLives = Environment.GetCommandLineArgs().Contains("--test-lives")
        ? new Dictionary<LiveSite, FakeSite>() : null;
#else
    private Dictionary<LiveSite, FakeSite>? _testLives = null;
#endif

    private readonly List<string> _testLog = new();

    private void TestReset()
    {
        _testLives!.Clear();
        _testLives[LiveSite.Twitch] = new FakeSite
        {
            Channels = { "alfa", "bravo", "carlos", "delta", "eco" },
            Live = { ["alfa"] = true, ["bravo"] = true, ["carlos"] = true, ["delta"] = false, ["eco"] = true },
            Points = { ["alfa"] = 120, ["bravo"] = 800, ["carlos"] = 450, ["delta"] = 2000, ["eco"] = 600 },
        };
        _testLives[LiveSite.Kick] = new FakeSite
        {
            Channels = { "kira", "luna", "mar", "nuvem" },
            Live = { ["kira"] = true, ["luna"] = true, ["mar"] = true, ["nuvem"] = true },
            Points = { ["kira"] = 300, ["luna"] = 300, ["mar"] = 50, ["nuvem"] = 900 },
        };
        foreach (var fake in _testLives.Values)
            TestPick(fake);
        _testLog.Add("reiniciado");
    }

    /// <summary>A escolha de verdade (LivePicker), com os dados inventados: quem fica aberto e o selo de cada um.</summary>
    private static void TestPick(FakeSite fake)
    {
        fake.Manual.RemoveWhere(c => fake.Live.GetValueOrDefault(c) == false);
        var (open, why) = LivePicker.Pick(fake.Channels, fake.Live, fake.Slots, fake.Open, fake.Manual, c => fake.Points.TryGetValue(c, out double v) ? v : null, null, c => true);
        var next = new Dictionary<string, string>();
        foreach (var c in open)
            if (why.TryGetValue(c, out var w))
                next[c] = w;
            else if (fake.Open.Contains(c) && fake.Why.TryGetValue(c, out var old) && old != LivePicker.WhyManual)
                next[c] = old;
        fake.Open = open;
        fake.Why = next;
    }

    private List<HudSlot> TestSlots()
    {
        if (_testLives!.Count == 0)
            TestReset();
        var slots = new List<HudSlot>();
        foreach (var (site, fake) in _testLives.OrderBy(p => p.Key == LiveSite.Twitch ? 0 : 1))
        {
            string code = site == LiveSite.Twitch ? "t" : "k";
            foreach (var c in fake.Open)
                slots.Add(new HudSlot(code, c, "live", fake.Points.GetValueOrDefault(c), 300, "+10/5 min", null,
                    fake.Channels.ToDictionary(x => x, x => fake.Live.GetValueOrDefault(x)), fake.Why.GetValueOrDefault(c)));
            for (int k = fake.Open.Count; k < fake.Slots; k++)
                slots.Add(new HudSlot(code, null, "off", null, null, "", "nenhuma live da lista no ar", new Dictionary<string, bool?>()));
        }
        return slots;
    }

    /// <summary>Uma ação do teste: offline/online de um canal, escolha na mão, baú, reiniciar ou ver o resultado.</summary>
    private void OnTestLives(JsonElement m)
    {
        if (_testLives is null)
            return;
        string op = m.GetProperty("op").GetString() ?? "";
        var site = m.TryGetProperty("site", out var s) && s.GetString() == "k" ? LiveSite.Kick : LiveSite.Twitch;
        string ch = m.TryGetProperty("ch", out var c) ? c.GetString() ?? "" : "";
        if (_testLives.Count == 0 || op == "reset")
            TestReset();
        var fake = _testLives[site];
        switch (op)
        {
            case "offline":
                fake.Live[ch] = false;
                TestTrace(site, fake, $"{ch} ficou offline", () => TestPick(fake));
                break;
            case "online":
                fake.Live[ch] = true;
                TestTrace(site, fake, $"{ch} voltou ao ar", () => TestPick(fake));
                break;
            case "manual":
                {
                    // Como o menu: a escolha na mão troca a live que a pessoa apontou (a 1ª aberta, ou a vaga livre).
                    string from = m.TryGetProperty("from", out var f) ? f.GetString() ?? "" : "";
                    fake.Open.Remove(from);
                    fake.Manual.Remove(from);
                    fake.Manual.Add(ch);
                    TestTrace(site, fake, $"escolheu {ch} na mão", () => TestPick(fake));
                    break;
                }
            case "late":
                {
                    // O cenário real da dona do projeto: no arranque o status no ar já chegou, mas os saldos ainda não (Kick, 2 vagas).
                    var kick = _testLives[LiveSite.Kick];
                    kick.Channels = new List<string> { "yoda", "biscoitao", "daniels", "surskity" };
                    kick.Live = new Dictionary<string, bool?> { ["yoda"] = false, ["biscoitao"] = true, ["daniels"] = true, ["surskity"] = true };
                    kick.Points = new Dictionary<string, double>();
                    kick.Manual.Clear(); kick.Open = new List<string>(); kick.Why = new Dictionary<string, string>();
                    TestTrace(LiveSite.Kick, kick, "arranque sem saldos", () => TestPick(kick));
                    break;
                }
            case "points":
                fake.Points[ch] = m.GetProperty("v").GetDouble();
                TestTrace(site, fake, $"saldo de {ch} = {fake.Points[ch]:0}", () => TestPick(fake));
                break;
            case "chest":
                _redeemLog.Add(0, _config.AccountNames[0], site, $"{ch}: pegou o baú (+50, saldo 510)");
                break;
            case "dump":
                File.WriteAllLines(Path.Combine(AppPaths.DataRoot, "teste-lives.txt"), _testLog);
                break;
        }
    }

    private void TestTrace(LiveSite site, FakeSite fake, string what, Action act)
    {
        string before = string.Join(",", fake.Open);
        act();
        _testLog.Add($"{site}: {what}: [{before}] -> [{string.Join(",", fake.Open)}]  selos: " +
                     string.Join(" ", fake.Why.Select(p => $"{p.Key}={p.Value}")));
        File.WriteAllLines(Path.Combine(AppPaths.DataRoot, "teste-lives.txt"), _testLog);
    }
}
