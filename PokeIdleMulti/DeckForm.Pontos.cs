namespace PokeIdleMulti;

internal sealed partial class DeckForm
{
    private bool _pointsLogBusy;

    /// <summary>
    /// Os canais oficiais que o jogo mandou (welcome de qualquer conta) mudaram desde a última vez: as listas de canais do deck
    /// ficam iguais a eles (entram os novos, saem os que o jogo não lista mais), com cópia do deck.json. A lista do jogo só
    /// vale com 5 canais ou mais por site (welcome parcial não apaga nada). Sem mudança no jogo, a lista da pessoa fica como está.
    /// </summary>
    private void SyncOfficialChannels(BonusSummary summary)
    {
        if (_selfTest)
            return;
        bool changed = false;
        foreach (var (site, info, seen) in new[]
                 {
                     (LiveSite.Twitch, summary.Twitch, _config.OfficialTwitchSeen), (LiveSite.Kick, summary.Kick, _config.OfficialKickSeen),
                 })
        {
            if (info is not null && info.Channels.Count > 0)
                // Canal da lista oficial nunca é "sem bônus do jogo"; os títulos do jogo ajudam a casar as recompensas do canal.
                ChannelOffers.SetOfficial(site, info.Channels.Select(c => c.Login), info.Rewards.Select(r => r.Title));
            if (info is null || info.Channels.Select(c => c.Login).Distinct().Count() < 5)
                continue;
            var official = info.Channels.Select(c => c.Login.ToLowerInvariant()).Distinct().ToList();
            if (official.Count == seen.Count && !official.Except(seen).Any())
                continue;
            var list = _config.Channels(site);
            var next = list.Where(official.Contains).Distinct().Concat(official).Distinct().ToList();
            var added = next.Except(list).ToList();
            var removed = list.Except(next).ToList();
            try
            {
                if (File.Exists(_configPath))
                    File.Copy(_configPath, _configPath + ".antes-sincronizar-oficial-" + DateTime.Now.ToString("yyyyMMdd-HHmm"), false);
            }
            catch (IOException)
            {
                // sem cópia não bloqueia a lista
            }
            list.Clear();
            list.AddRange(next);
            seen.Clear();
            seen.AddRange(official);
            changed = true;
            PointsLog.Write(site.ToString(), "-", "lista de canais igualada à oficial do jogo", $"entraram: {string.Join(", ", added)}; saíram: {string.Join(", ", removed)}");
        }
        if (changed)
        {
            SaveConfig();
            ApplyLives();
        }
    }

    // ---------- Etapa 6: quem entra numa vaga livre (o maior saldo) ----------

    private readonly Dictionary<(int, LiveSite), HashSet<string>> _manualLive = new();

    /// <summary>As travas de tempo das trocas: proteção de 10 min (a pessoa vence), canal tirado na mão (30 min, com a hora de volta).</summary>
    private readonly SwapGuard _swapGuard = new();

    /// <summary>Releitura dos saldos na hora (menu Lives, mudança de lista): no máximo 1 a cada ~15 s.</summary>
    private readonly BalanceThrottle _balanceThrottle = new();

    private readonly Dictionary<(int, LiveSite), Dictionary<string, string>> _liveWhy = new();
    private readonly Dictionary<(int, LiveSite, string), double> _ptsCache = new();
    private bool _balancesBusy;

    /// <summary>O saldo conhecido de um canal: o que o resgate lê da live aberta (mais novo) ou o da última leitura periódica.</summary>
    private double? LiveBalance(int account, LiveSite site, string channel)
    {
        var redeemer = site == LiveSite.Twitch ? _redeemTwitch[account] : _redeemKick[account];
        if (redeemer.Balance(channel) is { Length: > 0 } text && double.TryParse(text.Split(' ')[0].Split('/')[0], out double now))
            return now;
        return _ptsCache.TryGetValue((account, site, channel), out double cached) ? cached : null;
    }

