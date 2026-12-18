namespace PokeIdleMulti;

/// <summary>"Conta aberta em outro lugar" (plano 1.0, marco 0.4 item 5): o estado visível, a janela única por conta e a contagem da noite.</summary>
internal sealed partial class DeckForm
{
    /// <summary>
    /// O aviso do jogo apareceu na conta (leitura periódica, só leitura). Registra no diário da noite (como "conta N", sem nick) e abre
    /// UMA janela por conta com "Retomar aqui" e "Deixar fechada". Nada recarrega sozinho.
    /// </summary>
    private void OnSessaoTomadaNova(AccountPane pane)
    {
        if (IsDisposed)
            return;
        _noite.Add("tomada", $"conta {pane.Index + 1}");
        if (_selfTest || !pane.Tomada.DevePerguntar)
            return;
        pane.Tomada.PerguntaAberta = true;
        try
        {
            BeginInvoke(() => PerguntarSessaoTomada(pane));
        }
        catch (Exception e) when (e is InvalidOperationException or ObjectDisposedException)
        {
            pane.Tomada.PerguntaAberta = false;
        }
    }

    private void PerguntarSessaoTomada(AccountPane pane)
    {
        try
        {
            if (IsDisposed || !pane.Tomada.Ativa)
                return; // o aviso já saiu sozinho enquanto a janela esperava a vez
            int escolha = DeckBox.Dois(this,
                $"A conta {pane.Index + 1} foi aberta em outro lugar.\n\n" +
                "O jogo só deixa um lugar por conta. Se você tomar a sessão de volta aqui, quem está no outro lugar é desconectado.\n\n" +
                "O PokeDeck não faz isso sozinho e não fica tentando de novo.",
                Text, "Retomar aqui", "Deixar fechada");
            if (escolha == 1)
            {
                if (pane.Tomada.Ativa)
                    pane.RetomarAqui();
            }
            else
                pane.Tomada.Dispensar();
        }
        finally
        {
            pane.Tomada.PerguntaAberta = false;
        }
        UpdateBar();
        if (_useHud)
            PushHud();
    }
}
