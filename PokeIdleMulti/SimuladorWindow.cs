using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace PokeIdleMulti;

/// <summary>Uma conta do deck como o simulador a vê: número, nome no deck e se dá para ler agora.</summary>
internal readonly record struct SimConta(int Numero, string Nome, bool Pronta);

/// <summary>
/// O painel do simulador de farm: coluna encaixada à direita DENTRO do deck, entre a barra e o rodapé (largura de 320 a 720 px a 96 dpi, arrastável pela borda e lembrada; ver <see cref="PainelLargura"/>);
/// enquanto aberto, a área das contas encolhe (as contas continuam rodando). Começa fechado e abre/fecha pelo botão Simulador. Só LÊ: pede ao deck o resumo
/// que o Modo assistente já guarda de uma conta (ReadAssistenteAsync) e mostra três números e uma frase. Nunca manda nada ao jogo, nunca escreve
/// na página do jogo (o botão "Ligar o Modo assistente" muda o estado do deck por clique da pessoa e não toca o jogo), e a própria página do simulador não alcança a rede (todo pedido que não seja dos arquivos embutidos é recusado aqui).
/// A conta é lida só quando a janela abre ou quando a pessoa clica em Atualizar: sem timer de fundo.
/// </summary>
internal sealed class SimuladorWindow : Panel
{
    private const string Host = "simulador.deck";

    private readonly CoreWebView2Environment _env;
    private readonly Func<IReadOnlyList<SimConta>> _contas;
    private readonly Func<int, Task<(string? Json, string Motivo)>> _ler;
    private readonly Func<Task> _ligarAssistente;
    private readonly SimuladorEscolhas _escolhas;
    // A página só existe com o painel aberto: ao fechar ela é descartada (libera o processo dela) e a próxima abertura cria outra.
    private WebView2? _view;
    private Task? _iniciando;
    private bool _pronta;
    private int _pedido;
    private bool _aberto;

    /// <summary>Se o painel está aberto (a pessoa pediu), mesmo com o deck na bandeja ou minimizado.</summary>
    public bool Aberto => _aberto;

    /// <summary>Avisa quando o painel abre ou fecha (o botão da barra acompanha).</summary>
    public event EventHandler? AbertoChanged;

    /// <summary>Quantos pedidos de rede de fora foram recusados (conta para o teste).</summary>
    public int RedeRecusada { get; private set; }

    public SimuladorWindow(CoreWebView2Environment env, Func<IReadOnlyList<SimConta>> contas, Func<int, Task<(string? Json, string Motivo)>> ler,
        Func<Task> ligarAssistente, SimuladorEscolhas? escolhas = null)
    {
        _env = env;
        _contas = contas;
        _ler = ler;
        _ligarAssistente = ligarAssistente;
        _escolhas = escolhas ?? new SimuladorEscolhas();
        Dock = DockStyle.Right;
        Visible = false;
        BackColor = Theme.Back;
        Padding = new Padding(0); // a alça de arraste (D7) faz o papel do fio entre o painel e as contas
        CriarAlca();
        Width = LarguraPx();
    }

    /// <summary>D7: a largura atual a 96 dpi (começa no padrão de 400; o deck põe aqui a que a pessoa deixou da última vez).</summary>
    public int LarguraLogica { get; set; } = PainelLargura.Padrao;

    /// <summary>Avisa a largura nova (a 96 dpi) quando a pessoa termina de arrastar, para o deck lembrar.</summary>
    public event EventHandler<int>? LarguraMudou;

    private int LarguraPx() => PainelLargura.ParaPx(PainelLargura.AoMudarODeck(LarguraLogica, Parent?.ClientSize.Width ?? 0, DeviceDpi), DeviceDpi);

    private Control? _paiVigiado;

    // O deck encolheu (janela restaurada, resolução menor): o painel é relimitado para as contas manterem 480 px. A largura lembrada (LarguraLogica) não muda.
    protected override void OnParentChanged(EventArgs e)
    {
        base.OnParentChanged(e);
        if (_paiVigiado is not null)
            _paiVigiado.Resize -= AoRedimensionarODeck;
        _paiVigiado = Parent;
        if (_paiVigiado is not null)
            _paiVigiado.Resize += AoRedimensionarODeck;
    }

