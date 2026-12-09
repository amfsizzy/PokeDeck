using System.Drawing.Drawing2D;

namespace PokeIdleMulti;

/// <summary>
/// O aviso do deck no canto da tela (no lugar do balão cinza do Windows): pequeno, roxo escuro com borda arredondada como a
/// <see cref="DeckBox"/>, no canto de baixo à direita acima da barra de tarefas. Não rouba o foco, some sozinho em ~5 s e, ao
/// clicar, chama <c>onClick</c> (o deck reabre). Só uma por vez.
/// </summary>
internal sealed class TrayToast : Form
{
    private const int WsExNoActivate = 0x08000000, WsExToolWindow = 0x80;
    private const int Pad = 12, IconSize = 28, TextWidth = 236, Margin = 14, Radius = 10, Seconds = 5;

    private static TrayToast? _current;

    private readonly string _title, _text;
    private readonly Action _onClick;
    private readonly System.Windows.Forms.Timer _timer = new() { Interval = Seconds * 1000 };
    private readonly Rectangle _titleRect, _textRect;
    private bool _hover;

    private TrayToast(string title, string text, Action onClick)
    {
        _title = title;
        _text = text;
        _onClick = onClick;
        Text = "PokeDeck aviso";
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        TopMost = true;
        BackColor = Ui.Back;
        SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true);

        const TextFormatFlags wrap = TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix;
        var titleSize = TextRenderer.MeasureText(title, Ui.Bold, new Size(TextWidth, int.MaxValue), wrap);
        var textSize = TextRenderer.MeasureText(text, Ui.Small, new Size(TextWidth, int.MaxValue), wrap);
        int x = Pad + IconSize + 10;
        _titleRect = new Rectangle(x, Pad, TextWidth, titleSize.Height);
        _textRect = new Rectangle(x, Pad + titleSize.Height + 2, TextWidth, textSize.Height);
        int height = Math.Max(IconSize, titleSize.Height + 2 + textSize.Height) + 2 * Pad;
        ClientSize = new Size(x + TextWidth + Pad, height);

        Cursor = Cursors.Hand;
        _timer.Tick += (_, _) => Dismiss();
        MouseEnter += (_, _) => SetHover(true);
        MouseLeave += (_, _) => SetHover(false);
        MouseClick += (_, e) =>
        {
            if (e.Button != MouseButtons.Left)
                return;
            var go = _onClick;
            Dismiss();
            go();
        };
        FormClosed += (_, _) =>
        {
            _timer.Dispose();
            if (ReferenceEquals(_current, this))
                _current = null;
        };
    }

    /// <summary>Mostra o aviso (na thread da tela). Um aviso novo troca o anterior.</summary>
    public static void Popup(string title, string text, Action onClick)
    {
        Clear();
        var toast = new TrayToast(title, text, onClick);
        _current = toast;
        var area = Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, 1280, 720);
        toast.Location = new Point(area.Right - toast.Width - Margin, area.Bottom - toast.Height - Margin);
        toast.Show();
        toast._timer.Start();
    }

    /// <summary>Tira o aviso da tela, se houver (ao voltar da bandeja ou sair).</summary>
    public static void Clear()
    {
        var old = _current;
        _current = null;
        if (old is { IsDisposed: false })
            old.Close();
    }

    private void Dismiss()
    {
        _timer.Stop();
        if (!IsDisposed)
            Close();
    }

    private void SetHover(bool on)
    {
        if (_hover == on)
            return;
        _hover = on;
        Invalidate();
    }

    protected override bool ShowWithoutActivation => true;

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            cp.ExStyle |= WsExNoActivate | WsExToolWindow;
            return cp;
        }
    }

    protected override void OnSizeChanged(EventArgs e)
    {
        base.OnSizeChanged(e);
        using var path = Ui.Round(new RectangleF(0, 0, Width, Height), Radius);
        Region?.Dispose();
        Region = new Region(path);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        var fill = _hover ? Ui.Mix(Ui.Accent, Ui.Card, .14) : Ui.Card;
        Ui.Box(g, ClientRectangle, Radius, fill, Ui.Accent, Ui.Back);
        var old = g.InterpolationMode;
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        using (var icon = new Icon(Theme.AppIcon, IconSize, IconSize))
            g.DrawIcon(icon, new Rectangle(Pad, Pad, IconSize, IconSize));
        g.InterpolationMode = old;
        const TextFormatFlags flags = TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix | TextFormatFlags.Left | TextFormatFlags.Top;
        TextRenderer.DrawText(g, _title, Ui.Bold, _titleRect, Ui.Text, fill, flags);
        TextRenderer.DrawText(g, _text, Ui.Small, _textRect, Ui.Muted, fill, flags);
    }
}
