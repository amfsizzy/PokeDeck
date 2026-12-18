using System.Text.Json;
using System.Text.Json.Serialization;

namespace PokeIdleMulti;

internal enum DeckLayout { Grid, Columns, Focus }

/// <summary>O bônus do PokeIdle que o deck resgata com os pontos de cada canal da Kick ou da Twitch (1 h cada, as horas acumulam).</summary>
internal enum KickReward { Xp, Capture, Lure }

/// <summary>Preferências do deck salvas entre uma execução e outra.</summary>
internal sealed class DeckConfig
{
    private const int Accounts = 4;

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
        Converters = { new JsonStringEnumConverter() },
    };

    public string[] AccountNames { get; set; } = { "Conta 1", "Conta 2", "Conta 3", "Conta 4" };

    public DeckLayout Layout { get; set; } = DeckLayout.Grid;

    /// <summary>A conta ampliada no layout de foco.</summary>
    public int Focused { get; set; }

    /// <summary>Zoom da página de cada conta (Ctrl + roda do mouse).</summary>
    public double[] Zoom { get; set; } = { 1, 1, 1, 1 };

    /// <summary>
    /// O zoom da grade e das colunas, guardado ao ampliar uma conta (o foco põe tudo em 100%); voltar do foco
    /// devolve este. Nulo enquanto não entrou no foco.
    /// </summary>
    public double? ZoomOutsideFocus { get; set; }

    public bool[] Muted { get; set; } = new bool[Accounts];

    /// <summary>Contas desligadas no botão ⏻: ficam no deck, mas não abrem o jogo (nem extensões, lives e voto).</summary>
    public bool[] Off { get; set; } = new bool[Accounts];

    /// <summary>
    /// Menos animações no jogo (o "reduzir movimento" do sistema, que o próprio jogo respeita). Gasta bem
    /// menos CPU e placa de vídeo com várias contas à vista.
    /// </summary>
    public bool ReduceMotion { get; set; } = true;

    /// <summary>
    /// Quadros por segundo do mapa da caça (o requestAnimationFrame do jogo). O mapa é só tela: a caça roda no servidor.
    /// 60 = sem limite. 15 corta a maior parte da pintura do jogo e da placa de vídeo.
    /// </summary>
    public int GameFps { get; set; } = 15;

    /// <summary>
    /// De quanto em quanto tempo (ms) os sprites animados do jogo (equipe, listas, mercado) trocam de quadro. O jogo usa
    /// 220; cada conta tem 120–190 deles, e cada troca é uma pintura. 660 corta ~2/3 delas.
    /// </summary>
    public int SpriteMs { get; set; } = 660;

    /// <summary>
    /// O Modo ULTRA Economia do jogo em todas as contas (o jogo inteiro fora da tela, só uma caixa de números).
    /// Ligado, a conta que recarrega ou é ligada volta a ele sozinha.
    /// </summary>
    public bool Ultra { get; set; }

    // PokeDeck: as opções de economia valem POR CONTA (no PokeMulti eram uma só para todas). Os campos de cima
    // ficam como o padrão de quem vem de um deck.json antigo: na 1ª leitura cada conta herda o valor deles.
    public bool[]? UltraBy { get; set; }
    public bool[]? ReduceMotionBy { get; set; }
    public int[]? GameFpsBy { get; set; }
    public int[]? SpriteMsBy { get; set; }
    /// <summary>Bloquear anúncios e rastreadores nas lives da conta (AdBlock).</summary>
    public bool[]? AdBlockBy { get; set; }

    /// <summary>Posição e tamanho da janela quando não está maximizada: x, y, largura, altura.</summary>
    public int[]? WindowBounds { get; set; }

    public bool Maximized { get; set; } = true;

    /// <summary>
    /// Contas (1 a 4) que mantêm as lives abertas. O bônus só vale para a conta do jogo vinculada
    /// à Twitch/Kick logada nas lives dela, então normalmente é só a main.
    /// </summary>
    public List<int> LivesAccounts { get; set; } = new() { 1 };

    /// <summary>
    /// Streamers oficiais na Twitch (a lista do painel de bônus do jogo), em ordem de prioridade. Desde 04/11/2026 o
    /// bônus da Twitch sai dos pontos do canal, que só vêm com a live tocando (estar no chat não conta mais): o
    /// deck abre o player das primeiras que estiverem no ar, até <see cref="TwitchLives"/> (<see cref="TwitchLive"/>).
    /// </summary>
    public List<string> TwitchChannels { get; set; } = OfficialTwitch.ToList();

    /// <summary>A lista oficial da Twitch no painel de bônus do jogo (capturas de 06/12/2026; ver docs/STREAMERS-OFICIAIS.md).</summary>
    public static readonly string[] OfficialTwitch =
    {
        "kennzy", "rodil", "tftoddy", "patopapao", "axtlol", "faturetosl", "matta", "guaxilol1", "denissnidertv", "ookina", "luccatv",
        "clovaobengala", "biscoitao", "cogu", "techzz", "dersin2k", "mecmeno", "yetz", "revolta", "daniels", "fnblol9", "brtt", "yoda",
    };

    /// <summary>A lista oficial da Kick no painel de bônus do jogo (capturas de 06/12/2026; ver docs/STREAMERS-OFICIAIS.md).</summary>
    public static readonly string[] OfficialKick =
    {
        "biscoitao", "axt", "clovaobengalalol", "denissnider", "tftoddy", "rodil", "patopapao2", "fnblol", "faturetosl", "ookina8", "matta", "luccatv",
        "yetz", "cogu", "techzz", "guaxilol1", "dersin2k", "mecmeno", "revolta", "daniels", "yoda", "kennzy", "brtt", "grevthar", "rakin",
    };

    /// <summary>
    /// A última lista oficial que o jogo mandou (Twitch e Kick): as listas de canais só voltam a ser igualadas à oficial quando
    /// a do jogo muda (quem tirar um canal da lista à mão não o vê voltar a cada abertura).
    /// </summary>
    public List<string> OfficialTwitchSeen { get; set; } = new();

    public List<string> OfficialKickSeen { get; set; } = new();

    /// <summary>Quantas lives da Twitch abrir em cada conta (Lives → Config…). De fábrica 2, como na Kick.</summary>
    public int TwitchLives { get; set; } = TwitchLive.DefaultSlots;

    /// <summary>
    /// O bônus que cada conta resgata sozinha com os pontos das lives da Twitch abertas nela (Lives → Config…);
    /// null: a conta não resgata.
    /// </summary>
    public KickReward?[] RedeemTwitch { get; set; } = new KickReward?[Accounts];

    /// <summary>A duração (1, 3, 5 ou 10 h) que o resgate automático pede, por conta e site. Padrão 1 h (o que o automático sempre pediu): configs antigas seguem como eram.</summary>
    public int[] AutoHoursTwitch { get; set; } = Enumerable.Repeat(1, Accounts).ToArray();

    /// <summary>Igual a <see cref="AutoHoursTwitch"/>, para a Kick.</summary>
    public int[] AutoHoursKick { get; set; } = Enumerable.Repeat(1, Accounts).ToArray();

    /// <summary>Modo assistente (SÓ LEITURA, desligado por padrão): com ele ligado, o deck grava o estado das contas em assistente\ quando existe o pedido assistente\pedido.txt.</summary>
    public bool Assistente { get; set; }

    /// <summary>Piso de RAM livre, em MB: abaixo disso o deck avisa em janela e não abre mais uma conta (nunca desliga uma aberta). 0 desliga a regra. Padrão 1 GB (1024 MB).</summary>
    public int RamPisoMb { get; set; } = PisoRam.PadraoMb;

    /// <summary>Resumo da noite: a hora em que a noite pode começar (padrão 22). A noite vai de quando ninguém mexe no deck até a pessoa voltar.</summary>
    public int NoiteHoraInicio { get; set; } = 22;

    /// <summary>Resumo da noite: minutos sem ninguém mexer no deck para valer como noite (padrão 30).</summary>
    public int NoiteInatividadeMin { get; set; } = 30;

    /// <summary>Resumo da noite: duração mínima, em horas (padrão 2). Noite mais curta não mostra resumo.</summary>
    public double NoiteMinimoHoras { get; set; } = 2;

    /// <summary>Resumo da noite: até quantas horas depois da hora de início a pessoa ainda pode ter saído para valer como noite (padrão 10).</summary>
    public int NoiteJanelaHoras { get; set; } = 10;

    /// <summary>
    /// Leitura (total e ampla) do assistente: NÃO é mais um campo separado. Ela é uma coisa só com o Modo assistente (ligado = assistente + leitura juntos,
    /// desligado = nenhum dos dois). Fica como propriedade derivada, fora do deck.json: um deck.json de antes, com <c>Leitura</c> ou <c>LeituraAmpla</c>, é lido
    /// sem erro e o estado do Modo assistente é o único que vale (ele não se perde).
    /// </summary>
    [JsonIgnore]
    public bool Leitura => Assistente;

    /// <summary>Leitura ampla: a mesma coisa que o Modo assistente (derivada; veja <see cref="Leitura"/>).</summary>
    [JsonIgnore]
    public bool LeituraAmpla => Assistente;

    /// <summary>D7: largura do painel da direita (simulador), em pixels a 96 dpi. 0 = nunca arrastou (vale o padrão de 400).</summary>
    public int PainelDireitoLargura { get; set; }

    /// <summary>Contador anônimo de uso (Configurações): 1 aviso por dia ao abrir, só com o id aleatório abaixo e a versão. Ligado por padrão, com aviso uma vez.</summary>
    public bool UsageCount { get; set; } = true;

    /// <summary>Id aleatório desta instalação (sem relação com contas ou PC); só o contador usa.</summary>
    public string? InstallId { get; set; }

    /// <summary>O último dia (UTC, aaaa-mm-dd) em que o contador avisou.</summary>
    public string? LastPingDay { get; set; }

    /// <summary>Medições de caçada para calibrar o simulador: DESLIGADO por padrão, separado do contador de uso (Configurações). Ver MedicaoEnvio.cs.</summary>
    public bool MedicaoEnvio { get; set; }

    /// <summary>Id aleatório das medições (outro, sem relação com o do contador); só existe com a opção ligada e muda todo mês.</summary>
    public string? IdMedicao { get; set; }

    /// <summary>O mês (aaaa-mm, UTC) em que o id de medição foi criado.</summary>
    public string? MesIdMedicao { get; set; }

    /// <summary>O último dia (UTC) em que as medições foram enviadas (no máximo 1 envio por dia).</summary>
    public string? UltimoEnvioMedicao { get; set; }

    /// <summary>O último dia (UTC) em que o agregado foi baixado.</summary>
    public string? UltimoDownloadAgregado { get; set; }

    /// <summary>Hashes dos trechos já enviados (para não repetir; sem dado legível).</summary>
    public List<string> MedicaoEnviados { get; set; } = new();

    /// <summary>Se o deck já mostrou o aviso do contador (uma vez só; o contador só conta depois do aviso).</summary>
    public bool ContadorAvisado { get; set; }

    /// <summary>Quando o deck checou atualização pela última vez (milissegundos Unix): a checagem automática é ao abrir e a cada 6 h com o app aberto.</summary>
    public long VersaoChecadaEm { get; set; }

    /// <summary>A última versão nova de que o deck já avisou (aviso roxo na HUD ou na bandeja): cada versão é avisada uma vez só.</summary>
    public string? VersaoAvisada { get; set; }

    /// <summary>O que o X do deck faz: "" (perguntar SEMPRE; só grava "tray" ou "exit" se a pessoa marcar "Não perguntar de novo", ou por Configurações), "tray" (vai para a bandeja do Windows, farmando) ou "exit" (fecha).</summary>
    public string TrayClose { get; set; } = "";


    /// <summary>Se o deck já avisou, ao minimizar pela 1ª vez, que continua farmando na bandeja (o aviso sai uma vez só).</summary>
    public bool MinimizeHintShown { get; set; }

    /// <summary>Pegar sozinho o baú de bônus da Twitch (+50 a cada ~15 min, que só vem para quem clica).</summary>
    public bool ClaimTwitchBonus { get; set; } = true;

    /// <summary>
    /// Memória leve (menu Economia): a conta que saiu do modo leve (ULTRA) e ficou 5 min sem ninguém mexer volta a ele
    /// sozinha (mesmo interruptor do jogo, sem recarregar), e o navegador dela passa a poupar memória enquanto parada.
    /// </summary>
    public bool LeveFora { get; set; } = true;

    /// <summary>
    /// Renovar a sessão da conta parada (como "Nova sessão"; o login fica) quando a memória do jogo dela passa de
    /// <see cref="RenovarMb"/> MB do valor de partida ou a sessão passa de <see cref="RenovarHoras"/> h, só fora de uso e
    /// entre baús. Desligado até as contas reais provarem que nada se perde.
    /// </summary>
    public bool RenovarParadas { get; set; }
    public int RenovarMb { get; set; } = 600;
    public int RenovarHoras { get; set; } = 12;

    /// <summary>
    /// A Twitch leve em cada conta: o player das lives da Twitch abre parado, sem vídeo, e quem assiste é o deck, sem
    /// navegador (<see cref="TwitchWatcher"/>). Sempre ligada desde 12/11 (saiu de Lives → Config…, e o deck.json com
    /// false volta ligado ao abrir). O player com vídeo segue no código (o autoteste ainda passa por ele) para o caso de
    /// precisar de novo.
    /// </summary>
    public bool[] TwitchLight { get; set; } = Enumerable.Repeat(true, Accounts).ToArray();

    /// <summary>
    /// A Kick leve em cada conta: o player das lives da Kick fica em branco (abre só para resgatar), e quem assiste é o
    /// deck, sem navegador (<see cref="KickWatcher"/>). Rende igual ao player (conferido em 05/11). Sempre ligada desde
    /// 12/11, como a <see cref="TwitchLight"/> (o player com vídeo segue no código).
    /// </summary>
    public bool[] KickLight { get; set; } = Enumerable.Repeat(true, Accounts).ToArray();

    /// <summary>
    /// A guarda do bônus em cada conta (Lives → Config…): com o bônus escolhido num site vencendo em menos de 30 min, o deck
    /// resgata 1 num canal fora das lives abertas que tenha os pontos (offline primeiro). De fábrica ligada em todas.
    /// </summary>
    public bool[] BonusGuard { get; set; } = Enumerable.Repeat(true, Accounts).ToArray();

    /// <summary>
    /// Streamers oficiais na Kick, em ordem de prioridade. Abre a live inteira, que é o que rende pontos
    /// do canal, mas só das primeiras que estiverem no ar, até <see cref="KickLives"/> (<see cref="KickLive"/>).
    /// </summary>
    public List<string> KickChannels { get; set; } = OfficialKick.ToList();

    /// <summary>Quantas lives da Kick abrir em cada conta (Lives → Config…). De fábrica 2, as que a Kick conta para os pontos.</summary>
    public int KickLives { get; set; } = KickLive.DefaultSlots;

    /// <summary>Altura da janela dos pontos da Kick, em pixels a 100% de escala (muda arrastando a borda dela).</summary>
    public int KickPointsHeight { get; set; } = 640;

    /// <summary>
    /// O bônus que cada conta resgata sozinha com os pontos das lives da Kick abertas nela (Lives → Config…);
    /// null: a conta não resgata.
    /// </summary>
    public KickReward?[] RedeemKick { get; set; } = new KickReward?[Accounts];

    /// <summary>Da versão em que o resgate valia para todas as contas: lidos uma vez e convertidos em <see cref="RedeemKick"/>.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? KickRedeem { get; set; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public KickReward? KickReward { get; set; }

    /// <summary>O que o botão kick fechou em cada conta.</summary>
    public LiveLimit[] Kick { get; set; } = NewLimits();

    /// <summary>O que o botão twitch fechou em cada conta.</summary>
    public LiveLimit[] Twitch { get; set; } = NewLimits();

    /// <summary>O que os botões kick e twitch fecharam em cada conta, por site.</summary>
    public LiveLimit[] Limits(LiveSite site) => site == LiveSite.Kick ? Kick : Twitch;

    /// <summary>Quantas lives de <paramref name="site"/> abrir em cada conta.</summary>
    public int Lives(LiveSite site) => site == LiveSite.Kick ? KickLives : TwitchLives;

    /// <summary>Os canais de <paramref name="site"/>, em ordem de prioridade.</summary>
    public List<string> Channels(LiveSite site) => site == LiveSite.Kick ? KickChannels : TwitchChannels;

    /// <summary>A recompra de pokebolas, revives e poções de cada conta (o carrinho no cabeçalho dela).</summary>
    public RestockConfig[] Restock { get; set; } = Enumerable.Range(0, Accounts).Select(_ => new RestockConfig()).ToArray();

    /// <summary>A fila de PvP de cada conta (⚔ no cabeçalho): ligada, a conta entra na fila do ranqueado e volta depois de cada partida.</summary>
    public bool[] Pvp { get; set; } = new bool[Accounts];

    /// <summary>O AutoHunt de cada conta: Desligado (padrão, nada é injetado) ou Ligado (a conta segue a melhor caçada da lista da /hunt).</summary>
    public bool[] AutoHunt { get; set; } = new bool[Accounts];

    /// <summary>Versão da limpeza das listas "de fora": 1 = os canais que a troca na mão deixava lá para sempre já foram limpos; 2 = as listas de canais ficaram iguais à lista oficial do painel de bônus.</summary>
    public int ShutFix { get; set; }

    /// <summary>1: o X passou a perguntar SEMPRE (quem já tinha a escolha gravada na versão antiga volta a ser perguntado).</summary>
    public int CloseAskFix { get; set; }

    /// <summary>
    /// Como as partidas da fila de PvP aparecem em cada conta (botão direito no ⚔): "completa" (o replay do jogo na tela),
    /// "mini" (a janelinha do canto) ou "off" (só o aviso do resultado). De fábrica, "off".
    /// </summary>
    public string[] PvpScreen { get; set; } = Enumerable.Range(0, Accounts).Select(_ => PvpScreens.Off).ToArray();

    /// <summary>A velocidade das partidas mostradas (completa ou mini) em cada conta: 0 = a do jogo (acelera para caber até a próxima).</summary>
    public double[] PvpSpeed { get; set; } = new double[Accounts];

    /// <summary>Da versão em que o kick só fechava a 2ª live: lido uma vez e convertido em <see cref="Kick"/>.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool[]? KickSingle { get; set; }

    /// <summary>Preenche as opções de economia por conta que faltam (config nova ou do PokeMulti) com o padrão geral.</summary>
    public void EnsureEconomy()
    {
        UltraBy = Fill(UltraBy, _ => Ultra);
        ReduceMotionBy = Fill(ReduceMotionBy, _ => ReduceMotion);
        GameFpsBy = Fill(GameFpsBy, _ => GameFps);
        SpriteMsBy = Fill(SpriteMsBy, _ => SpriteMs);
        AdBlockBy = Fill(AdBlockBy, _ => true);
    }

    public static DeckConfig Load(string path)
    {
        DeckConfig config;
        try
        {
            config = JsonSerializer.Deserialize<DeckConfig>(File.ReadAllText(path), JsonOptions) ?? new DeckConfig();
        }
        catch
        {
            config = new DeckConfig();
        }

        // Um arquivo editado à mão não pode deixar listas mais curtas que as 4 contas.
        config.AccountNames = Fill(config.AccountNames, i => $"Conta {i + 1}");
        config.Zoom = Fill(config.Zoom, _ => 1.0);
        config.Muted = Fill(config.Muted, _ => false);
        config.Off = Fill(config.Off, _ => false);
        // Twitch e Kick leves sempre ligadas (desde 12/11): o false de antes não vale mais.
        config.TwitchLight = Enumerable.Repeat(true, Accounts).ToArray();
        config.KickLight = Enumerable.Repeat(true, Accounts).ToArray();
        config.BonusGuard = Fill(config.BonusGuard, _ => true);
        config.Kick = Fill(config.Kick, _ => new LiveLimit())
            .Select(k => k is { Closed: not null } ? k : new LiveLimit()).ToArray();
        config.KickLives = Math.Clamp(config.KickLives, 0, KickLive.MaxSlots);
        config.TwitchLives = Math.Clamp(config.TwitchLives, 0, TwitchLive.MaxSlots);
        for (int i = 0; i < Accounts && config.KickSingle is not null; i++)
            if (i < config.KickSingle.Length && config.KickSingle[i])
                config.Kick[i].Slots = Math.Min(config.Kick[i].Slots ?? config.KickLives, 1);
        config.KickSingle = null;
        foreach (var kick in config.Kick)
            kick.Fit(config.KickLives);
        config.Twitch = Fill(config.Twitch, _ => new LiveLimit())
            .Select(t => t is { Closed: not null } ? t : new LiveLimit()).ToArray();
        foreach (var twitch in config.Twitch)
            twitch.Fit(config.TwitchLives);
        // Uma vez: "de fora" sem vaga perdida (Slots nulo) veio da troca na mão (a de fechar no botão sempre tira a vaga). Limpa, com cópia.
        bool shutMigrated = false;
        if (config.ShutFix < 1)
        {
            shutMigrated = File.Exists(path);
            if (config.Kick.Concat(config.Twitch).Any(l => l.Slots is null && l.Closed.Count > 0))
            {
                CopiaSeguranca.Fazer(path, path + ".antes-fix-lives-maior-saldo");
                foreach (var l in config.Kick.Concat(config.Twitch).Where(l => l.Slots is null))
                    l.Closed.Clear();
            }
            config.ShutFix = 1;
        }
        // Uma vez (2): as listas de canais passam a ser IGUAIS à lista oficial do painel de bônus do jogo (docs/STREAMERS-OFICIAIS.md):
        // entram os que faltam, saem os que não estão (como o surskity, que não vende nenhum bônus do jogo), com cópia do deck.json.
        // A ordem de quem já estava é mantida (a escolha da vaga é por maior saldo).
        if (config.ShutFix < 2)
        {
            shutMigrated |= File.Exists(path);
            bool same(List<string> have, string[] official) => have.Count == official.Length && !official.Except(have).Any();
            if (!same(config.TwitchChannels, OfficialTwitch) || !same(config.KickChannels, OfficialKick))
            {
                if (File.Exists(path)) CopiaSeguranca.Fazer(path, path + ".antes-lista-oficial");
                config.TwitchChannels = config.TwitchChannels.Where(OfficialTwitch.Contains).Distinct().Concat(OfficialTwitch).Distinct().ToList();
                config.KickChannels = config.KickChannels.Where(OfficialKick.Contains).Distinct().Concat(OfficialKick).Distinct().ToList();
                foreach (var l in config.Kick)
                    l.Closed.RemoveAll(c => !OfficialKick.Contains(c));
                foreach (var l in config.Twitch)
                    l.Closed.RemoveAll(c => !OfficialTwitch.Contains(c));
            }
            config.OfficialTwitchSeen = OfficialTwitch.ToList();
            config.OfficialKickSeen = OfficialKick.ToList();
            config.ShutFix = 2;
        }
        // Uma vez: o X pergunta sempre. A escolha gravada pela versão antiga (que só perguntava na 1ª vez) é apagada.
        if (config.CloseAskFix < 1)
        {
            if (config.TrayClose != "")
            {
                config.TrayClose = "";
                shutMigrated |= File.Exists(path);
            }
            config.CloseAskFix = 1;
        }
        config.Restock = Fill(config.Restock, _ => new RestockConfig()).Select(r => (r ?? new RestockConfig()).Normalized()).ToArray();
        config.Pvp = Fill(config.Pvp, _ => false);
        config.AutoHunt = Fill(config.AutoHunt, _ => false);
        config.PvpScreen = Fill(config.PvpScreen, _ => PvpScreens.Off).Select(PvpScreens.Normalized).ToArray();
        config.PvpSpeed = Fill(config.PvpSpeed, _ => 0d).Select(PvpScreens.NormalizedSpeed).ToArray();
        config.Focused = Math.Clamp(config.Focused, 0, Accounts - 1);
        config.GameFps = Math.Clamp(config.GameFps, 5, 60);
        config.SpriteMs = Math.Clamp(config.SpriteMs, 220, 10000);
        config.UltraBy = Fill(config.UltraBy, _ => config.Ultra);
        config.ReduceMotionBy = Fill(config.ReduceMotionBy, _ => config.ReduceMotion);
        config.GameFpsBy = Fill(config.GameFpsBy, _ => config.GameFps).Select(v => Math.Clamp(v, 5, 60)).ToArray();
        config.SpriteMsBy = Fill(config.SpriteMsBy, _ => config.SpriteMs).Select(v => Math.Clamp(v, 220, 10000)).ToArray();
        config.AdBlockBy = Fill(config.AdBlockBy, _ => true);
        config.KickPointsHeight = Math.Clamp(config.KickPointsHeight, 300, 3000);
        config.RedeemKick = Fill(config.RedeemKick, _ => null);
        if (config.KickRedeem == true)
            config.RedeemKick = config.RedeemKick.Select(r => (PokeIdleMulti.KickReward?)(r ?? config.KickReward ?? PokeIdleMulti.KickReward.Xp)).ToArray();
        config.KickRedeem = null;
        config.KickReward = null;
        // Um número fora da lista (deck.json editado à mão) vira o XP, sem desligar o resgate da conta.
        config.RedeemKick = config.RedeemKick.Select(r => r is KickReward reward && !Enum.IsDefined(reward) ? PokeIdleMulti.KickReward.Xp : r).ToArray();
        config.RedeemTwitch = Fill(config.RedeemTwitch, _ => null)
            .Select(r => r is KickReward reward && !Enum.IsDefined(reward) ? PokeIdleMulti.KickReward.Xp : r).ToArray();
        // Duração do resgate automático: só 1, 3, 5 ou 10 h; o que faltar ou vier fora da lista é 1 h (nada muda para quem já usava).
        config.AutoHoursTwitch = Fill(config.AutoHoursTwitch, _ => 1).Select(h => h is 1 or 3 or 5 or 10 ? h : 1).ToArray();
        config.AutoHoursKick = Fill(config.AutoHoursKick, _ => 1).Select(h => h is 1 or 3 or 5 or 10 ? h : 1).ToArray();
        // A migração das listas "de fora" vai para o disco já (senão o deck.json seguia com o Closed antigo até a próxima mudança).
        if (shutMigrated)
            config.Save(path);
        return config;
    }

    public void Save(string path)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path, JsonSerializer.Serialize(this, JsonOptions));
        }
        catch
        {
            // Não conseguir salvar a preferência não pode derrubar o deck.
        }
    }

    private static LiveLimit[] NewLimits() => Enumerable.Range(0, Accounts).Select(_ => new LiveLimit()).ToArray();

    private static T[] Fill<T>(T[]? values, Func<int, T> fallback) =>
        Enumerable.Range(0, Accounts).Select(i => values is not null && i < values.Length ? values[i] : fallback(i)).ToArray();
}