    private void AoRedimensionarODeck(object? sender, EventArgs e)
    {
        if (_aberto)
            Width = LarguraPx();
    }

    private Panel? _alca;

    /// <summary>A alça de arraste na borda esquerda: faixa visível de <see cref="PainelLargura.Alca"/> px com cursor de redimensionar, foco por teclado (setas) e duplo clique volta ao padrão.</summary>
    private void CriarAlca()
    {
        _alca = new AlcaPainel { Dock = DockStyle.Left, Width = PainelLargura.ParaPx(PainelLargura.Alca, DeviceDpi), Cursor = Cursors.SizeWE, TabStop = true, AccessibleName = "Largura do painel", AccessibleRole = AccessibleRole.Grip };
        var arraste = new ArrastePainel();
        void Terminar()
        {
            if (arraste.Terminar())
                LarguraMudou?.Invoke(this, LarguraLogica); // uma vez só: soltar o botão e perder a captura chegam os dois
        }
        _alca.MouseDown += (_, e) =>
        {
            if (e.Button != MouseButtons.Left) return;
            arraste.Iniciar(Cursor.Position.X, Width); _alca.Capture = true; _alca.Focus();
        };
        _alca.MouseMove += (_, e) =>
        {
            if (arraste.Mover(Cursor.Position.X) is int px)
                AplicarLargura(px, salvar: false);
        };
        _alca.MouseUp += (_, e) => { _alca.Capture = false; Terminar(); };
        _alca.MouseCaptureChanged += (_, _) => { if (!_alca.Capture) Terminar(); }; // Alt+Tab ou tecla Windows no meio do arraste: o MouseUp não vem
        _alca.MouseDoubleClick += (_, _) => { AplicarLargura(PainelLargura.ParaPx(PainelLargura.Padrao, DeviceDpi), salvar: true); };
        _alca.KeyDown += (_, e) =>
        {
            int passo = PainelLargura.ParaPx(PainelLargura.PassoTeclado, DeviceDpi);
            if (e.KeyCode == Keys.Left) { AplicarLargura(Width + passo, salvar: true); e.Handled = true; }
            else if (e.KeyCode == Keys.Right) { AplicarLargura(Width - passo, salvar: true); e.Handled = true; }
        };
        _alca.PreviewKeyDown += (_, e) => { if (e.KeyCode is Keys.Left or Keys.Right) e.IsInputKey = true; };
        Controls.Add(_alca);
    }

    /// <summary>Muda a largura (em pixels reais), sempre dentro dos limites.</summary>
    internal void AplicarLargura(int px, bool salvar)
    {
        int deck = Parent is null ? 0 : PainelLargura.ParaLogica(Parent.ClientSize.Width, DeviceDpi);
        LarguraLogica = PainelLargura.Limitar(PainelLargura.ParaLogica(px, DeviceDpi), deck);
        Width = PainelLargura.ParaPx(LarguraLogica, DeviceDpi);
        if (salvar)
            LarguraMudou?.Invoke(this, LarguraLogica);
    }