    /// <summary>
    /// As lives que ficam abertas nesta conta/site: quem já está no ar fica, o canal escolhido na mão fica enquanto estiver
    /// no ar, e a vaga livre vai para a live no ar da lista com o maior saldo (<see cref="LivePicker"/>).
    /// </summary>
    private List<string> ChooseLives(int account, LiveSite site, List<string> channels, IReadOnlyDictionary<string, bool?> live, int slots)
    {
        var key = (account, site);
        if (!_manualLive.TryGetValue(key, out var manual))
            _manualLive[key] = manual = new HashSet<string>();
        manual.RemoveWhere(c => live.GetValueOrDefault(c) == false || !channels.Contains(c));
        var open = LivesOpen(account, site);
        var (list, why) = LivePicker.Pick(channels, live, slots, open, manual, c => LiveBalance(account, site, c), _swapGuard.Avoided(account, site),
            c => _swapGuard.CanReplace(account, site, c),
            noBonus: c => ChannelOffers.NoBonus(site, c));
        // Troca automática por saldo maior: o canal que entrou fica protegido 10 min (no máximo 1 troca por vaga a cada 10 min).
        foreach (var gone in open.Except(list).Where(c => live.GetValueOrDefault(c) != false && channels.Contains(c) && !manual.Contains(c)))
        {
            foreach (var entered in list.Except(open))
                _swapGuard.Protect(account, site, entered);
            PointsLog.Write(site.ToString(), gone, ChannelOffers.NoBonus(site, gone) ? "saiu da vaga: sem bônus do jogo" : "saiu da vaga por saldo menor",
                $"{_config.AccountNames[account]}: trocado por um canal no ar de maior saldo");
        }
        var before = _liveWhy.GetValueOrDefault(key) ?? new Dictionary<string, string>();
        var next = new Dictionary<string, string>();
        foreach (var c in list)
        {
            if (why.TryGetValue(c, out var w))
                next[c] = w;
            else if (open.Contains(c) && before.TryGetValue(c, out var old) && old != LivePicker.WhyManual)
                next[c] = old;
            if (!open.Contains(c) && why.TryGetValue(c, out var entered))
                PointsLog.Write(site.ToString(), c, "entrou na vaga livre", $"{_config.AccountNames[account]}: {entered}" +
                    (LiveBalance(account, site, c) is double pts ? $" ({pts:0} pontos)" : ""));
        }
        _liveWhy[key] = next;
        return list;
    }

    /// <summary>
    /// Relê os saldos já (ao abrir o menu Lives e ao mudar a lista de canais), sem esperar os ~3 min. No máximo 1 releitura a
    /// cada ~15 s, para abrir e fechar o menu em rajada não disparar leituras em cima de leituras.
    /// </summary>
    private void RequestBalances()
    {
        if (_selfTest || _testLives is not null || _balancesBusy || !_balanceThrottle.Allow())
            return;
        _ = RefreshBalancesAsync();
    }

    /// <summary>
    /// A cada ~3 min: o saldo de cada canal da lista (no ar primeiro, e os fora do ar também: o ranking do menu Lives mostra os de maior saldo), em cada conta com lives ligadas, para a vaga livre
    /// saber para onde ir. Só lê (com o login de cada conta); os canais abertos já têm o saldo do resgate.
    /// </summary>
    private async Task RefreshBalancesAsync()
    {
        if (_balancesBusy)
            return;
        _balanceThrottle.Mark();
        _balancesBusy = true;
        try
        {
            for (int i = 0; i < Accounts; i++)
            {
                if (_lives[i] is not LivesWindow)
                    continue;
                var (twitchToken, device) = await ReadTwitchLoginAsync(i);
                if (twitchToken is not null)
                    foreach (var channel in _config.TwitchChannels.OrderBy(c => _twitchLive.GetValueOrDefault(c) == false).Take(20).ToList())
                    {
                        string read = await PointsRedeemer.TwitchReadAsync(TwitchReadApi, channel, twitchToken, device, null);
                        ChannelOffers.NoteJson(LiveSite.Twitch, channel, read);
                        if (Points(read) is double p)
                            _ptsCache[(i, LiveSite.Twitch, channel)] = p;
                    }
                var kickToken = await ReadKickTokenAsync(i);
                if (kickToken is not null)
                    foreach (var channel in _config.KickChannels.OrderBy(c => _kickLive.GetValueOrDefault(c) == false).Take(20).ToList())
                    {
                        // A lista de recompensas (o que o canal vende do jogo) só é relida de tempos em tempos; no resto, só o saldo.
                        int? kp = null;
                        if (ChannelOffers.NeedsRead(LiveSite.Kick, channel))
                        {
                            string read = await PointsRedeemer.KickReadAsync(KickReadApi, channel, kickToken, null);
                            ChannelOffers.NoteJson(LiveSite.Kick, channel, read);
                            kp = Points(read) is double d ? (int)d : null;
                        }
                        kp ??= (await PointsLog.KickBalanceAsync(channel, kickToken)).Points;
                        if (kp is int known)
                            _ptsCache[(i, LiveSite.Kick, channel)] = known;
                    }
            }
        }
        catch (Exception ex)
        {
            PointsLog.Write("-", "-", "saldos das listas: erro", ex.GetType().Name);
        }
        finally
        {
            _balancesBusy = false;
        }
        // Saldos novos: reavalia as vagas (o saldo pode ter chegado depois de a vaga ser preenchida, e a troca só vale com margem).
        if (!_selfTest && _testLives is null)
            ApplyLives();
    }

