using System.Text.Json;

namespace PokeIdleMulti;

/// <summary>
/// "Reportar bug / sugestão" (menu ⋯): a pessoa escolhe Bug ou Sugestão, escreve o texto e aperta "Ver prévia". A prévia mostra
/// EXATAMENTE o que vira a issue pública: o texto já limpo (e-mail, caminho, chave e nicks conhecidos viram [marcas], com aviso do que foi
/// trocado) e, no bug, o diagnóstico limpo (marcado por padrão; dá para desmarcar). O botão Enviar só liga depois da prévia, volta a desligar
/// se o texto mudar, e ainda pede uma confirmação ("isto fica público"). Nada sai antes disso, e nada é apagado em silêncio.
/// D13 (dona do projeto 15/12, troca o "bloquear direto"): trecho SUSPEITO (a palavra depois de "senha é", "nick:", "apelido", ou 11 dígitos) é DESTACADO na prévia,
/// com o motivo, e a janela pergunta "Isso é uma senha ou um nick?". "Sim, é" troca o trecho por [removido] (todas as vezes que ele aparece); "Não é" deixa como está.
/// O Enviar só liga depois que todas as perguntas forem respondidas.
/// </summary>
internal static class RelatoDialog
{
    /// <summary>Só para testes (--teste-relato=arquivo.json): preenche, grava a prévia e aperta Enviar sozinho (a confirmação também é aceita sozinha).</summary>
    public static string? TesteArquivo { get; set; }

    /// <summary>O que a prévia mostra para o texto (e o que será enviado): a limpeza sem nenhuma interface, para poder ser provada por teste.</summary>
    internal static string MontarPrevia(RelatoLimpeza.Resultado texto, string? diagnostico, IReadOnlyList<bool?>? respostas = null)
    {
        var sb = new System.Text.StringBuilder();
        sb.AppendLine("— Seu texto —");
        sb.AppendLine(respostas is null ? texto.Texto : texto.TextoFinal(respostas));
        if (!string.IsNullOrEmpty(diagnostico))
        {
            sb.AppendLine();
            sb.AppendLine("— Diagnóstico anexado —");
            sb.Append(diagnostico);
        }
        return sb.ToString();
    }

    /// <summary>Altura mínima de cada botão de resposta e de cada linha de pergunta (área de clique de pelo menos 32 px).</summary>
    internal const int AlturaBotao = 32;

    public static void Show(IWin32Window owner, Func<string> buildDiagnostico, Func<string, RelatoLimpeza.Resultado>? limparTexto = null)
    {
        limparTexto ??= t => RelatoLimpeza.Limpar(t, DiagLimpo.Secrets.ForThisPc(Array.Empty<string?>()));
        using var form = new Form { Text = "Reportar bug / sugestão" };
        Ui.Dialog(form);
        var tipo = new UiSegment("Bug", "Sugestão");
        var texto = new UiField(multiline: true) { Size = new Size(540, 90) };
        var anexar = new UiSwitch("Anexar diagnóstico (só para bug)") { Checked = true };
        var aviso = Ui.Label("Não escreva senhas nem dados pessoais. O relato vira uma issue pública no GitHub.", muted: true, small: true);
        var verPrevia = new UiButton("Ver prévia", UiLook.Primary);
        var previaTitulo = Ui.Label("Isto é exatamente o que vai ser publicado:", muted: true, small: true);
        var previa = new PreviaBox { Size = new Size(540, 150) };
        var limpezaAviso = Ui.Label("", muted: true, small: true);
        limpezaAviso.AutoSize = false;
        limpezaAviso.Size = new Size(540, 32);
        var perguntas = new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoScroll = true, Size = new Size(540, 150), Margin = new Padding(0, 2, 0, 2) };
        var status = Ui.Label("", muted: true, small: true);
        var enviar = new UiButton("Enviar", UiLook.Primary) { Enabled = false };
        var cancelar = new UiButton("Cancelar", UiLook.Outline) { DialogResult = DialogResult.Cancel };
        var rodape = new UiFooter(Servidor.Configurado ? "Nada sai antes da prévia e da sua confirmação." : "O envio ainda não está ativo nesta versão.", cancelar, enviar);

