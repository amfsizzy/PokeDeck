namespace PokeIdleMulti;

/// <summary>"Ver o que seria enviado" (Configurações): mostra o JSON exato do próximo lote de medições, só para ler. Não envia nada.</summary>
internal static class MedicaoPrevia
{
    /// <summary>Só para testes (--teste-previa=arquivo): grava o texto da prévia no arquivo e não abre a janela.</summary>
    public static void Show(IWin32Window owner, string texto)
    {
        using var form = new Form { Text = "O que seria enviado" };
        Ui.Dialog(form);
        var caixa = new UiField(multiline: true) { Size = new Size(560, 330) };
        caixa.Box.ReadOnly = true;
        caixa.Box.Font = new Font("Consolas", 8.25F);
        caixa.Text = texto.Replace("\r\n", "\n").Replace("\n", "\r\n");
        var fechar = new UiButton("Fechar", UiLook.Primary) { DialogResult = DialogResult.OK };
        var rodape = new UiFooter("Esta janela só mostra. Nada sai por aqui.", fechar);
        var corpo = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, Padding = new Padding(18, 14, 18, 8) };
        corpo.Controls.Add(Ui.Label("Ajudar a calibrar o simulador: o lote de medições", bold: true));
        corpo.Controls.Add(caixa);
        form.Controls.Add(corpo);
        form.Controls.Add(rodape);
        form.ClientSize = new Size(600, 400 + rodape.Height);
        form.AcceptButton = fechar;
        form.CancelButton = fechar;
        form.ShowDialog(owner);
    }
}
