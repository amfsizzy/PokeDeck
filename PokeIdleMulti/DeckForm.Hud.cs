using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace PokeIdleMulti;

/// <summary>
/// A HUD do PokeDeck (etapa 5): a barra de cima, o rodapé e os menus (Lives, Auto Market, PvP, Economia) numa página
/// HTML/CSS leve (hud.html, embutida no exe) dentro de um WebView2 que cobre a janela, recortado (Region) para só
/// existir onde há barra, rodapé, menu aberto ou aviso: o resto é dos quadros dos jogos. O deck empurra o estado
/// inteiro para a página uma vez por segundo (só se mudou) e a página devolve ações, que viram as mesmas chamadas
/// que os menus de antes faziam. Com <c>--barra-antiga</c> volta a barra do PokeMulti (para comparar a memória).
/// </summary>
internal sealed partial class DeckForm
{
    private static readonly JsonSerializerOptions HudJson = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
    };

    private bool _useHud = !Environment.GetCommandLineArgs().Contains("--barra-antiga");
    private WebView2? _hud;
    private bool _hudReady;
    private string _hudLast = "";
    private int _current;
    private bool _hudMenuOpen;
    private readonly List<(Rectangle Box, string Kind)> _hudRects = new();
    private int _barCss = 40, _footCss = 34;
    private readonly System.Windows.Forms.Timer _hudOutside = new() { Interval = 60 };
    private bool? _sniperOn;
    private Dictionary<string, JsonElement>? _sniperCfg;
    private DateTime _sniperAt;
    private readonly RestockStatus?[] _restockLast = new RestockStatus?[Accounts];
    private readonly BonusSummary?[] _bonusLast = new BonusSummary?[Accounts];
    private string? _cpuText;
    /// <summary>O jogo de cada conta na última medição: memória, CPU (núcleos) e quando o processo abriu (a sessão).</summary>
    private (long Bytes, double Cores, DateTime? Since)[] _acctUse = new (long, double, DateTime?)[Accounts];
    private readonly Dictionary<string, string> _rewardNames = new() { ["xp"] = "xp", ["cap"] = "cap", ["shiny"] = "shiny" };

    private double Scale => DeviceDpi / 96.0;
    private int BarPx => _useHud ? (int)Math.Round(_barCss * Scale) : 0;
    private int FootPx => _useHud && !_fullscreen ? (int)Math.Round(_footCss * Scale) : 0;

    /// <summary>Cria o WebView2 da HUD (perfil próprio, em memória) e carrega a página.</summary>
    private async Task InitHudAsync()
    {
        if (!_useHud || _env is null)
            return;
        try
        {
            _hud = new WebView2 { DefaultBackgroundColor = Theme.Bar, Bounds = ClientRectangle, TabStop = false };
            Controls.Add(_hud);
            _hud.BringToFront();
            var options = _env.CreateCoreWebView2ControllerOptions();
            options.ProfileName = "PokeDeckHud";
            options.IsInPrivateModeEnabled = true;
            await _hud.EnsureCoreWebView2Async(_env, options);
            var core = _hud.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            // As DevTools só existem com a porta de teste ACEITA: AppPaths.CdpPort só fica maior que zero com --data-dir fora da pasta de dados real.
            core.Settings.AreDevToolsEnabled = AppPaths.CdpPort > 0;
            // A HUD é a página embutida (NavigateToString, endereço data:). Só ela fala com o deck, e ela nunca sai para outro endereço
            // nem abre janela: link, redirecionamento ou script que tente isso é cancelado.
            core.WebMessageReceived += (_, e) =>
            {
                if (HudEhEmbutida(e.Source))
                    OnHudMessage(e.WebMessageAsJson);
            };
            core.NavigationStarting += (_, e) =>
            {
                if (!HudEhEmbutida(e.Uri))
                    e.Cancel = true;
            };
            core.NewWindowRequested += (_, e) => e.Handled = true;
            core.NavigationCompleted += (_, _) => { };
            // Sem recorte ainda (a página não disse onde está): só a barra e o rodapé, que ela sempre tem.
            SetHudRects(new List<(Rectangle, string)>
            {
                (new Rectangle(0, 0, ClientSize.Width, BarPx), "bar"),
                (new Rectangle(0, Math.Max(0, ClientSize.Height - FootPx), ClientSize.Width, FootPx), "foot"),
            });
            core.NavigateToString(HudHtml());
            _hudOutside.Tick += (_, _) => CheckHudOutside();
            Resize += (_, _) => FitHud();
            _hud.GotFocus += (_, _) => { };
        }
        catch (Exception ex)
        {
            Diag.Write("a HUD não abriu, voltando à barra antiga: " + ex);
            if (_hud is not null)
            {
                Controls.Remove(_hud);
                _hud.Dispose();
                _hud = null;
            }
            _useHud = false;
            Padding = Padding.Empty;
            Controls.Add(_status);
            Controls.Add(_bar);
            ArrangePanes();
        }
    }


    private static bool HudEhEmbutida(string? uri) =>
        uri is not null && (uri.StartsWith("data:", StringComparison.OrdinalIgnoreCase) || uri.Equals("about:blank", StringComparison.OrdinalIgnoreCase));

    private static string HudHtml()
    {
        using var stream = typeof(DeckForm).Assembly.GetManifestResourceStream("hud.html")!;
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }

    private void FitHud()
    {
        if (_hud is null)
            return;
        _hud.Bounds = ClientRectangle;
        // O recorte é em pixels do aparelho: a página manda em pixels CSS, e o tamanho da janela mudou.
        RequestHudRects();
        ArrangePanes();
    }

    private void RequestHudRects() => PostHud(new { t = "rects" });

    /// <summary>Recorta o WebView2 da HUD: só barra, rodapé, menu aberto e aviso existem (e recebem o mouse).</summary>
    private void SetHudRects(List<(Rectangle Box, string Kind)> rects)
    {
        if (_hud is null)
            return;
        _hudRects.Clear();
        _hudRects.AddRange(rects);
        using var path = new System.Drawing.Drawing2D.GraphicsPath(System.Drawing.Drawing2D.FillMode.Winding);
        foreach (var (box, kind) in rects)
        {
            if (box.Width <= 0 || box.Height <= 0)
                continue;
            // Menus e avisos têm cantos arredondados (12 e 10 px CSS): o recorte segue eles, senão os cantos mostram o
            // fundo da página (a "sombra quadrada"). Barra e rodapé seguem retos.
            int radius = kind switch { "menu" => 12, "toast" => 10, _ => 0 };
            int d = Math.Min((int)Math.Round(radius * Scale) * 2, Math.Min(box.Width, box.Height));
            if (d <= 1)
            {
                path.AddRectangle(box);
                continue;
            }
            path.StartFigure();
            path.AddArc(box.Left, box.Top, d, d, 180, 90);
            path.AddArc(box.Right - d, box.Top, d, d, 270, 90);
            path.AddArc(box.Right - d, box.Bottom - d, d, d, 0, 90);
            path.AddArc(box.Left, box.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
        }
        var old = _hud.Region;
        _hud.Region = new Region(path);
        old?.Dispose();
        int bar = rects.Where(r => r.Kind == "bar").Select(r => r.Box.Bottom).DefaultIfEmpty(BarPx).Max();
        int foot = rects.Where(r => r.Kind == "foot").Select(r => ClientSize.Height - r.Box.Top).DefaultIfEmpty(0).Max();
        if (rects.Any(r => r.Kind == "bar"))
            _barCss = (int)Math.Round(bar / Scale);
        if (rects.Any(r => r.Kind == "foot"))
            _footCss = (int)Math.Round(foot / Scale);
        ArrangePanes();
    }

    /// <summary>Com um menu aberto, um clique (qualquer botão do mouse) fora da HUD fecha ele (os jogos não avisam a página).</summary>
    private void CheckHudOutside()
    {
        if (!_hudMenuOpen || _hud is null)
            return;
        if ((Control.MouseButtons & (MouseButtons.Left | MouseButtons.Right | MouseButtons.Middle)) == 0)
            return;
        var p = PointToClient(Cursor.Position);
        if (_hudRects.Any(r => r.Box.Contains(p)))
            return;
        _hudMenuOpen = false;
        _hudOutside.Stop();
        PostHud(new { t = "close" });
    }

    /// <summary>Fecha o menu aberto da HUD (clique fora, dentro de um jogo).</summary>
    private void CloseHudMenu()
    {
        if (!_hudMenuOpen)
            return;
        _hudMenuOpen = false;
        _hudOutside.Stop();
        PostHud(new { t = "close" });
    }

    private void PostHud(object message)
    {
        if (_hud?.CoreWebView2 is null || !_hudReady && message is not { })
            return;
        try
        {
            _hud.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(message, HudJson));
        }
        catch (Exception e) when (e is InvalidOperationException or ObjectDisposedException or System.Runtime.InteropServices.COMException)
        {
            // O deck está fechando.
        }
    }

    /// <summary>Um aviso rápido na HUD (ela some sozinha).</summary>
    private void HudToast(string text) => PostHud(new { t = "toast", text });

    // ---------- Estado empurrado para a página ----------

    /// <summary>Manda o estado para a página; só se mudou desde a última vez (ou com <paramref name="force"/>).</summary>
    private void PushHud(bool force = false)
    {
        // Na bandeja ou minimizado ninguém vê a barra: não monta o estado (ao voltar, a próxima batida compara e manda o que mudou).
        if (_hud?.CoreWebView2 is null || !_hudReady || _inTray || (!force && WindowState == FormWindowState.Minimized))
            return;
        string json;
        try
        {
            json = JsonSerializer.Serialize(new { t = "state", s = BuildHudState() }, HudJson);
        }
        catch (Exception e)
        {
            Diag.Write("estado da HUD: " + e.Message);
            return;
        }
        if (!force && json == _hudLast)
            return;
        _hudLast = json;
        try
        {
            _hud.CoreWebView2.PostWebMessageAsJson(json);
        }
        catch (Exception e) when (e is InvalidOperationException or ObjectDisposedException or System.Runtime.InteropServices.COMException)
        {
        }
    }

    private static string Tone(PaneStatus status) => status switch { PaneStatus.Ok => "ok", PaneStatus.Loading => "warn", PaneStatus.Failed => "bad", _ => "" };

    private static string RewardKey(KickReward? reward) => reward switch
    {
        KickReward.Xp => "xp", KickReward.Capture => "cap", KickReward.Lure => "shiny", _ => "",
    };

    private static KickReward? RewardOf(string? key) => key switch
    {
        "xp" => KickReward.Xp, "cap" => KickReward.Capture, "shiny" => KickReward.Lure, _ => null,
    };

    private object BuildHudState()
    {
        _config.EnsureEconomy();
        var accounts = Enumerable.Range(0, Accounts).Select(i =>
        {
            var pane = _panes[i];
            var status = _restockLast[i];
            return new
            {
                name = _config.AccountNames[i],
                off = pane.Off,
                status = pane.Tomada.Ativa ? "warn" : Tone(pane.Status),
                ultra = _config.UltraBy![i],
                anim = _config.ReduceMotionBy![i],
                fps = _config.GameFpsBy![i],
                sprites = _config.SpriteMsBy![i],
                zoom = Math.Round(_config.Zoom[i], 2),
                adblock = _config.AdBlockBy![i],
                pvp = _config.Pvp[i] || pane.PvpGame,
                pvpScreen = PvpScreens.Normalized(_config.PvpScreen[i]),
                pvpSpeed = PvpScreens.NormalizedSpeed(_config.PvpSpeed[i]),
                pvpNote = PvpScreens.NoSceneNote(pane.PvpNoScene),
                pvpLine = "",
                restock = _config.Restock[i],
                restockLine = status is { Connected: true } ? $"ouro {Restock.N(status.Gold)}" : "",
                restockLog = status?.Log?.TakeLast(12).Reverse().ToList() ?? new List<string>(),
                autohunt = _config.AutoHunt[i],
                autohuntLine = _config.AutoHunt[i] ? (pane.AutoHuntLast?.Line ?? "ligando…") : "desligado",
                autohuntStop = _config.AutoHunt[i] && pane.AutoHuntLast?.Reason is not null,
                autohuntWhy = _config.AutoHunt[i] ? pane.AutoHuntLast?.Reason ?? "" : "",
            };
        }).ToList();

        var lives = Enumerable.Range(0, Accounts).Select(HudLives).ToList();
        var usage = Usage;
        long Sum(params string[] names) => usage.Where(p => names.Contains(p.Name)).Sum(p => p.Bytes);
        double mb(long bytes) => Math.Round(bytes / 1048576.0);
        double game = mb(Sum("jogo")), liveBytes = mb(Sum("Kick", "Twitch")), webGpu = mb(Sum("placa de vídeo")), webNav = mb(Sum("navegador e resto")), webBar = mb(Sum("deck")), web = webGpu + webNav + webBar;
        return new
        {
            layout = _config.Layout.ToString().ToLowerInvariant(),
            current = _current,
            focused = _config.Focused,
            fullscreen = _fullscreen,
            echo = _echo,
            simulador = _simulador is { Aberto: true },
            assist = _config.Assistente,
            usage = _config.UsageCount,
            avisoPrivacidade = _config.UsageCount && !_config.ContadorAvisado && Servidor.Configurado,
            medicao = _config.MedicaoEnvio,
            chest = _config.ClaimTwitchBonus,
            memoria = new { leve = _config.LeveFora, renovar = _config.RenovarParadas, mb = _config.RenovarMb, horas = _config.RenovarHoras },
            sniper = new { has = _hasSniper.Any(h => h), on = _sniperOn, cfg = _sniperCfg, busy = _rotomInstalling },
            accounts,
            lives,
            noite = BuildNoiteState(),
            versao = BuildVersaoState(),
            foot = new
            {
                ready = usage.Count > 0 && _cpuText is not null,
                cpu = _cpuText ?? "…",
                total = game + liveBytes + web,
                game,
                lives = liveBytes,
                web,
                webGpu,
                webNav,
                webBar,
                byAcct = _acctUse.Select((u, i) => new
                {
                    mb = u.Bytes > 0 ? mb(u.Bytes) : (double?)null,
                    cpu = u.Bytes > 0 ? Math.Round(u.Cores * 100 / Environment.ProcessorCount, 1) : (double?)null,
                    since = u.Since is DateTime s ? new DateTimeOffset(s).ToUnixTimeMilliseconds() : (long?)null,
                    parked = _panes[i].LoginParked,
                }).ToList(),
                liveCount = lives.Sum(l => l.slots.Count(s => s.ch is not null && s.st == "live")),
            },
        };
    }

    private sealed record HudSlot(string site, string? ch, string st, double? pts, double? cost, string rate, string? note, Dictionary<string, bool?> live, string? why = null);

    private HudLife HudLives(int i)
    {
        var window = _lives[i];
        bool on = _config.LivesAccounts.Contains(i + 1);
        var slots = new List<HudSlot>();
        foreach (var site in new[] { LiveSite.Twitch, LiveSite.Kick })
        {
            string code = site == LiveSite.Twitch ? "t" : "k";
            var map = site == LiveSite.Twitch ? _twitchLive : _kickLive;
            var redeemer = site == LiveSite.Twitch ? _redeemTwitch[i] : _redeemKick[i];
            int max = Math.Min(_config.Lives(site), _config.Channels(site).Count);
            int allowed = _config.Limits(site)[i].SlotsOf(max);
            var open = window is null ? new List<(string Channel, bool? Playing, int Reloads)>() : window.Playback(site).ToList();
            foreach (var (channel, playing, reloads) in open)
            {
                string balance = redeemer.Balance(channel);
                double? pts = null, cost = null;
                if (balance.Length > 0)
                {
                    var parts = balance.Split(' ')[0].Split('/');
                    if (double.TryParse(parts[0], out double p))
                        pts = p;
                    if (parts.Length > 1 && double.TryParse(parts[1], out double c))
                        cost = c;
                }
                string st = redeemer.Stopped is not null ? "stop" : map.TryGetValue(channel, out bool? isLive) && isLive == false ? "off" : "live";
                string text = redeemer.Text(channel);
                slots.Add(new HudSlot(code, channel, st, pts, cost, text + (playing == false ? " · parada" : "") + (reloads > 0 ? $" · ⟳{reloads}" : ""),
                    null, _config.Channels(site).ToDictionary(c => c, c => map.TryGetValue(c, out bool? v) ? v : null),
                    _liveWhy.GetValueOrDefault((i, site))?.GetValueOrDefault(channel)));
            }
            for (int k = open.Count; k < allowed; k++)
                slots.Add(new HudSlot(code, null, "off", null, null, "", on ? (map.Count == 0 ? "conferindo quem está no ar…" : "nenhuma live da lista no ar") : "lives desligadas",
                    new Dictionary<string, bool?>()));
        }
        var summary = window is null ? "" : (slots.Count(s => s.ch is not null) is var nCh && nCh == 1 ? "1 canal" : $"{nCh} canais");
        var notes = window is null ? new List<HudNote>() : ShortNotes(LivesParts(i));
        if (_testLives is not null && i == 0)
        {
            slots = TestSlots();
            summary = (slots.Count(s => s.ch is not null) is var nCh2 && nCh2 == 1 ? "1 canal" : $"{nCh2} canais");
            on = true;
            // Os mesmos textos que a dona do projeto viu no aviso amarelo grande (entre na Twitch com os "cookies", Kick fechadas, carregando).
            notes = ShortNotes(new[]
            {
                "Twitch: entre na Twitch (Lives → Mostrar) [6 cookies da Twitch, sem auth-token do login]",
                "Kick fechadas no botão lives: biscoitao",
                "carregando…",
            });
        }
        return new HudLife(on, summary, slots, new Dictionary<string, List<string>>
        {
            ["t"] = _config.TwitchChannels.ToList(),
            ["k"] = _config.KickChannels.ToList(),
        }, HudGuard(i), RewardKey(_config.RedeemTwitch[i]) is { Length: > 0 } t ? t : null,
            RewardKey(_config.RedeemKick[i]) is { Length: > 0 } kk ? kk : null, _config.BonusGuard[i], notes,
            HudLog(i), HudChans(i),
            new[] { LiveSite.Twitch, LiveSite.Kick }.Sum(site => LivesShut(i, site).Count),
            new Dictionary<string, bool> { ["t"] = !OffRefused(i, LiveSite.Twitch), ["k"] = !OffRefused(i, LiveSite.Kick) },
            RedeemUndoKey(i, LiveSite.Twitch), RedeemUndoKey(i, LiveSite.Kick),
            new Dictionary<string, Dictionary<string, List<HudDur>>> { ["t"] = HudDurs(i, LiveSite.Twitch), ["k"] = HudDurs(i, LiveSite.Kick) },
            HudManualReads(i), _config.AutoHoursTwitch[i], _config.AutoHoursKick[i]);
    }

    // O registro de resgates só muda quando uma linha entra ou sai (RedeemLog.Version): as 12 últimas linhas da conta e o
    // último resgate por site são refeitos só então, não a cada segundo da barra.
    private readonly (int Ver, List<string> Log)?[] _hudLogCache = new (int, List<string>)?[Accounts];
    private readonly (int Ver, (DateTime At, int Cost, int Left)? Last)?[,] _hudLastCache = new (int, (DateTime, int, int)?)?[Accounts, 2];

    private List<string> HudLog(int i)
    {
        int ver = _redeemLog.Version;
        if (_hudLogCache[i] is { } hit && hit.Ver == ver)
            return hit.Log;
        var log = _redeemLog.LinesOf(i).Where(l => !l.Contains(": leitura do bônus de ")).TakeLast(12).Reverse().ToList();
        _hudLogCache[i] = (ver, log);
        return log;
    }

    private (DateTime At, int Cost, int Left)? HudLastRedeem(int i, LiveSite site)
    {
        int ver = _redeemLog.Version, k = site == LiveSite.Kick ? 1 : 0;
        if (_hudLastCache[i, k] is { } hit && hit.Ver == ver)
            return hit.Last;
        var last = BonusGuard.LastRedeem(_redeemLog.LinesOf(i), site);
        _hudLastCache[i, k] = (ver, last);
        return last;
    }

    /// <summary>As durações do bônus que cada canal listou na última leitura desta conta (para o seletor 1 h / 3 h / 5 h / 10 h).</summary>
    private Dictionary<string, List<HudDur>> HudDurs(int index, LiveSite site) =>
        _guard.SlotOf(index, site).Durations.ToDictionary(kv => kv.Key, kv => kv.Value.Select(d => new HudDur(d.H, d.Cost, d.Paused)).ToList(),
            StringComparer.OrdinalIgnoreCase);

    /// <summary>Um canal da lista da conta para o menu Lives: quem está no ar (null: não deu para saber), o saldo desta conta nele e se comprovadamente não vende nenhum bônus do jogo (nb).</summary>
    private sealed record HudChan(string ch, bool? up, double? pts, bool nb = false);

    /// <summary>Os canais da lista da conta, com o estado e o saldo, para a lista de escolha da vaga (Twitch e Kick).</summary>
    private Dictionary<string, List<HudChan>> HudChans(int i)
    {
        var result = new Dictionary<string, List<HudChan>>();
        foreach (var site in new[] { LiveSite.Twitch, LiveSite.Kick })
        {
            var map = site == LiveSite.Twitch ? _twitchLive : _kickLive;
            result[site == LiveSite.Twitch ? "t" : "k"] = _config.Channels(site)
                .Select(c => new HudChan(c, map.TryGetValue(c, out bool? v) ? v : null, LiveBalance(i, site, c), ChannelOffers.NoBonus(site, c))).ToList();
        }
        if (_testLives is not null && i == 0)
            foreach (var (site, fake) in _testLives)
                result[site == LiveSite.Twitch ? "t" : "k"] = fake.Channels
                    .Select(c => new HudChan(c, fake.Live.GetValueOrDefault(c), fake.Points.TryGetValue(c, out double v) ? v : null)).ToList();
        return result;
    }

    private sealed record HudLife(bool on, string summary, List<HudSlot> slots, Dictionary<string, List<string>> favs,
        HudGuardInfo guard, string? autoT, string? autoK, bool guardOn, List<HudNote> notes, List<string> log,
        Dictionary<string, List<HudChan>> chans, int shut, Dictionary<string, bool> offRedeem,
        string? undoT = null, string? undoK = null, Dictionary<string, Dictionary<string, List<HudDur>>>? durs = null,
        Dictionary<string, object>? mread = null, int autoHT = 1, int autoHK = 1);

    /// <summary>Uma duração do bônus que o canal lista (h = 1, 3, 5 ou 10), com o preço real e se está pausada.</summary>
    private sealed record HudDur(int h, int cost, bool paused);

    /// <summary>Um aviso curto do menu Lives (o texto fica numa linha; o detalhe vai na dica do mouse).</summary>
    private sealed record HudNote(string text, string tip);

    /// <summary>
    /// Os avisos do menu Lives enxutos: uma frase de poucas palavras cada (sem "[6 cookies…]" nem outro texto técnico), com o
    /// texto longo só na dica. Quem está no ar e quem está sendo conferido não é aviso.
    /// </summary>
    private static List<HudNote> ShortNotes(IEnumerable<string> parts)
    {
        var notes = new List<HudNote>();
        foreach (var raw in parts)
        {
            if (raw.StartsWith("Twitch no ar:") || raw.StartsWith("Kick no ar:") || raw.Contains("conferindo") || raw.Contains("nenhuma live da lista")
                || raw.StartsWith("player leve abriu"))
                continue;
            string tip = System.Text.RegularExpressions.Regex.Replace(raw, @"\s*\[[^\]]*\]", "");
            if (raw.StartsWith("Twitch fechadas") || raw.StartsWith("Kick fechadas"))
                tip += ". Foram trocados na lista roxa (ou fechados no botão lives): ficam de fora desta conta, mas as vagas seguem livres para outras lives. Para voltar, escolha o canal de novo na lista";
            string text =
                raw.StartsWith("Twitch: entre na Twitch") ? "Twitch: entre na conta"
                : raw.StartsWith("Twitch: todas fechadas") ? "Twitch: todas fechadas"
                : raw.StartsWith("Kick: todas fechadas") ? "Kick: todas fechadas"
                : raw.StartsWith("Twitch fechadas") ? "Twitch: " + Plural(raw[(raw.IndexOf(':') + 1)..].Split(',').Length)
                : raw.StartsWith("Kick fechadas") ? "Kick: " + Plural(raw[(raw.IndexOf(':') + 1)..].Split(',').Length)
                : raw.StartsWith("avisos da Twitch") ? "Twitch: avisos fora do ar"
                : raw.StartsWith("resgate da Twitch parado") ? "Twitch: resgate parado"
                : raw.StartsWith("pontos da Twitch: entre") ? "Twitch: entre na conta"
                : raw.StartsWith("resgate parado") ? "Kick: resgate parado"
                : raw.StartsWith("resgate: entre na Kick") ? "Kick: entre na conta"
                : raw.StartsWith("carregando") ? "Carregando…"
                : tip.Length > 34 ? tip[..33] + "…" : tip;
            if (!notes.Any(n => n.text == text))
                notes.Add(new HudNote(text, tip));
        }
        return notes;
    }

    // "fechadas" parecia que as lives da conta estavam fechadas e não ligavam; são só os canais trocados (ou fechados no
    // botão) que ficam de fora da vaga. As vagas continuam abertas.
    private static string Plural(int n) => n == 1 ? "1 canal de fora" : n + " canais de fora";

    private sealed record HudGuardInfo(string[] t, string[] k, string lt, string lk);

    private HudGuardInfo HudGuard(int i)
    {
        string[] Line(LiveSite site, BonusSite? info)
        {
            var reward = site == LiveSite.Kick ? _config.RedeemKick[i] : _config.RedeemTwitch[i];
            if (info is null)
                return reward is null ? new[] { "warn", "Sem bônus escolhido (resgate automático desligado)." } : new[] { "warn", "Esperando ler o bônus no jogo…" };
            if (!info.Linked)
                return new[] { "bad", "Conta não vinculada a este site no jogo." };
            if (reward is not KickReward r)
            {
                // Sem bônus escolhido o tempo dos bônus ativos continua aparecendo; só a guarda e o resgate pedem escolha.
                string active = BonusGuard.ActiveText(info);
                return active.Length > 0 ? new[] { "ok", active + " (resgate automático desligado)." }
                    : new[] { "warn", "Sem bônus ativo; resgate automático desligado." };
            }
            // Um resgate recente manda na linha até o jogo confirmar (ou o prazo passar): nunca "vencido" no meio disso.
            var status = BonusStatus(i, site, info);
            if (status.Phase != RedeemPhase.None)
                return new[] { status.Phase == RedeemPhase.Confirmed ? "ok" : status.Phase == RedeemPhase.Confirming ? "warn" : "bad", status.Text };
            // Trocou o bônus escolhido: "lendo..." até uma leitura do jogo feita depois da troca.
            if (_bonusView.Pending(i, site, info, BonusGuard.Kind(r)))
                return new[] { "warn", $"{BonusGuard.KindName(r)}: lendo..." };
            int left = info.Left.GetValueOrDefault(BonusGuard.Kind(r));
            return left > 0 ? new[] { left < 1800 ? "warn" : "ok", BonusGuard.ActiveText(info, BonusGuard.Kind(r)) + "." }
                : new[] { "bad", $"{BonusGuard.KindName(r)}: vencido." };
        }
        // Último resgate (hora, custo, sobra) e próxima checagem da guarda, por site (linhas do registro da conta).
        string Detail(LiveSite site)
        {
            var last = HudLastRedeem(i, site);
            var slot = _guard.SlotOf(i, site);
            var next = _bonusReadAt[i] == default ? (DateTime?)null : _bonusReadAt[i].AddSeconds(30);
            if (next is DateTime n && slot.HoldUntil > n)
                next = slot.HoldUntil;
            return BonusGuard.DetailText(last, _config.BonusGuard[i] ? next : null, DateTime.Now);
        }
        var summary = _bonusLast[i];
        return new HudGuardInfo(Line(LiveSite.Twitch, summary?.Twitch), Line(LiveSite.Kick, summary?.Kick), Detail(LiveSite.Twitch), Detail(LiveSite.Kick));
    }

    // ---------- Mensagens da página ----------

    private void OnHudMessage(string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            var m = doc.RootElement;
            string act = m.GetProperty("a").GetString() ?? "";
            int I() => m.GetProperty("i").GetInt32();
            List<int> T() => m.GetProperty("t").EnumerateArray().Select(x => x.GetInt32()).Where(x => x is >= 0 and < Accounts).ToList();
            switch (act)
            {
                case "ready":
                    _hudReady = true;
                    _abertura.BarraPronta(DateTime.Now);
                    PushHud(true);
                    break;
                case "rects":
                    {
                        double sc = Scale;
                        var list = m.GetProperty("r").EnumerateArray().Select(r => (
                            new Rectangle((int)Math.Floor(r[0].GetDouble() * sc), (int)Math.Floor(r[1].GetDouble() * sc),
                                (int)Math.Ceiling(r[2].GetDouble() * sc) + 1, (int)Math.Ceiling(r[3].GetDouble() * sc) + 1), r[4].GetString() ?? "")).ToList();
                        SetHudRects(list);
                        break;
                    }
                case "menu":
                    _hudMenuOpen = m.GetProperty("open").GetBoolean();
                    if (_hudMenuOpen && m.TryGetProperty("id", out var menuId) && menuId.ValueKind == JsonValueKind.String)
                        MemLog("menu " + menuId.GetString());
                    if (_hudMenuOpen)
                    {
                        _hud?.Focus();
                        _hudOutside.Start();
                    }
                    else
                    {
                        _hudOutside.Stop();
                    }
                    break;
                case "copyPix":
                    {
                        // Só os dois textos fixos do Pix; a página não manda texto nenhum para a área de transferência.
                        string what = m.GetProperty("w").GetString() ?? "";
                        string text = what == "key" ? PixCafe.Key : what == "payload" ? PixCafe.Payload : "";
                        if (text.Length == 0)
                            break;
                        try
                        {
                            Clipboard.SetText(text);
                            HudToast(what == "key" ? "Chave Pix copiada." : "Pix copia e cola copiado.");
                        }
                        catch (Exception ex) when (ex is System.Runtime.InteropServices.ExternalException or System.Threading.ThreadStateException)
                        {
                            HudToast("Não consegui copiar agora (a área de transferência está ocupada). Tente de novo.");
                        }
                        break;
                    }
                case "simulador":
                    ToggleSimulador();
                    break;
                case "fullscreen":
                    ToggleFullscreen();
                    break;
                case "reloadAcct":
                    if (_panes[I()] is { Off: false } reloadPane)
                        _ = reloadPane.ReloadCleanAsync();
                    break;
                case "newSession":
                    {
                        int idx = I();
                        BeginInvoke(async () =>
                        {
                            MarkUse(idx);
                            if (ContaOcupada(idx))
                            {
                                HudToast($"{_config.AccountNames[idx]}: tem um resgate ou ação em andamento. Tente de novo em instantes.");
                                return;
                            }
                            bool ok = await NovaSessaoAsync(idx, "manual");
                            HudToast(ok ? $"{_config.AccountNames[idx]}: sessão nova aberta (o login ficou)."
                                        : $"{_config.AccountNames[idx]}: nada a reiniciar (conta desligada ou login descarregado: use Entrar).");
                        });
                        break;
                    }
                case "layout":
                    SetLayout(m.GetProperty("v").GetString() switch { "columns" => DeckLayout.Columns, "focus" => DeckLayout.Focus, _ => DeckLayout.Grid });
                    break;
                case "select":
                    SelectAccount(I());
                    break;
                case "tabMenu":
                    ShowAccountMenu(I());
                    break;
                case "power":
                    _ = SetPaneOffAsync(I(), !m.GetProperty("on").GetBoolean());
                    break;
                case "eco":
                    // Clone: o JsonDocument da mensagem é liberado ao sair daqui; a rotina async lê o valor depois do 1º await (várias contas).
                    _ = SetEcoAsync(T(), m.GetProperty("k").GetString() ?? "", m.GetProperty("v").Clone());
                    break;
                case "restock":
                    foreach (var item in m.GetProperty("list").EnumerateArray())
                        ApplyRestockConfig(item.GetProperty("i").GetInt32(), item.GetProperty("cfg").GetRawText());
                    break;
                case "pvp":
                    foreach (int i in T())
                        _ = SetPvpAsync(i, m.GetProperty("on").GetBoolean());
                    break;
                case "pvpView":
                    foreach (int i in T())
                        _ = SetPvpViewAsync(i, m.GetProperty("screen").GetString() ?? PvpScreens.Off, m.GetProperty("speed").GetDouble());
                    break;
                case "sniper":
                    _sniperOn = m.GetProperty("on").GetBoolean();
                    _ = SetSniperAsync(null, _sniperOn.Value).ContinueWith(_ => _sniperAt = DateTime.MinValue);
                    break;
                case "sniperCfg":
                    _ = SetSniperConfigAsync(m.GetProperty("k").GetString() ?? "", m.GetProperty("v").Clone());
                    break;
                case "rotomInstall":
                    _ = InstallRotomAsync();
                    break;
                case "autohunt":
                    foreach (int i in T())
                        _ = SetAutoHuntAsync(i, m.GetProperty("on").GetBoolean());
                    break;
                case "testLives":
                    OnTestLives(m);
                    break;
                case "livesOn":
                    _ = SetLivesOnAsync(I(), m.GetProperty("on").GetBoolean());
                    break;
                case "liveSwap":
                    SwapLive(I(), m.GetProperty("site").GetString() == "k" ? LiveSite.Kick : LiveSite.Twitch,
                        m.GetProperty("from").GetString() ?? "", m.GetProperty("to").GetString() ?? "");
                    break;
                case "liveBack":
                    foreach (var site in new[] { LiveSite.Twitch, LiveSite.Kick })
                        if (_config.Limits(site)[I()].Limited)
                            ReopenLive(I(), site, null);
                    PushHud();
                    break;
                case "liveResume":
                    if (I() is < 0 or >= Accounts) break;
                    (m.GetProperty("site").GetString() == "k" ? _redeemKick : _redeemTwitch)[I()].Restart();
                    PushHud();
                    break;
                case "liveClose":
                    CloseLive(I(), m.GetProperty("site").GetString() == "k" ? LiveSite.Kick : LiveSite.Twitch, m.GetProperty("ch").GetString());
                    break;
                case "redeem":
                    _ = RedeemNowAsync(I(), m.GetProperty("site").GetString() == "k" ? LiveSite.Kick : LiveSite.Twitch,
                        m.GetProperty("ch").GetString() ?? "", RewardOf(m.GetProperty("kind").GetString()));
                    break;
                case "redeemAt":
                    _ = RedeemAtAsync(I(), m.GetProperty("site").GetString() == "k" ? LiveSite.Kick : LiveSite.Twitch,
                        m.GetProperty("ch").GetString() ?? "",
                        m.TryGetProperty("kind", out var redeemKindJson) && redeemKindJson.ValueKind == JsonValueKind.String ? RewardOf(redeemKindJson.GetString()) : null,
                        m.TryGetProperty("h", out var redeemHoursJson) && redeemHoursJson.ValueKind == JsonValueKind.Number
                        && redeemHoursJson.TryGetInt32(out int redeemHours) && redeemHours is 1 or 3 or 5 or 10 ? redeemHours : null);
                    break;
                case "readBonus":
                    _ = ReadBonusAsync(I(), m.GetProperty("site").GetString() == "k" ? LiveSite.Kick : LiveSite.Twitch,
                        m.GetProperty("ch").GetString() ?? "", RewardOf(m.GetProperty("kind").GetString()));
                    break;
                case "autoRedeem":
                    {
                        var reward = m.GetProperty("v").ValueKind == JsonValueKind.String ? RewardOf(m.GetProperty("v").GetString()) : null;
                        SetRedeem(I(), m.GetProperty("site").GetString() == "k" ? LiveSite.Kick : LiveSite.Twitch, reward,
                            reward is null ? "você escolheu Não no menu Lives" : "menu Lives");
                        foreach (var redeemer in _redeemKick.Concat(_redeemTwitch))
                            redeemer.Restart();
                        _guard.Restart();
                        SaveConfig();
                        // Releitura do jogo já (1 a cada ~5 s) e "lendo..." na linha até ela chegar.
                        _bonusView.Changed(I(), m.GetProperty("site").GetString() == "k" ? LiveSite.Kick : LiveSite.Twitch);
                        _ = RequestBonusReadAsync(I());
                        PushHud();
                        break;
                    }
                case "autoHours":
                    {
                        // A duração (1, 3, 5 ou 10 h) que o resgate automático pede nesta conta e neste site; vale na próxima conferência.
                        int hours = m.TryGetProperty("h", out var ah) && ah.TryGetInt32(out int hv) && hv is 1 or 3 or 5 or 10 ? hv : 1;
                        bool kick = m.GetProperty("site").GetString() == "k";
                        (kick ? _config.AutoHoursKick : _config.AutoHoursTwitch)[I()] = hours;
                        (kick ? _redeemKick : _redeemTwitch)[I()].AutoHours = hours;
                        _redeemLog.Add(I(), _config.AccountNames[I()], kick ? LiveSite.Kick : LiveSite.Twitch, $"resgate automático: duração {hours} h (menu Lives)");
                        SaveConfig();
                        PushHud();
                        break;
                    }
                case "guard":
                    _config.BonusGuard[I()] = m.GetProperty("on").GetBoolean();
                    _guard.Restart();
                    SaveConfig();
                    break;
                case "chest":
                    _config.ClaimTwitchBonus = m.GetProperty("on").GetBoolean();
                    SaveConfig();
                    break;
                case "mem":
                    {
                        bool on = m.GetProperty("on").GetBoolean();
                        if (m.GetProperty("k").GetString() == "leve")
                            _config.LeveFora = on;
                        else
                            _config.RenovarParadas = on;
                        SaveConfig();
                        MemLog($"Economia: {(m.GetProperty("k").GetString() == "leve" ? "voltar ao leve" : "renovar contas paradas")} {(on ? "ligado" : "desligado")}");
                        break;
                    }
                case "chats":
                    ShowLives();
                    break;
                case "echo":
                    SetEcho(m.GetProperty("on").GetBoolean());
                    break;
                case "assist":
                    _ = SetAssistenteAsync(m.GetProperty("on").GetBoolean());
                    break;
                case "usage":
                    // Contador anônimo: desligar não envia mais nada; ligar de novo volta a contar (1 aviso por dia).
                    _config.UsageCount = m.GetProperty("on").GetBoolean();
                    SaveConfig();
                    break;
                case "medicao":
                    // Medições para calibrar o simulador: opt-in separado do contador. Ligar gera o id de medição; desligar apaga tudo o que ficou local.
                    if (m.GetProperty("on").GetBoolean())
                    {
                        _config.MedicaoEnvio = true;
                        MedicaoEnvio.GarantirId(_config);
                    }
                    else
                        MedicaoEnvio.Desligar(_config, Assistente.Folder);
                    SaveConfig();
                    PushHud(true);
                    if (_config.MedicaoEnvio)
                        _ = EnviarMedicoesAsync();
                    break;
                case "info:assist":
                case "info:usage":
                case "info:medicao":
                    BeginInvoke(() =>
                    {
                        var info = InfoEnvios.Descrever(act[5..], _config, _config.Assistente, Assistente.Folder);
                        MedicaoPrevia.Show(this, info.Titulo, info.Dupla);
                    });
                    break;
                case "more:relato":
                    BeginInvoke(async () => await ShowRelatoAsync());
                    break;
                case "verCheck":
                    _ = ProcurarVersaoAsync(true);
                    break;
                case "verUpdate":
                    BeginInvoke(async () => await AtualizarVersaoAsync());
                    break;
                case "verBack":
                    BeginInvoke(VoltarVersao);
                    break;
                case "privClose":
                    // D4: a pessoa fechou o aviso de privacidade; só agora o primeiro ping pode sair.
                    _config.ContadorAvisado = true;
                    SaveConfig();
                    PushHud(true);
                    break;
                case "verSeen":
                    _verAviso = false;
                    PushHud(true);
                    break;
                case "more:extensions":
                    BeginInvoke(OpenExtensions);
                    break;
                case "more:fullscreen":
                    ToggleFullscreen();
                    break;
                case "more:channels":
                    BeginInvoke(async () => await EditChannelsAsync());
                    break;
                case "more:import":
                    BeginInvoke(() =>
                    {
                        if (ImportAccount())
                            SaveConfig();
                    });
                    break;
                case "more:diag":
                    BeginInvoke(async () => await CreateDiagnosticAsync());
                    break;
                case "noiteSeen":
                    _noite.Add("visto");
                    _noiteState = null;
                    PushHud(true);
                    break;
                case "more:noite":
                    BeginInvoke(() => ShowNoite());
                    break;
                case "more:askclose":
                    // Voltar a perguntar ao fechar: o X volta a abrir a pergunta (TrayClose vazio = perguntar sempre).
                    _config.TrayClose = "";
                    SaveConfig();
                    _noiteState = null;
                    PushHud(true);
                    break;
                case "more:about":
                    BeginInvoke(() => DeckBox.Show(this,
                        "PokeDeck\nVárias contas do pokeidle.io numa janela só.\n\nBaseado no PokeIdle Multi de Artur Bruno (MIT)\n" +
                        "Copyright (c) 2026 Artur Bruno. Veja o LICENSE e o NOTICE.md.", "Sobre o PokeDeck"));
                    break;
            }
        }
        catch (Exception ex)
        {
            Diag.Write("ação da HUD: " + ex.Message + " :: " + json);
        }
        BeginInvoke(() => PushHud());
    }

    /// <summary>Escolhe a conta da aba do topo: só decide qual conta os menus mostram (e, no layout ampliado, qual aparece).</summary>
    private void SelectAccount(int index)
    {
        _current = Math.Clamp(index, 0, Accounts - 1);
        MarkUse(_current);
        if (_config.Layout == DeckLayout.Focus && _config.Focused != _current)
            FocusPane(_current);
        MarkSelected();
    }

    private void MarkSelected()
    {
        foreach (var pane in _panes)
        {
            pane.Selected = pane.Index == _current;
            pane.Tag = pane.Off ? "desligada" : _config.UltraBy![pane.Index] ? "ULTRA" : pane.Index == _current ? "jogando" : "";
            pane.RefreshHeader();
        }
    }

    // ---------- Economia por conta ----------

    /// <summary>Aplica uma opção de economia (ULTRA, animações, quadros, sprites, zoom, anúncios) em cada conta marcada.</summary>
    private async Task SetEcoAsync(List<int> accounts, string kind, JsonElement value)
    {
        _config.EnsureEconomy();
        var failed = new List<string>();
        foreach (int i in accounts)
        {
            var pane = _panes[i];
            switch (kind)
            {
                case "ultra":
                    {
                        bool on = value.GetBoolean();
                        _config.UltraBy![i] = on;
                        pane.Ultra = on;
                        if (!pane.Off && !await pane.SetUltraAsync(on))
                            failed.Add(pane.AccountName);
                        break;
                    }
                case "anim":
                    _config.ReduceMotionBy![i] = pane.ReduceMotion = value.GetBoolean();
                    await pane.ApplyReduceMotionAsync();
                    break;
                case "fps":
                    _config.GameFpsBy![i] = pane.GameFps = Math.Clamp(value.GetInt32(), 5, 60);
                    await pane.ApplyGameFpsAsync();
                    break;
                case "sprites":
                    _config.SpriteMsBy![i] = pane.SpriteMs = Math.Clamp(value.GetInt32(), 220, 10000);
                    await pane.ApplyGameFpsAsync();
                    break;
                case "zoom":
                    {
                        double zoom = Math.Round(Math.Clamp(value.GetDouble(), 0.25, 3), 2);
                        _config.Zoom[i] = zoom;
                        if (Math.Abs(pane.WebView.ZoomFactor - zoom) > 0.001)
                            pane.WebView.ZoomFactor = zoom;
                        break;
                    }
                case "adblock":
                    _config.AdBlockBy![i] = value.GetBoolean();
                    if (_lives[i] is LivesWindow window)
                        window.BlockAds = value.GetBoolean();
                    break;
            }
        }
        SaveConfig();
        MarkSelected();
        if (failed.Count > 0)
            HudToast($"Não consegui mudar o ULTRA em {string.Join(", ", failed)}: recarregue a conta (⟳) e tente de novo.");
        PushHud();
    }

    // ---------- Auto Market, lives e Rotom ----------

    private void ApplyRestockConfig(int index, string json)
    {
        var config = JsonSerializer.Deserialize<RestockConfig>(json, HudJson);
        if (config is null)
            return;
        config.Normalized();
        _config.Restock[index] = config;
        _panes[index].RestockConfig = config;
        SaveConfig();
        _ = ApplyRestockAsync(index);
    }

    private async Task SetLivesOnAsync(int index, bool on)
    {
        if (_config.LivesAccounts.Contains(index + 1) != on)
            await ToggleLivesAsync(index);
        PushHud();
    }

    /// <summary>
    /// Troca, só nesta conta, a live de <paramref name="from"/> por <paramref name="to"/>: fecha a que saiu, abre a que entrou
    /// e fecha (nesta conta) as que estão na frente de <paramref name="to"/> na lista e roubariam a vaga dela.
    /// </summary>
    private void SwapLive(int index, LiveSite site, string from, string to)
    {
        if (from == to || to.Length == 0)
            return;
        var limit = _config.Limits(site)[index];
        var list = _config.Channels(site);
        limit.Closed.Remove(to);
        // Trocar na mão NÃO põe o canal que saiu na lista "de fora" (era permanente e acabava com os de maior saldo): ele só
        // não volta sozinho para a vaga por um tempo curto, ou até a pessoa escolhê-lo de novo.
        // Se ela escolhe de novo um canal que tinha tirado, ele é liberado na hora (Swap solta o que entra).
        _swapGuard.Swap(index, site, from, to);
        // A escolha da pessoa vence a proteção de 10 min das trocas automáticas: a vaga é reavaliada na hora.
        _swapGuard.ClearProtect(index, site);
        // Etapa 6: a escolha da dona do projeto fica enquanto o canal estiver no ar (a regra do maior saldo só preenche vaga livre).
        if (!_manualLive.TryGetValue((index, site), out var manual))
            _manualLive[(index, site)] = manual = new HashSet<string>();
        manual.Remove(from);
        manual.Add(to);
        SaveConfig();
        ApplyLives();
        _panes[index].Note(from.Length > 0 ? $"{site}: troquei {from} por {to}" : $"{site}: abri {to}");
    }

    /// <summary>Resgate manual de um bônus com os pontos de um canal aberto (o mesmo pedido do resgate automático).</summary>
    private async Task RedeemNowAsync(int index, LiveSite site, string channel, KickReward? reward)
    {
        // O botão do canal aberto usa o mesmo caminho do "resgatar aqui": mesmo script, sem os portões automáticos (1 por
        // hora, 3 min), e o resultado real (resgatou, recusou, motivo) volta como aviso e vai para o registro.
        if (reward is not KickReward kind || channel.Length == 0)
            return;
        await RedeemAtAsync(index, site, channel, kind);
    }

    // Por conta e site: o site recusou resgatar com o canal offline; o "resgatar aqui" some daquele site (só no ar).
    // A recusa vale por 1 h (o streamer pode voltar ao ar); depois o botão volta e o site responde de novo.
    private readonly Dictionary<(int, LiveSite), DateTime> _offRefused = new();
    internal static readonly TimeSpan OffRefusedFor = TimeSpan.FromHours(1);
    internal Func<DateTime> RedeemClock = () => DateTime.Now;

    private bool OffRefused(int index, LiveSite site)
    {
        if (!_offRefused.TryGetValue((index, site), out var since))
            return false;
        if (RedeemClock() - since < OffRefusedFor)
            return true;
        _offRefused.Remove((index, site));
        return false;
    }

    /// <summary>"8 h 12 min" do bônus no jogo agora (última leitura), ou "" sem leitura.</summary>
    private string BonusNow(int index, LiveSite site, KickReward kind)
    {
        var info = _bonusLast[index] is { } s ? (site == LiveSite.Kick ? s.Kick : s.Twitch) : null;
        if (info is not { Linked: true })
            return "";
        // Sem leitura que comprove (acabou de trocar o tipo), não diz que está sem bônus.
        if (_bonusView.Pending(index, site, info, BonusGuard.Kind(kind)))
            return "lendo...";
        int left = info.Left.GetValueOrDefault(BonusGuard.Kind(kind));
        return left > 0 ? BonusGuard.Time(left) : "sem bônus ativo";
    }

    /// <summary>
    /// "Resgatar aqui" do ranking de saldos: resgata o bônus escolhido da conta (Auto-resgate) com os pontos de um canal da
    /// lista, no ar ou não, pelo mesmo caminho da guarda do bônus (página escondida do canal, mesmo script, mesmo registro).
    /// Só resgata com saldo >= custo; o resultado real (resgatou, recusou, não respondeu) volta como aviso.
    /// </summary>
    private async Task RedeemAtAsync(int index, LiveSite site, string channel, KickReward? chosen = null, int? hours = null)
    {
        // O resgate manual NÃO depende do Auto-resgate: o bônus vem do pedido (a pessoa escolheu XP, Cap. ou Shiny). Só sem
        // bônus nenhum no pedido ele cai no do Auto-resgate (chamadas antigas).
        var reward = chosen ?? (site == LiveSite.Kick ? _config.RedeemKick[index] : _config.RedeemTwitch[index]);
        var redeemer = site == LiveSite.Kick ? _redeemKick[index] : _redeemTwitch[index];
        var slot = _guard.SlotOf(index, site);
        if (_env is null || reward is not KickReward r || channel.Length == 0 || _panes[index].Off)
        {
            HudToast("Escolha o bônus (XP, Cap. ou Shiny) para resgatar.");
            return;
        }
        string kind = BonusGuard.KindName(r);
        int hoursKey = hours ?? 1;
        // Nenhum resgate recente trava o botão: outro bônus (e o mesmo, depois que o primeiro terminou) passa na hora. A única
        // trava: o segundo clique do MESMO bônus enquanto o primeiro pedido corre é ignorado em silêncio.
        if (_manual.InFlight(index, site, kind, hoursKey))
            return;
        if (slot.Busy)
        {
            HudToast("Já tem um resgate em andamento nesta conta.");
            return;
        }
        if (!_manual.Begin(index, site, kind, hoursKey))
            return;
        slot.Busy = true;
        void Log(string text) => _redeemLog.Add(index, _config.AccountNames[index], site, text);
        try
        {
            string? token, device = null;
            if (site == LiveSite.Kick)
                token = await ReadKickTokenAsync(index);
            else
                (token, device) = await ReadTwitchLoginAsync(index);
            if (token is null)
            {
                HudToast($"Entre na {site} nas lives desta conta para resgatar.");
                return;
            }
            // A pessoa mandou resgatar na mão: a espera de 30 min depois de uma recusa não vale (as outras travas seguem).
            redeemer.ClearRetry(channel);
            if (redeemer.ManualBlock(channel) is string blocked)
            {
                HudToast($"Não resgatei em {channel}: {blocked}.");
                Log($"{channel}: resgate manual: não pedi ({blocked})");
                return;
            }
            string readJson = site == LiveSite.Kick
                ? await PointsRedeemer.KickReadAsync(KickReadApi, channel, token, r)
                : await PointsRedeemer.TwitchReadAsync(TwitchReadApi, channel, token, device, r);
            BonusGuard.Remember(slot, channel, readJson);
            var read = slot.Reads[channel];
            if (read.Points is not int pts || read.Cost is not int cost)
            {
                string why = PointsRedeemer.ReadError(readJson) is "canal sem o bônus"
                    ? $"{channel} não tem o bônus de {kind} (o canal não vende esse bônus)"
                    : $"não consegui ler o saldo ou o bônus ({PointsRedeemer.ReadError(readJson) ?? "sem resposta"})";
                HudToast($"Não resgatei em {channel}: {why}.");
                Log($"{channel}: resgate manual: não pedi ({why})");
                return;
            }
            // Duração escolhida na mão (1, 3, 5 ou 10 h): só o que o canal lista, com o preço real; sem a duração, não gasta.
            bool shutNow = read.Paused;
            if (hours is int want)
            {
                var dur = slot.Durations.TryGetValue(channel, out var listed) ? listed.FirstOrDefault(d => d.H == want) : null;
                if (dur is null)
                {
                    HudToast($"{channel} não lista o bônus de {want} h. Não gastei nada.");
                    Log($"{channel}: resgate manual: não pedi (o canal não lista o bônus de {want} h)");
                    return;
                }
                (cost, shutNow) = (dur.Cost, dur.Paused);
            }
            string hoursText = hours is int hoursShown ? $" de {hoursShown} h" : "";
            if (shutNow || pts < cost)
            {
                HudToast(shutNow ? $"O bônus{hoursText} está pausado em {channel}." : $"Saldo em {channel}: {pts}, o bônus{hoursText} custa {cost}.");
                Log($"{channel}: resgate manual: não pedi ({(shutNow ? $"bônus{hoursText} pausado" : $"saldo {pts} < {cost}")})");
                return;
            }
            string before = BonusNow(index, site, r);
            Log($"{channel}: resgate manual: pedindo o bônus de {kind}{hoursText} ({pts} pontos, custo {cost}" +
                (before.Length > 0 ? $"; o jogo mostra {before}" : "") + ")");
            bool wasAllowed = redeemer.SpendAllowed;
            DateTime? lastBefore = redeemer.LastRedeemAt;
            redeemer.SpendAllowed = true;
            redeemer.LastRedeemAt = null; // pedido da pessoa: não vale a pausa automática contra gasto em dobro
            string script = site == LiveSite.Kick
                ? redeemer.KickScript(KickApi, channel, token, r, hours)
                : redeemer.TwitchScript(TwitchApi, channel, token, device, r, claim: false, hours: hours);
            redeemer.SpendAllowed = wasAllowed;
            redeemer.LastRedeemAt = lastBefore;
            string result = await RunInChannelAsync(index, site, channel, script);
            if (redeemer.Apply(channel, result) is string note)
                _panes[index].Note(note);
            slot.Reads.Remove(channel);
            bool ok = result.Contains("\"redeemed\":true");
            if (ok)
            {
                // Saldo na hora: o que o script devolveu já entrou (Apply); a conferência de saldos das contas roda já.
                RequestBalances();
                // A guarda confere no jogo se o tempo subiu e não gasta em dobro enquanto isso.
                var after = _bonusLast[index] is { } sum ? (site == LiveSite.Kick ? sum.Kick : sum.Twitch) : null;
                slot.RedeemedAt = DateTime.Now;
                slot.LeftBefore = after?.Left.GetValueOrDefault(BonusGuard.Kind(r)) ?? 0;
                slot.HoldUntil = DateTime.Now.AddMinutes(1);
                slot.NoneNoted = false;
                HudToast($"Resgatado em {channel}: bônus de {kind}{hoursText} ({cost} pontos; sobraram {pts - cost}). "
                         + "Confirmando no jogo: ele pode levar alguns minutos para mostrar o tempo novo.");
            }
            else
            {
                string why;
                using var doc = System.Text.Json.JsonDocument.Parse(result.Length == 0 ? "{}" : result);
                var root = doc.RootElement;
                string? err = root.TryGetProperty("error", out var e) && e.ValueKind == System.Text.Json.JsonValueKind.String ? e.GetString() : null;
                string? refused = root.TryGetProperty("refused", out var f) && f.ValueKind == System.Text.Json.JsonValueKind.String ? f.GetString()
                    : root.TryGetProperty("status", out var s) && s.ValueKind == System.Text.Json.JsonValueKind.Number ? $"erro {s.GetInt32()}" : null;
                if (result.Length == 0)
                    why = "a página do canal não respondeu (confira o saldo antes de tentar de novo)";
                else if (err is not null)
                    why = err;
                else if (refused is not null)
                    why = $"o site recusou ({refused})";
                else
                    why = "o pedido não foi enviado (os pontos do último resgate voltaram há pouco)";
                Log($"{channel}: resgate manual: NÃO resgatou ({why})");
                // Resgate que falhou: a lista de recompensas do canal é relida já (pode ter mudado).
                ChannelOffers.MarkStale(site, channel);
                RequestBalances();
                HudToast($"O resgate em {channel} não passou: {why}.");
                // Offline e recusado pelo site: o site não aceita resgatar com o canal fora do ar; o botão some daquele site.
                bool offline = (site == LiveSite.Kick ? _kickLive : _twitchLive).TryGetValue(channel, out bool? up) && up == false;
                if (offline && refused is not null && !OffRefused(index, site) && _offRefused.TryAdd((index, site), RedeemClock()))
                    Log($"{channel}: o {site} recusou resgatar com o canal offline; o \"resgatar aqui\" fica escondido neste site por 1 h (só canais no ar)");
            }
        }
        catch (Exception e)
        {
            Diag.Write("resgate pelo ranking: " + e.Message);
            HudToast("O resgate não passou: " + e.Message);
        }
        finally
        {
            slot.Busy = false;
            _manual.End(index, site, kind, hoursKey);
        }
        PushHud();
    }

    // A única trava do resgate manual: o segundo clique do mesmo bônus (conta, site, tipo, duração) enquanto o primeiro corre.
    private readonly ManualRedeemGuard _manual = new();

    // As leituras de preço pedidas pelo painel de resgate (sem gastar): conta, site, canal e bônus -> o que o canal listou.
    private readonly Dictionary<(int, LiveSite, string, string), ManualRead> _manualReads = new();

    private sealed record ManualRead(long At, int? Points, List<PointsRedeemer.BonusDuration> Durations, List<string> Sells, string? Error);

    /// <summary>
    /// O painel de resgate pediu o preço de um bônus num canal: lê o saldo e as durações (1, 3, 5, 10 h) com os preços reais, sem
    /// gastar nada, e a HUD mostra a confirmação ("Captura 3 h por 1.500?").
    /// </summary>
    private async Task ReadBonusAsync(int index, LiveSite site, string channel, KickReward? kindOf)
    {
        if (_env is null || kindOf is not KickReward r || channel.Length == 0 || _panes[index].Off)
            return;
        string key = RewardKey(r);
        long at = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        // Cada leitura (ok ou erro, e o que veio) vai para o resgates-N.log: é o que mostra, com contas reais, se a leitura do cartão rodou.
        void LogRead(string text) => _redeemLog.Add(index, _config.AccountNames[index], site, $"{channel}: leitura do bônus de {key}: {text}");
        try
        {
            string? token, device = null;
            if (site == LiveSite.Kick)
                token = await ReadKickTokenAsync(index);
            else
                (token, device) = await ReadTwitchLoginAsync(index);
            if (token is null)
            {
                _manualReads[(index, site, channel.ToLowerInvariant(), key)] = new ManualRead(at, null, new(), new(), $"Entre na {site} nas lives desta conta para resgatar.");
                LogRead($"erro (sem login da {site} nas lives desta conta)");
                PushHud();
                return;
            }
            string json = site == LiveSite.Kick
                ? await PointsRedeemer.KickReadAsync(KickReadApi, channel, token, r)
                : await PointsRedeemer.TwitchReadAsync(TwitchReadApi, channel, token, device, r);
            int? points = null;
            var sells = new List<string>();
            string? error = PointsRedeemer.ReadError(json);
            try
            {
                using var doc = System.Text.Json.JsonDocument.Parse(json);
                points = doc.RootElement.TryGetProperty("points", out var p) && p.TryGetInt32(out int pv) ? pv : null;
                if (doc.RootElement.TryGetProperty("sells", out var s) && s.ValueKind == System.Text.Json.JsonValueKind.Array)
                    foreach (var x in s.EnumerateArray())
                        if (x.ValueKind == System.Text.Json.JsonValueKind.String)
                            sells.Add(x.GetString() ?? "");
            }
            catch (System.Text.Json.JsonException)
            {
                error ??= "sem resposta do site";
            }
            var durations = PointsRedeemer.ParseDurations(json);
            _manualReads[(index, site, channel.ToLowerInvariant(), key)] =
                new ManualRead(at, points, durations, sells, error == "canal sem o bônus" ? "este canal não vende esse bônus" : error);
            LogRead(error is null
                ? $"ok (saldo {points?.ToString() ?? "?"}; " + (durations.Count == 0 ? "sem durações" : string.Join(", ", durations.Select(d => $"{d.H} h por {d.Cost}" + (d.Paused ? " pausado" : "")))) + ")"
                : $"erro ({error})" + (points is int shown ? $" (saldo {shown})" : ""));
        }
        catch (Exception e)
        {
            Diag.Write("leitura do preço do bônus: " + e.Message);
            _manualReads[(index, site, channel.ToLowerInvariant(), key)] = new ManualRead(at, null, new(), new(), "não consegui ler o preço agora");
            LogRead("erro (" + e.Message + ")");
        }
        PushHud();
    }

    /// <summary>As leituras do painel de resgate desta conta para a HUD: "site|canal|bônus" → saldo, durações e o que o canal vende.</summary>
    private Dictionary<string, object> HudManualReads(int index)
    {
        var map = new Dictionary<string, object>();
        foreach (var (key, read) in _manualReads)
            if (key.Item1 == index)
                map[$"{(key.Item2 == LiveSite.Kick ? "k" : "t")}|{key.Item3}|{key.Item4}"] = new
                {
                    at = read.At, pts = read.Points, err = read.Error, sells = read.Sells,
                    durs = read.Durations.Select(d => new HudDur(d.H, d.Cost, d.Paused)).ToList(),
                };
        return map;
    }

    private bool _rotomInstalling;

    /// <summary>
    /// Baixa o Rotom Sniper da loja do Chrome (do mesmo jeito que o diálogo de Extensões) e instala em todas as contas;
    /// depois recarrega as contas ligadas, que é quando a extensão entra na página. A extensão fica como veio da loja.
    /// </summary>
    private async Task InstallRotomAsync()
    {
        if (_rotomInstalling || _env is null)
            return;
        _rotomInstalling = true;
        PushHud();
        try
        {
            var folder = await _store.DownloadFromWebStoreAsync(RotomSniper.Id);
            // Mesma confirmação do diálogo de Extensões: mostra as permissões do manifest antes de instalar em todas as contas.
            string permissions = ExtensionsDialog.DescribePermissions(folder, out string extName);
            if (!DeckBox.Confirm(this,
                    $"Instalar \"{extName}\" em todas as contas?\n\nEla pede estas permissões:\n{permissions}\n\n" +
                    "Atenção: a extensão roda dentro do perfil da conta, que tem o seu login do jogo, da Twitch e da Kick. " +
                    "Instale só extensões em que você confia.", "Rotom Sniper", "Instalar"))
            {
                HudToast("Instalação do Rotom Sniper cancelada.");
                return;
            }
            foreach (var pane in _panes.Where(p => p.Profile is not null))
                await _store.InstallAsync(pane.Profile!, folder);
            await RefreshExtensionButtonsAsync();
            foreach (var pane in _panes.Where(p => !p.Off && p.Core is not null))
                pane.Reload();
            _sniperAt = DateTime.MinValue;
            HudToast("Rotom Sniper instalado. As contas ligadas estão recarregando.");
        }
        catch (Exception e)
        {
            Diag.Write("instalar Rotom: " + e.Message);
            HudToast("Não consegui instalar o Rotom Sniper: " + e.Message);
        }
        finally
        {
            _rotomInstalling = false;
            PushHud();
        }
    }

    /// <summary>Muda uma opção do Radar do Rotom em todas as contas que o têm (o Rotom aplica na hora, como pelo cockpit dele).</summary>
    private async Task SetSniperConfigAsync(string key, JsonElement value)
    {
        var failed = new List<string>();
        bool any = false;
        for (int i = 0; i < Accounts; i++)
        {
            if (!_hasSniper[i] || _panes[i].Off)
                continue;
            any = true;
            if (_panes[i].Core is not CoreWebView2 core || !await RotomSniper.SetConfigAsync(core, key, value))
                failed.Add(_config.AccountNames[i]);
        }
        if (failed.Count > 0)
            HudToast($"Não consegui gravar no Rotom em: {string.Join(", ", failed)}. Recarregue a conta (⟳) e tente de novo.");
        else if (!any)
            HudToast("Nenhuma conta ligada com o Rotom para gravar.");
        _sniperAt = DateTime.MinValue;
    }

    /// <summary>De tempos em tempos: se o Rotom Sniper está ligado (a primeira conta que o tem e está ligada).</summary>
    private async Task RefreshSniperAsync()
    {
        if (DateTime.Now < _sniperAt || !_hasSniper.Any(h => h))
            return;
        _sniperAt = DateTime.Now.AddSeconds(20);
        for (int i = 0; i < Accounts; i++)
        {
            if (!_hasSniper[i] || _panes[i].Off || _panes[i].Core is not CoreWebView2 core)
                continue;
            _sniperOn = await RotomSniper.GetEnabledAsync(core);
            _sniperCfg = await RotomSniper.GetConfigAsync(core);
            PushHud();
            return;
        }
        _sniperOn = null;
        _sniperCfg = null;
    }
}
