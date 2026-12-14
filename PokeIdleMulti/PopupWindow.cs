using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace PokeIdleMulti;

/// <summary>
/// Janela solta com uma página no mesmo perfil de uma conta: popups que o site abre (login com
/// Discord/Google, links) e os popups das extensões.
/// </summary>
internal sealed class PopupWindow : Form
{
    private readonly bool _closeOnDeactivate;
    private bool _closing;

    private PopupWindow(Size size, bool closeOnDeactivate)
    {
        _closeOnDeactivate = closeOnDeactivate;
        Text = "PokeDeck";
        Icon = Theme.AppIcon;
        BackColor = Theme.Back;
        StartPosition = FormStartPosition.Manual;
        ClientSize = size;
        if (closeOnDeactivate)
        {
            // Como o popup de extensão do Chrome: some quando você clica fora.
            FormBorderStyle = FormBorderStyle.SizableToolWindow;
            ShowInTaskbar = false;
        }
        Controls.Add(WebView);
    }

    public WebView2 WebView { get; } = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Theme.Back };

    public static async Task<PopupWindow> CreateAsync(
        CoreWebView2Environment env, string profile, Size size, bool closeOnDeactivate)
    {
        var popup = new PopupWindow(size, closeOnDeactivate);
        var options = env.CreateCoreWebView2ControllerOptions();
        options.ProfileName = profile;
        _ = popup.WebView.Handle;
        await popup.WebView.EnsureCoreWebView2Async(env, options);

        var core = popup.WebView.CoreWebView2;
        core.Settings.IsStatusBarEnabled = false;
        core.DocumentTitleChanged += (_, _) => popup.Text = core.DocumentTitle;
        core.WindowCloseRequested += (_, _) => popup.Close();
        core.NewWindowRequested += (_, e) => HandleNewWindow(env, profile, popup, e);
        if (!closeOnDeactivate)
        {
            // Popup de login: a janela pode abrir em "about:blank" e navegar depois, então CADA navegação (e redirecionamento) é conferida
            // com a mesma lista. Fora dela: cancela e, sendo http ou https, abre no navegador padrão (nunca dentro do perfil da conta).
            core.NavigationStarting += (_, e) =>
            {
                if (Seguranca.NavegacaoDePopupPermitida(e.Uri))
                    return;
                e.Cancel = true;
                AbrirNoNavegador(e.Uri);
                if (core.Source is "" or "about:blank")
                    popup.BeginInvoke(popup.Close);
            };
        }
        return popup;
    }

    /// <summary>
    /// Abre numa <see cref="PopupWindow"/> a janela que uma página pediu (window.open), no mesmo perfil,
    /// para o login por popup (Discord, Google, Twitch) devolver a sessão para quem abriu.
    /// </summary>
    public static async void HandleNewWindow(
        CoreWebView2Environment env, string profile, Form? owner, CoreWebView2NewWindowRequestedEventArgs e,
        Action<PopupWindow>? created = null)
    {
        // Só os sites do login e do jogo abrem janela dentro do perfil da conta (com a sessão dela); o resto vai para o navegador padrão.
        if (!Seguranca.NovaJanelaPermitida(e.Uri))
        {
            e.Handled = true;
            AbrirNoNavegador(e.Uri);
            return;
        }
        var deferral = e.GetDeferral();
        try
        {
            var features = e.WindowFeatures;
            var size = features.HasSize ? new Size((int)features.Width, (int)features.Height) : new Size(1000, 720);
            var popup = await CreateAsync(env, profile, size, closeOnDeactivate: false);
            var area = owner is null ? Screen.PrimaryScreen!.WorkingArea : Screen.FromControl(owner).WorkingArea;
            popup.Location = new Point(
                area.X + Math.Max(0, (area.Width - popup.Width) / 2),
                area.Y + Math.Max(0, (area.Height - popup.Height) / 2));
            e.NewWindow = popup.WebView.CoreWebView2;
            e.Handled = true;
            popup.Show(owner);
            created?.Invoke(popup);
        }
        catch
        {
            // Sem a janela própria, o WebView2 abre a dele.
        }
        finally
        {
            deferral.Complete();
        }
    }

    /// <summary>Abre o endereço no navegador padrão do Windows, só se for http ou https (nunca file:, javascript: ou programa).</summary>
    private static void AbrirNoNavegador(string uri)
    {
        if (!Uri.TryCreate(uri, UriKind.Absolute, out var u) || u.Scheme is not ("http" or "https"))
            return;
        try
        {
            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true });
        }
        catch
        {
            // Sem navegador padrão, o link simplesmente não abre.
        }
    }

    /// <summary>Encosta a janela logo abaixo de <paramref name="anchor"/> (canto direito), sem sair da tela.</summary>
    public void PlaceBelow(Point anchor)
    {
        var area = Screen.FromPoint(anchor).WorkingArea;
        Location = new Point(
            Math.Clamp(anchor.X - Width, area.Left, Math.Max(area.Left, area.Right - Width)),
            Math.Clamp(anchor.Y, area.Top, Math.Max(area.Top, area.Bottom - Height)));
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        Theme.DarkTitleBar(this);
    }

    protected override void OnDeactivate(EventArgs e)
    {
        base.OnDeactivate(e);
        if (_closeOnDeactivate && !_closing)
            BeginInvoke(Close);
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        _closing = true;
        base.OnFormClosing(e);
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        WebView.Dispose();
        base.OnFormClosed(e);
    }
}
