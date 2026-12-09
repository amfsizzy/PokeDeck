namespace PokeIdleMulti;

/// <summary>"Importar do PokeMulti": escolhe uma conta do PokeMulti e um espaço livre deste deck, e COPIA (nunca move).</summary>
internal static class ImportDialog
{
    /// <summary>Mostra a janela; devolve true se copiou (o deck precisa salvar a configuração e ligar o espaço).</summary>
    public static bool Show(IWin32Window owner, DeckConfig config, string dataRoot)
    {
        string source = MultiImport.DefaultSource;
        if (!File.Exists(Path.Combine(source, "deck.json")))
        {
            DeckBox.Show(owner, "Não achei o PokeMulti neste computador.\n\nProcurei em " + source, "Importar do PokeMulti", DeckBoxIcon.Warn);
            return false;
        }
        // Só espaços desligados (⏻) e sem perfil: um perfil aberto não pode ser trocado por baixo do navegador.
        var free = Enumerable.Range(0, 4).Where(i => config.Off[i]
            && !Directory.Exists(Path.Combine(dataRoot, "WebView2", "EBWebView", $"WV2Profile_conta{i + 1}"))).ToList();
        if (free.Count == 0)
        {
            DeckBox.Show(owner, "Não há espaço livre para importar.\n\nDesligue (⏻) uma conta que nunca foi aberta neste deck e tente de novo. " +
                "A importação só copia: o PokeMulti não é mexido.", "Importar do PokeMulti", DeckBoxIcon.Info);
            return false;
        }

        using var form = new Form { Text = "Importar do PokeMulti" };
        Ui.Dialog(form);
        var names = MultiImport.AccountNames(source);
        var from = new UiSelect { Width = 300 };
        from.Items.AddRange(names.Select((n, i) => $"{i + 1} · {n}").Cast<object>().ToArray());
        from.SelectedIndex = names.Length > 1 ? 1 : 0;
        var to = new UiSelect { Width = 300 };
        to.Items.AddRange(free.Select(i => $"Espaço {i + 1}").Cast<object>().ToArray());
        to.SelectedIndex = 0;
        var go = new UiButton("Copiar", UiLook.Primary) { DialogResult = DialogResult.OK };
        var cancel = new UiButton("Cancelar", UiLook.Outline) { DialogResult = DialogResult.Cancel };
        var footer = new UiFooter("Só copia: o PokeMulti continua como está.", cancel, go);
        var body = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, Padding = new Padding(18, 14, 18, 8) };
        body.Controls.Add(Ui.Label("Conta do PokeMulti", bold: true));
        body.Controls.Add(from);
        body.Controls.Add(Ui.Label("Vai para este espaço do PokeDeck", bold: true));
        body.Controls.Add(to);
        form.Controls.Add(body);
        form.Controls.Add(footer);
        form.ClientSize = new Size(360, 190 + footer.Height);
        form.AcceptButton = go;
        form.CancelButton = cancel;
        if (form.ShowDialog(owner) != DialogResult.OK)
            return false;

        try
        {
            var result = MultiImport.Import(source, dataRoot, from.SelectedIndex, free[to.SelectedIndex], false, false, config);
            Diag.Write($"importou do PokeMulti \"{result.Account}\": {result.Files} arquivos, {result.Skipped} travados ignorados");
            DeckBox.Show(owner, $"Conta \"{result.Account}\" copiada.\n\nLigue o espaço {free[to.SelectedIndex] + 1} no ⏻ para abrir. " +
                $"{result.Files} arquivos copiados, {result.Skipped} ignorados por estarem em uso.", "Importar do PokeMulti");
            return true;
        }
        catch (Exception e)
        {
            Diag.Write("importar do PokeMulti falhou: " + e.Message);
            DeckBox.Show(owner, "Não deu para importar.\n\n" + e.Message, "Importar do PokeMulti", DeckBoxIcon.Error);
            return false;
        }
    }
}