    /// <summary>A faixa em si: pinta um fio e três pontos no centro para a pessoa ver onde pegar (muda de cor ao passar o mouse, no arraste e com foco).</summary>
    private sealed class AlcaPainel : Panel
    {
        private bool _sobre;
        public AlcaPainel() { SetStyle(ControlStyles.Selectable | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint, true); BackColor = Theme.Bar; }
        protected override void OnMouseEnter(EventArgs e) { _sobre = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { _sobre = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnGotFocus(EventArgs e) { Invalidate(); base.OnGotFocus(e); }
        protected override void OnLostFocus(EventArgs e) { Invalidate(); base.OnLostFocus(e); }
        protected override void OnPaint(PaintEventArgs e)
        {
            bool ativo = _sobre || Capture || Focused;
            e.Graphics.Clear(ativo ? Theme.AccentDim : Theme.Bar);
            using var fio = new Pen(ativo ? Theme.Accent : Theme.AccentLine, Math.Max(1, DeviceDpi / 96));
            int x = Width - 1;
            e.Graphics.DrawLine(fio, x, 0, x, Height);
            using var ponto = new SolidBrush(ativo ? Theme.Text : Theme.Muted);
            int d = Math.Max(3, DeviceDpi / 32), cx = (Width - d) / 2, cy = Height / 2;
            for (int i = -1; i <= 1; i++)
                e.Graphics.FillEllipse(ponto, cx, cy + i * (d * 2), d, d);
        }
    }

    protected override void OnDpiChangedAfterParent(EventArgs e)
    {
        base.OnDpiChangedAfterParent(e);
        Width = LarguraPx();
        if (_alca is not null) _alca.Width = PainelLargura.ParaPx(PainelLargura.Alca, DeviceDpi);
    }

    /// <summary>Abre (encaixa à direita do deck, a área das contas encolhe) ou fecha o painel.</summary>
    public void Alternar(Form deck)
    {
        if (_aberto)
        {
            Fechar();
            return;
        }
        if (_view is null)
        {
            _view = new WebView2 { DefaultBackgroundColor = Color.FromArgb(21, 15, 38), Dock = DockStyle.Fill };
            Controls.Add(_view);
            Controls.SetChildIndex(_view, 0); // o Fill é o último a ser acomodado: a alça (Left) pega a borda antes dele
        }
        if (Parent is null)
            deck.Controls.Add(this); // entra atrás da HUD (que fica na frente) e docka antes da grade das contas (que preenche o resto)
        _aberto = true;
        Width = LarguraPx();
        Visible = true;
        AbertoChanged?.Invoke(this, EventArgs.Empty);
        _ = IniciarEEnviarAsync();
        if (_pronta)
            EnviarContas(); // reabriu: a página já existe, entrega as contas de novo e ela lê outra vez
    }

    /// <summary>Fecha o painel (a página é descartada (libera a memória) e uma nova é criada quando a pessoa pedir de novo; as contas ganham a largura de volta).</summary>
    public void Fechar()
    {
        if (!_aberto)
            return;
        _aberto = false;
        Visible = false;
        AbertoChanged?.Invoke(this, EventArgs.Empty);
        // Fora do manipulador da página (o "fechar" vem de uma mensagem dela): descartar dentro dele derrubaria o WebView no meio do evento.
        if (IsHandleCreated)
            BeginInvoke(DescartarPagina);
        else
            DescartarPagina();
    }

    /// <summary>Se a página criada está carregada (com o painel fechado ela não existe: a memória volta).</summary>
    public bool PaginaCarregada => _view is not null;

    private void DescartarPagina()
    {
        if (_aberto || _view is not WebView2 view)
            return; // reabriu no meio: a página serve
        _pedido++; // leitura em andamento fica velha e é descartada
        _pronta = false;
        _iniciando = null;
        _view = null;
        Controls.Remove(view);
        view.Dispose();
    }

    private Task IniciarEEnviarAsync() => _iniciando ??= IniciarAsync();

    private async Task IniciarAsync()
    {
        var view = _view;
        try
        {
            if (view is null)
                return;
            var options = _env.CreateCoreWebView2ControllerOptions();
            options.ProfileName = "PokeDeckSimulador";
            options.IsInPrivateModeEnabled = true;
            await view.EnsureCoreWebView2Async(_env, options);
            var core = view.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            core.Settings.AreDevToolsEnabled = AppPaths.CdpPort > 0;
            // Só os arquivos embutidos (https://simulador.deck/...). Qualquer outro endereço é recusado antes de sair do computador.
            core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += (_, e) => AoPedirRecurso(e);
            core.NewWindowRequested += (_, e) => e.Handled = true;
            // Navegação para fora do host embutido é cancelada (vale para link, redirecionamento e script).
            core.NavigationStarting += (_, e) =>
            {
                if (!EhDoHost(e.Uri))
                {
                    e.Cancel = true;
                    RedeRecusada++;
                }
            };
            core.WebMessageReceived += (_, e) => AoReceber(e);
            core.Navigate("https://" + Host + "/simulador.html");
        }
        catch (Exception ex)
        {
            // Fechada no meio (a página foi descartada): não é falha, e o próximo abrir cria outra.
            if (view is not null && ReferenceEquals(view, _view))
                Diag.Write("a janela do simulador não abriu: " + ex.Message);
            if (ReferenceEquals(view, _view))
                _iniciando = null;
        }
    }

    private static bool EhDoHost(string uri) =>
        Uri.TryCreate(uri, UriKind.Absolute, out var u) && u.Scheme == "https" && u.Host == Host;

    private void AoPedirRecurso(CoreWebView2WebResourceRequestedEventArgs e)
    {
        Uri uri;
        try { uri = new Uri(e.Request.Uri); }
        catch { e.Response = _env.CreateWebResourceResponse(null, 400, "Bad Request", ""); return; }
        if (uri.Scheme == "https" && uri.Host == Host && e.Request.Method == "GET")
        {
            string nome = uri.AbsolutePath.TrimStart('/');
            var stream = typeof(SimuladorWindow).Assembly.GetManifestResourceStream("simulador/" + nome);
            if (stream is not null)
            {
                string tipo = nome.EndsWith(".html") ? "text/html" : nome.EndsWith(".css") ? "text/css" : "text/javascript";
                e.Response = _env.CreateWebResourceResponse(stream, 200, "OK", "Content-Type: " + tipo + "; charset=utf-8\r\nCache-Control: no-store");
                return;
            }
        }
        if (uri.Scheme is "data" or "about")
            return;
        RedeRecusada++;
        e.Response = _env.CreateWebResourceResponse(null, 403, "Forbidden", "");
    }

    private void Enviar(object mensagem)
    {
        if (_view is null || _view.CoreWebView2 is not CoreWebView2 core || IsDisposed)
            return;
        core.PostWebMessageAsJson(JsonSerializer.Serialize(mensagem));
    }

    /// <summary>"Ligar o Modo assistente": liga e, quando termina, entrega as contas de novo (a página relê sozinha, sem a pessoa fechar e abrir a janela).</summary>
    private async Task LigarEAtualizarAsync()
    {
        try
        {
            await _ligarAssistente();
        }
        catch (Exception ex)
        {
            Diag.Write("ligar o Modo assistente pelo simulador falhou: " + ex.Message);
        }
        if (!IsDisposed && _pronta)
            EnviarContas();
    }

    private void EnviarContas() =>
        Enviar(new { t = "contas", lista = _contas().Select(c => new { n = c.Numero, nome = c.Nome, pronta = c.Pronta }).ToArray(), escolhas = _escolhas.Todas() });

    private void AoReceber(CoreWebView2WebMessageReceivedEventArgs e)
    {
        // Só a página do simulador fala com a gente.
        if (!e.Source.StartsWith("https://" + Host + "/", StringComparison.Ordinal))
            return;
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var m = doc.RootElement;
            switch (m.GetProperty("t").GetString())
            {
                case "pronto":
                    _pronta = true;
                    EnviarContas();
                    break;
                case "ler":
                    _ = LerAsync(m.GetProperty("conta").GetInt32());
                    break;
                case "responder":
                    if (_escolhas.Responder(m.GetProperty("pokemonId").GetInt64(), m.GetProperty("tipo").GetString() ?? "", m.GetProperty("valor")))
                        Enviar(new { t = "escolhas", escolhas = _escolhas.Todas() });
                    break;
                case "refazer":
                    _escolhas.Refazer(m.GetProperty("pokemonId").GetInt64());
                    Enviar(new { t = "escolhas", escolhas = _escolhas.Todas() });
                    break;
                case "ligar":
                    _ = LigarEAtualizarAsync();
                    break;
                case "fechar":
                    Fechar();
                    break;
            }
        }
        catch (Exception ex)
        {
            Diag.Write("mensagem do simulador ignorada: " + ex.Message);
        }
    }

    /// <summary>Lê o resumo de UMA conta (só leitura) e entrega à página. Se o pedido ficou velho (outro veio depois), descarta.</summary>
    private async Task LerAsync(int conta)
    {
        int meu = ++_pedido;
        if (conta is < 1 or > 4)
            return;
        (string? json, string motivo) = await _ler(conta);
        if (meu != _pedido || IsDisposed)
            return;
        JsonNode? snapshot = null;
        try { snapshot = json is null ? null : JsonNode.Parse(json); }
        catch { motivo = "sem-leitura"; }
        // Só vai à página o que ela usa (SimuladorFiltro): nada de nick, ouro, diamantes, nem o resto do estado da conta.
        Enviar(new { t = "dados", conta, snapshot = SimuladorFiltro.Filtrar(snapshot), motivo = snapshot is null ? motivo : "" });
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            if (_paiVigiado is not null)
                _paiVigiado.Resize -= AoRedimensionarODeck;
            _view?.Dispose();
        }
        base.Dispose(disposing);
    }
}
