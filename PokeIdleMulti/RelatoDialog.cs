using System.Text.Json;

namespace PokeIdleMulti;

/// <summary>
/// "Reportar bug / sugestão" (menu ⋯): a pessoa escolhe Bug ou Sugestão, escreve o texto e, no bug, vê a PRÉVIA do
/// diagnóstico que vai junto (marcado por padrão; dá para desmarcar). Nada sai antes de apertar Enviar.
/// </summary>
internal static class RelatoDialog
{
    /// <summary>Só para testes (--teste-relato=arquivo.json): preenche, grava a prévia e aperta Enviar sozinho.</summary>
    public static string? TesteArquivo { get; set; }

    public static void Show(IWin32Window owner, Func<string> buildDiagnostico)
    {
        using var form = new Form { Text = "Reportar bug / sugestão" };
        Ui.Dialog(form);
        var tipo = new UiSegment("Bug", "Sugestão");
        var texto = new UiField(multiline: true) { Size = new Size(540, 110) };
        var anexar = new UiSwitch("Anexar diagnóstico (só para bug)") { Checked = true };
        var previaTitulo = Ui.Label("O que será enviado junto (é só isto, e você pode desmarcar acima):", muted: true, small: true);
        var previa = new UiField(multiline: true) { Size = new Size(540, 170) };
        previa.Box.ReadOnly = true;
        previa.Box.Font = new Font("Consolas", 8.25F);
        var aviso = Ui.Label("Não escreva senhas nem dados pessoais. O relato vira uma issue pública no GitHub.", muted: true, small: true);
        var status = Ui.Label("", muted: true, small: true);
        var enviar = new UiButton("Enviar", UiLook.Primary);
        var cancelar = new UiButton("Cancelar", UiLook.Outline) { DialogResult = DialogResult.Cancel };
        var rodape = new UiFooter(Servidor.Configurado ? "Nada sai antes de você apertar Enviar." : "O envio ainda não está ativo nesta versão.", cancelar, enviar);

        var corpo = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, Padding = new Padding(18, 14, 18, 8), AutoScroll = false };
        corpo.Controls.Add(Ui.Label("O que é?", bold: true));
        corpo.Controls.Add(tipo);
        corpo.Controls.Add(Ui.Label("Conte o que aconteceu (ou a ideia)", bold: true));
        corpo.Controls.Add(texto);
        corpo.Controls.Add(aviso);
        corpo.Controls.Add(anexar);
        corpo.Controls.Add(previaTitulo);
        corpo.Controls.Add(previa);
        corpo.Controls.Add(status);
        form.Controls.Add(corpo);
        form.Controls.Add(rodape);
        form.ClientSize = new Size(580, 470 + rodape.Height);
        form.CancelButton = cancelar;

        string? diagnostico = null;
        bool EhBug() => tipo.SelectedIndex == 0;
        void Atualizar()
        {
            bool bug = EhBug();
            anexar.Visible = bug;
            bool mostrar = bug && anexar.Checked;
            previaTitulo.Visible = previa.Visible = mostrar;
            if (mostrar)
            {
                diagnostico ??= buildDiagnostico();
                if (previa.Text != diagnostico)
                    previa.Text = diagnostico;
            }
        }
        tipo.SelectedIndexChanged += (_, _) => Atualizar();
        anexar.CheckedChanged += (_, _) => Atualizar();
        form.Shown += (_, _) =>
        {
            Atualizar();
            texto.Box.Focus();
        };

        bool enviando = false;
        enviar.Click += async (_, _) =>
        {
            if (enviando)
                return;
            string conteudo = texto.Text.Trim();
            if (conteudo.Length < 5)
            {
                status.ForeColor = Ui.Warn;
                status.Text = "Escreva um pouco mais para eu entender.";
                return;
            }
            enviando = true;
            enviar.Enabled = false;
            status.ForeColor = Ui.Muted;
            status.Text = "Enviando…";
            string? anexo = EhBug() && anexar.Checked ? (diagnostico ??= buildDiagnostico()) : null;
            var resultado = await RelatoCliente.EnviarAsync(EhBug() ? "bug" : "sugestao", conteudo, anexo);
            status.ForeColor = resultado.Ok ? Ui.Ok : Ui.Warn;
            status.Text = resultado.Mensagem;
            if (TesteArquivo is not null)
                EscreverResultado(resultado);
            enviando = false;
            if (resultado.Ok)
            {
                if (TesteArquivo is not null)
                    form.DialogResult = DialogResult.OK;
                else
                {
                    DeckBox.Show(form, resultado.Mensagem, "Reportar bug / sugestão");
                    form.DialogResult = DialogResult.OK;
                }
            }
            else
                enviar.Enabled = true;
        };

        if (TesteArquivo is not null)
            form.Shown += (_, _) => RodarTeste(form, tipo, texto, anexar, previa, enviar);
        form.ShowDialog(owner);
    }

    // ---------- teste automático (só com --teste-relato) ----------

    private static void RodarTeste(Form form, UiSegment tipo, UiField texto, UiSwitch anexar, UiField previa, UiButton enviar)
    {
        var timer = new System.Windows.Forms.Timer { Interval = 700 };
        timer.Tick += (_, _) =>
        {
            timer.Stop();
            try
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(TesteArquivo!));
                var root = doc.RootElement;
                tipo.SelectedIndex = root.GetProperty("tipo").GetString() == "sugestao" ? 1 : 0;
                texto.Text = root.GetProperty("texto").GetString() ?? "";
                anexar.Checked = root.GetProperty("anexar").GetBoolean();
                string pasta = Path.GetDirectoryName(Path.GetFullPath(TesteArquivo!))!;
                File.WriteAllText(Path.Combine(pasta, "previa.txt"), previa.Visible ? previa.Text : "(sem prévia: diagnóstico desmarcado ou sugestão)");
                enviar.PerformClick();
            }
            catch (Exception e)
            {
                File.WriteAllText(Path.ChangeExtension(TesteArquivo!, ".erro.txt"), e.ToString());
                form.Close();
            }
        };
        timer.Start();
    }

    private static void EscreverResultado(RelatoCliente.Resultado r)
    {
        try
        {
            File.WriteAllText(Path.Combine(Path.GetDirectoryName(Path.GetFullPath(TesteArquivo!))!, "resultado.txt"),
                (r.Ok ? "OK " : "FALHOU ") + r.Mensagem + (r.Link is null ? "" : " " + r.Link));
        }
        catch (IOException)
        {
        }
    }
}