    private static double? Points(string json)
    {
        try
        {
            using var doc = System.Text.Json.JsonDocument.Parse(json);
            return doc.RootElement.TryGetProperty("points", out var p) && p.TryGetDouble(out double v) ? v : null;
        }
        catch (System.Text.Json.JsonException)
        {
            return null;
        }
    }

    /// <summary>
    /// Diagnóstico: a cada ~5 min (e 20 s depois de abrir), o saldo de pontos de cada live da Twitch e da Kick abertas nas
    /// contas, no pontos-diag.log. Não resgata nada nem muda nada; só lê (com o login de cada conta).
    /// </summary>
    private async Task LogBalancesAsync()
    {
        if (_pointsLogBusy)
            return;
        _pointsLogBusy = true;
        try
        {
            for (int i = 0; i < Accounts; i++)
            {
                if (_lives[i] is not LivesWindow window)
                    continue;
                string account = _config.AccountNames[i];
                if (window.TwitchChannels.Any())
                {
                    var (token, device) = await ReadTwitchLoginAsync(i);
                    foreach (var channel in window.TwitchChannels.ToList())
                    {
                        if (token is null)
                        {
                            PointsLog.Write("Twitch", channel, "saldo", $"{account}: sem login");
                            continue;
                        }
                        string read = await PointsRedeemer.TwitchReadAsync(TwitchReadApi, channel, token, device, null);
                        PointsLog.Write("Twitch", channel, "saldo", $"{account}: {Balance(read)}");
                    }
                }
                if (window.KickChannels.Any())
                {
                    var token = await ReadKickTokenAsync(i);
                    foreach (var channel in window.KickChannels.ToList())
                    {
                        if (token is null)
                        {
                            PointsLog.Write("Kick", channel, "saldo", $"{account}: sem login");
                            continue;
                        }
                        var (points, info) = await PointsLog.KickBalanceAsync(channel, token);
                        PointsLog.Write("Kick", channel, "saldo", $"{account}: {(points is int p ? p.ToString() : "?")} ({info})");
                    }
                }
            }
            // Controle: um canal de cada site que o deck NÃO está assistindo; se o saldo dele subir, o ganho vem de outro lugar.
            if (_lives[0] is LivesWindow w0)
            {
                var tk = await ReadKickTokenAsync(0);
                if (_config.KickChannels.FirstOrDefault(c => !w0.KickChannels.Contains(c)) is string kc && tk is not null)
                {
                    var (points, info) = await PointsLog.KickBalanceAsync(kc, tk);
                    PointsLog.Write("Kick", kc, "saldo CONTROLE (não assistido)", $"{(points is int p ? p.ToString() : "?")} ({info})");
                }
                var (tt, dev) = await ReadTwitchLoginAsync(0);
                if (_config.TwitchChannels.FirstOrDefault(c => !w0.TwitchChannels.Contains(c)) is string twc && tt is not null)
                    PointsLog.Write("Twitch", twc, "saldo CONTROLE (não assistido)", Balance(await PointsRedeemer.TwitchReadAsync(TwitchReadApi, twc, tt, dev, null)));
            }
        }
        catch (Exception ex)
        {
            PointsLog.Write("-", "-", "saldo: erro", ex.GetType().Name);
        }
        finally
        {
            _pointsLogBusy = false;
        }
    }

    // O saldo do JSON de TwitchReadAsync (só o número ou o motivo, nada mais).
    private static string Balance(string json)
    {
        try
        {
            using var doc = System.Text.Json.JsonDocument.Parse(json);
            if (doc.RootElement.TryGetProperty("points", out var p))
                return p.GetRawText();
            return "? (" + (doc.RootElement.TryGetProperty("error", out var e) ? e.GetString() : "sem resposta") + ")";
        }
        catch (System.Text.Json.JsonException)
        {
            return "? (resposta estranha)";
        }
    }
}