/// <summary>As lives de um site (Kick ou Twitch) que o botão dele (kick ou twitch) fechou numa conta.</summary>
internal sealed class LiveLimit
{
    /// <summary>
    /// Quantas lives do site abrem nesta conta; null é o limite do deck (<see cref="DeckConfig.KickLives"/>,
    /// <see cref="DeckConfig.TwitchLives"/>). Cada live fechada leva a vaga dela junto, para a conferência de 2 em 2
    /// min não abrir outra no lugar; 0 é "fechar todas".
    /// </summary>
    public int? Slots { get; set; }

    /// <summary>Os canais fechados: não abrem nesta conta até abrir de novo no botão.</summary>
    public List<string> Closed { get; set; } = new();

    /// <summary>Alguma live fechada no botão (ele fica marcado).</summary>
    [JsonIgnore]
    public bool Limited => Slots is not null || Closed.Count > 0;

    /// <summary>As vagas desta conta com o limite do deck em <paramref name="max"/>.</summary>
    public int SlotsOf(int max) => Math.Clamp(Slots ?? max, 0, max);

    /// <summary>
    /// Acerta as vagas a um limite novo: chegar ao limite é ter todas (null), e um deck.json de antes (com o 2
    /// fixo escrito em cada conta) também cai aqui.
    /// </summary>
    public void Fit(int max)
    {
        if (Slots is int slots && slots >= max)
            Slots = null;
        else if (Slots < 0)
            Slots = 0;
    }
}
