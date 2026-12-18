namespace PokeIdleMulti;

/// <summary>"Ver o que seria enviado" (Configurações): em cima, o que vai e o que não vai em português simples; embaixo, o JSON exato num bloco recolhível (fechado). Só mostra, não envia nada.</summary>
internal static class MedicaoPrevia
{
    private const int AlturaTecnico = 170;

    public static void Show(IWin32Window owner, string titulo, MedicaoEnvio.PreviaDupla previa)
    {
        using var form = Montar(titulo, previa, out _);
        form.ShowDialog(owner);
    }

    private static string ParaCaixa(string texto) => texto.Replace("\r\n", "\n").Replace("\n", "\r\n");

    /// <summary>Monta a janela (sem abrir). <paramref name="alternar"/> abre/fecha o bloco técnico.</summary>
    internal static Form Montar(string titulo, MedicaoEnvio.PreviaDupla previa, out Action alternar)
    {
        var form = new Form { Text = titulo };
        Ui.Dialog(form);
        var legivel = new UiField(multiline: true) { Size = new Size(560, 250) };
        legivel.Box.ReadOnly = true;
        legivel.Text = ParaCaixa(previa.Legivel);
        var tecnico = new UiField(multiline: true) { Size = new Size(560, AlturaTecnico), Visible = false };
        tecnico.Box.ReadOnly = true;
        tecnico.Box.Font = new Font("Consolas", 8.25F);
        tecnico.Text = ParaCaixa(previa.Tecnico);
        var ver = new UiButton("▸ Ver dados técnicos", UiLook.Outline) { Width = 200, Margin = new Padding(0, 8, 0, 6) };
        var fechar = new UiButton("Fechar", UiLook.Primary) { DialogResult = DialogResult.OK };
        var rodape = new UiFooter("Esta janela só mostra. Nada sai por aqui.", fechar);
        var corpo = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, Padding = new Padding(18, 14, 18, 8) };
        corpo.Controls.Add(Ui.Label(titulo + ": o que é enviado", bold: true));
        corpo.Controls.Add(legivel);
        corpo.Controls.Add(ver);
        corpo.Controls.Add(tecnico);
        form.Controls.Add(corpo);
        form.Controls.Add(rodape);
        int baixo = 320 + 40 + rodape.Height;
        form.ClientSize = new Size(600, baixo);
        Action abrirFechar = () =>
        {
            tecnico.Visible = !tecnico.Visible;
            ver.Text = tecnico.Visible ? "▾ Esconder dados técnicos" : "▸ Ver dados técnicos";
            form.ClientSize = new Size(600, baixo + (tecnico.Visible ? AlturaTecnico + 10 : 0));
        };
        alternar = abrirFechar;
        ver.Click += (_, _) => abrirFechar();
        form.AcceptButton = fechar;
        form.CancelButton = fechar;
        return form;
    }
}