        var corpo = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, Padding = new Padding(18, 12, 18, 8), AutoScroll = false };
        corpo.Controls.Add(Ui.Label("O que é?", bold: true));
        corpo.Controls.Add(tipo);
        corpo.Controls.Add(Ui.Label("Conte o que aconteceu (ou a ideia)", bold: true));
        corpo.Controls.Add(texto);
        corpo.Controls.Add(aviso);
        corpo.Controls.Add(anexar);
        corpo.Controls.Add(verPrevia);
        corpo.Controls.Add(previaTitulo);
        corpo.Controls.Add(previa);
        corpo.Controls.Add(limpezaAviso);
        corpo.Controls.Add(perguntas);
        corpo.Controls.Add(status);
        form.Controls.Add(corpo);
        form.Controls.Add(rodape);
        form.ClientSize = new Size(580, 700 + rodape.Height);
        form.CancelButton = cancelar;

        string? diagnostico = null;
        RelatoLimpeza.Resultado? limpo = null; // o que a prévia mostrou: é só isto que pode ser enviado
        var respostas = new List<bool?>();      // uma por trecho suspeito: true = é senha/nick (vira [removido]), false = não é, null = ainda não respondeu
        var botoes = new List<(UiButton Sim, UiButton Nao)>();
        bool enviando = false;                  // durante o envio, responder ou mexer na prévia não religa o Enviar
        bool EhBug() => tipo.SelectedIndex == 0;
        string? Anexo() => EhBug() && anexar.Checked ? (diagnostico ??= buildDiagnostico()) : null;

        // Qualquer mudança invalida a prévia: o Enviar desliga até a pessoa ver de novo.
        void Invalidar()
        {
            limpo = null;
            respostas.Clear();
            botoes.Clear();
            perguntas.Controls.Clear();
            enviar.Enabled = false;
            previaTitulo.Visible = previa.Visible = limpezaAviso.Visible = perguntas.Visible = false;
            status.Text = "";
            anexar.Visible = EhBug();
        }

        // Redesenha a prévia (trechos destacados ou já resolvidos), o aviso de pendência e o botão Enviar.
        void Atualizar()
        {
            if (limpo is null || enviando)
                return;
            previa.Mostrar(limpo, respostas, Anexo());
            for (int i = 0; i < botoes.Count; i++)
            {
                botoes[i].Sim.Look = respostas[i] == true ? UiLook.DangerFill : UiLook.Outline;
                botoes[i].Nao.Look = respostas[i] == false ? UiLook.Primary : UiLook.Outline;
            }
            status.ForeColor = Ui.Warn;
            status.Text = limpo.Pendencia(respostas);
            enviar.Enabled = limpo.PodeEnviarCom(respostas);
        }

        void Perguntar(RelatoLimpeza.Resultado r)
        {
            perguntas.SuspendLayout();
            for (int i = 0; i < r.Suspeitos.Count; i++)
            {
                int idx = i;
                var s = r.Suspeitos[i];
                respostas.Add(null);
                var linha = new Panel { Size = new Size(516, 58), Margin = new Padding(0, 0, 0, 4), BackColor = Ui.Mix(Ui.Warn, Ui.Field, .10) };
                var titulo = Ui.Label(s.Pergunta, small: true, bold: true);
                titulo.Location = new Point(8, 5);
                string trecho = s.Valor.Length > 40 ? s.Valor[..40] + "…" : s.Valor;
                var motivo = Ui.Label($"“{trecho}”: {s.Motivo}", muted: true, small: true);
                motivo.AutoSize = false;
                motivo.AutoEllipsis = true;
                motivo.Size = new Size(318, 32);
                motivo.Location = new Point(8, 23);
                var sim = new UiButton("Sim, é", UiLook.Outline) { Size = new Size(88, AlturaBotao), Location = new Point(332, 13), Margin = Padding.Empty };
                var nao = new UiButton("Não é", UiLook.Outline) { Size = new Size(88, AlturaBotao), Location = new Point(424, 13), Margin = Padding.Empty };
                sim.Click += (_, _) => { if (enviando) return; respostas[idx] = true; Atualizar(); };
                nao.Click += (_, _) => { if (enviando) return; respostas[idx] = false; Atualizar(); };
                linha.Controls.AddRange(new Control[] { titulo, motivo, sim, nao });
                botoes.Add((sim, nao));
                perguntas.Controls.Add(linha);
            }
            perguntas.Height = Math.Min(r.Suspeitos.Count, 3) * 62 + 4;
            perguntas.ResumeLayout();
        }

        void MostrarPrevia()
        {
            string conteudo = texto.Text.Trim();
            if (conteudo.Length < 5)
            {
                status.ForeColor = Ui.Warn;
                status.Text = "Escreva um pouco mais para eu entender.";
                return;
            }
            var r = limparTexto(conteudo);
            Invalidar();
            status.Text = ""; // um "Escreva um pouco mais" de antes não fica junto do aviso
            previaTitulo.Visible = previa.Visible = true;
            limpezaAviso.Visible = true;
            if (r.Recusado)
            {
                previa.Mostrar(r, new List<bool?>(), Anexo());
                limpezaAviso.ForeColor = Ui.Warn;
                limpezaAviso.Text = "Não consegui limpar este texto com segurança. Escreva de novo com menos símbolos.";
                return;
            }
            limpo = r;
            // D13: trecho suspeito NÃO bloqueia: é destacado na prévia e a pessoa responde "é senha ou nick?" antes de enviar.
            string trocado = r.Total > 0 ? "Troquei no seu texto: " + r.Resumo() + ". Eles aparecem como [marcas] acima e é isso que será publicado." : "";
            if (r.Suspeitos.Count > 0)
            {
                limpezaAviso.ForeColor = Ui.Warn;
                limpezaAviso.Text = (r.Suspeitos.Count == 1 ? "Destaquei 1 trecho que pode ser dado pessoal (senha, nick, documento ou telefone)." : $"Destaquei {r.Suspeitos.Count} trechos que podem ser dado pessoal (senha, nick, documento ou telefone).") + " Responda abaixo; o envio só libera depois. " + trocado;
                perguntas.Visible = true;
                Perguntar(r);
            }
            else
            {
                limpezaAviso.ForeColor = r.Total > 0 ? Ui.Warn : Ui.Muted;
                limpezaAviso.Text = r.Total > 0 ? trocado : "Não achei e-mail, caminho de arquivo, chave nem nick no seu texto.";
            }
            Atualizar();
            if (r.Suspeitos.Count == 0)
                previa.Mostrar(r, respostas, Anexo());
        }
        tipo.SelectedIndexChanged += (_, _) => Invalidar();
        anexar.CheckedChanged += (_, _) => Invalidar();
        texto.Box.TextChanged += (_, _) => { if (limpo is not null) Invalidar(); };
        verPrevia.Click += (_, _) => MostrarPrevia();
        form.Shown += (_, _) =>
        {
            Invalidar();
            texto.Box.Focus();
        };

        enviar.Click += async (_, _) =>
        {
            if (enviando || limpo is null || !limpo.PodeEnviarCom(respostas))
                return; // sem prévia vista e sem todas as perguntas respondidas não envia (D13)
            string final = limpo.TextoFinal(respostas);
            // Aviso com confirmação: sempre, e mais claro quando algo foi trocado. Nunca apaga em silêncio, nunca publica sem a pessoa dizer sim.
            string pergunta = limpo.Confirmacao(respostas);
            if (TesteArquivo is null && !DeckBox.Confirm(form, pergunta, "Enviar relato", "Enviar"))
                return;
            enviando = true;
            enviar.Enabled = false;
            status.ForeColor = Ui.Muted;
            status.Text = "Enviando…";
            var resultado = await RelatoCliente.EnviarAsync(EhBug() ? "bug" : "sugestao", final, Anexo(), revisado: true);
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
            form.Shown += (_, _) => RodarTeste(form, tipo, texto, anexar, previa, verPrevia, enviar, botoes, () => perguntas.Controls.Cast<Control>().ToList());
        form.ShowDialog(owner);
    }

    /// <summary>
    /// A prévia: o texto com cada trecho suspeito DESTACADO (amarelo enquanto não foi respondido, vermelho riscado como [removido] se a pessoa disse "é",
    /// verde se disse "não é"). O texto da caixa é sempre o que vai ser publicado com as respostas de agora.
    /// </summary>
    private sealed class PreviaBox : Panel
    {
        private readonly RichTextBox _box = new()
        {
            ReadOnly = true,
            BorderStyle = BorderStyle.None,
            Multiline = true,
            ScrollBars = RichTextBoxScrollBars.Vertical,
            Font = new Font("Consolas", 8.25F),
            BackColor = Ui.Field,
            ForeColor = Ui.Text,
            DetectUrls = false,
            Dock = DockStyle.Fill,
        };

        public PreviaBox()
        {
            BackColor = Ui.Field;
            Padding = new Padding(9, 6, 2, 6);
            Ui.DarkScroll(_box);
            Controls.Add(_box);
        }

        /// <summary>O texto de agora (para o teste automático gravar).</summary>
        public string Conteudo => _box.Text;

        public void Mostrar(RelatoLimpeza.Resultado r, IReadOnlyList<bool?> respostas, string? diagnostico)
        {
            _box.Clear();
            Adicionar("— Seu texto —\n", Ui.Muted, Color.Empty, FontStyle.Regular);
            foreach (var p in r.Pedacos(respostas))
            {
                if (p.Suspeito < 0)
                {
                    Adicionar(p.Texto, Ui.Text, Color.Empty, FontStyle.Regular);
                    continue;
                }
                bool? resp = p.Suspeito < respostas.Count ? respostas[p.Suspeito] : null;
                if (resp == true)
                    Adicionar(p.Texto, Color.FromArgb(255, 143, 130), Ui.Mix(Ui.Bad, Ui.Field, .25), FontStyle.Bold);
                else if (resp == false)
                    Adicionar(p.Texto, Ui.Text, Ui.Mix(Ui.Ok, Ui.Field, .25), FontStyle.Regular);
                else
                    Adicionar(p.Texto, Color.White, Ui.Mix(Ui.Warn, Ui.Field, .55), FontStyle.Bold);
            }
            Adicionar("\n", Ui.Text, Color.Empty, FontStyle.Regular);
            if (!string.IsNullOrEmpty(diagnostico))
            {
                Adicionar("\n— Diagnóstico anexado —\n", Ui.Muted, Color.Empty, FontStyle.Regular);
                Adicionar(diagnostico, Ui.Text, Color.Empty, FontStyle.Regular);
            }
            _box.SelectionStart = 0;
            _box.ScrollToCaret();
        }

        private void Adicionar(string trecho, Color tinta, Color fundo, FontStyle estilo)
        {
            int ini = _box.TextLength;
            _box.AppendText(trecho);
            _box.Select(ini, trecho.Length);
            _box.SelectionColor = tinta;
            _box.SelectionBackColor = fundo.IsEmpty ? Ui.Field : fundo;
            _box.SelectionFont = new Font(_box.Font, estilo);
            _box.Select(_box.TextLength, 0);
        }

        public override string Text => _box.Text;
    }

    // ---------- teste automático (só com --teste-relato) ----------

    /// <summary>
    /// O arquivo do teste: { tipo, texto, anexar, respostas?: ["sim","nao"], captura?: "tela.png", enviar?: false }.
    /// Sem "respostas" as perguntas ficam em aberto (o Enviar fica desligado, como a pessoa veria); "captura" grava um PNG da janela; "enviar": false não aperta Enviar.
    /// </summary>
    private static void RodarTeste(Form form, UiSegment tipo, UiField texto, UiSwitch anexar, PreviaBox previa, UiButton verPrevia, UiButton enviar,
        List<(UiButton Sim, UiButton Nao)> botoes, Func<List<Control>> linhas)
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
                // Prova da ordem: com a prévia ainda não vista, o Enviar está desligado.
                File.WriteAllText(Path.Combine(pasta, "enviar-antes-da-previa.txt"), enviar.Enabled ? "LIGADO (errado)" : "desligado");
                verPrevia.PerformClick();
                File.WriteAllText(Path.Combine(pasta, "previa.txt"), previa.Visible ? previa.Conteudo : "(sem prévia)");
                File.WriteAllText(Path.Combine(pasta, "enviar-com-perguntas-abertas.txt"), botoes.Count == 0 ? "(sem perguntas)" : enviar.Enabled ? "LIGADO (errado)" : "desligado");
                if (root.TryGetProperty("captura", out var cap) && cap.ValueKind == JsonValueKind.String)
                    Capturar(form, Path.Combine(pasta, cap.GetString()!));
                if (root.TryGetProperty("respostas", out var resp) && resp.ValueKind == JsonValueKind.Array)
                {
                    int i = 0;
                    foreach (var r in resp.EnumerateArray())
                    {
                        if (i >= botoes.Count)
                            break;
                        (r.GetString() == "sim" ? botoes[i].Sim : botoes[i].Nao).PerformClick();
                        i++;
                    }
                    File.WriteAllText(Path.Combine(pasta, "previa-respondida.txt"), previa.Conteudo);
                    if (root.TryGetProperty("captura2", out var cap2) && cap2.ValueKind == JsonValueKind.String)
                        Capturar(form, Path.Combine(pasta, cap2.GetString()!));
                }
                if (root.TryGetProperty("enviar", out var env) && env.ValueKind == JsonValueKind.False)
                {
                    form.Close();
                    return;
                }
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

    private static void Capturar(Form form, string arquivo)
    {
        form.Refresh();
        using var bmp = new Bitmap(form.Width, form.Height);
        form.DrawToBitmap(bmp, new Rectangle(0, 0, form.Width, form.Height));
        bmp.Save(arquivo, System.Drawing.Imaging.ImageFormat.Png);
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
