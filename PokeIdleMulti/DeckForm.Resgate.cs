namespace PokeIdleMulti;

/// <summary>
/// A escolha do Auto-resgate (bônus que cada conta resgata sozinha na Kick e na Twitch) nunca pode sumir sem ninguém ver:
/// toda mudança passa por <see cref="SetRedeem"/> (que registra a origem no registro dos resgates) e, se um valor definido
/// virar "nenhum" por outro caminho, <see cref="GuardRedeemChoices"/> devolve o valor e avisa (ordem ORDEM-KICK-RESGATE, K2).
/// Origem do problema (07/12/2026 ~23:24, dona do projeto): o "Não" do Auto-resgate da Kick na HUD apagava a escolha sem aviso nem rastro.
/// </summary>
internal sealed partial class DeckForm
{
    // O que cada conta tinha escolhido da última vez que alguém "assinou" a mudança (por conta).
    private readonly KickReward?[] _redeemKickKnown = new KickReward?[Accounts], _redeemTwitchKnown = new KickReward?[Accounts];

    // O que a pessoa tirou pelo menu (para o "voltar" da HUD): por conta, o último valor definido antes do "Não".
    private readonly KickReward?[] _redeemKickUndo = new KickReward?[Accounts], _redeemTwitchUndo = new KickReward?[Accounts];

    // Desligada no autoteste, onde as próprias provas mexem direto na configuração; o teste da guarda liga.
    private bool _redeemWatch;

    /// <summary>Quantas vezes a guarda devolveu uma escolha que sumiu sem pedido (autoteste).</summary>
    private int _redeemRestored;

    private void InitRedeemKnown()
    {
        _redeemWatch = !_selfTest;
        for (int i = 0; i < Accounts; i++)
        {
            _redeemKickKnown[i] = _config.RedeemKick[i];
            _redeemTwitchKnown[i] = _config.RedeemTwitch[i];
        }
    }

    private static string RewardName(KickReward? reward) => reward switch
    {
        KickReward.Xp => "XP", KickReward.Capture => "Captura", KickReward.Lure => "Shiny", _ => "nenhum",
    };

    /// <summary>Mudança do Auto-resgate de uma conta e site, com a origem no registro dos resgates.</summary>
    private void SetRedeem(int index, LiveSite site, KickReward? reward, string origin)
    {
        var values = site == LiveSite.Kick ? _config.RedeemKick : _config.RedeemTwitch;
        var known = site == LiveSite.Kick ? _redeemKickKnown : _redeemTwitchKnown;
        var undo = site == LiveSite.Kick ? _redeemKickUndo : _redeemTwitchUndo;
        var before = values[index];
        values[index] = reward;
        known[index] = reward;
        if (before == reward)
            return;
        if (reward is null && before is not null)
            undo[index] = before;
        else if (reward is not null)
            undo[index] = null;
        _redeemLog.Add(index, _config.AccountNames[index], site, $"Auto-resgate: {RewardName(before)} → {RewardName(reward)} ({origin})");
    }

    /// <summary>A janela Lives → Config devolveu as duas listas inteiras: registra o que mudou (e a origem) e passa a valer.</summary>
    private void AcceptRedeemLists(KickReward?[] kick, KickReward?[] twitch, string origin)
    {
        for (int i = 0; i < Accounts; i++)
        {
            SetRedeem(i, LiveSite.Kick, i < kick.Length ? kick[i] : null, origin);
            SetRedeem(i, LiveSite.Twitch, i < twitch.Length ? twitch[i] : null, origin);
        }
    }

    /// <summary>
    /// Antes de gravar o deck.json: se uma conta tinha escolha e agora não tem, sem passar por <see cref="SetRedeem"/>,
    /// ninguém pediu isso (não foi o menu, a janela nem a importação): devolve o valor, avisa na tela e escreve a origem no registro.
    /// </summary>
    private void GuardRedeemChoices(string origin = "gravação do deck")
    {
        if (!_redeemWatch)
            return;
        foreach (var site in new[] { LiveSite.Kick, LiveSite.Twitch })
        {
            var values = site == LiveSite.Kick ? _config.RedeemKick : _config.RedeemTwitch;
            var known = site == LiveSite.Kick ? _redeemKickKnown : _redeemTwitchKnown;
            for (int i = 0; i < Accounts; i++)
            {
                if (known[i] is KickReward was && values[i] is null)
                {
                    values[i] = was;
                    _redeemRestored++;
                    _redeemLog.Add(i, _config.AccountNames[i], site,
                        $"Auto-resgate: a escolha ({RewardName(was)}) sumiu sem ninguém pedir ({origin}); devolvi");
                    HudToast($"A escolha do Auto-resgate da {site} sumiu sozinha e eu devolvi ({RewardName(was)}). Veja o registro dos resgates.");
                }
                else
                {
                    known[i] = values[i];
                }
            }
        }
    }

    /// <summary>Quanto de cada site o menu Lives mostra para desfazer um "Não" (chave do bônus ou null).</summary>
    private string? RedeemUndoKey(int index, LiveSite site)
    {
        var undo = site == LiveSite.Kick ? _redeemKickUndo : _redeemTwitchUndo;
        var current = site == LiveSite.Kick ? _config.RedeemKick : _config.RedeemTwitch;
        return current[index] is null && undo[index] is KickReward r ? RewardKey(r) : null;
    }

    /// <summary>Importar do PokeMulti mexe direto na configuração: registra o que mudou no Auto-resgate e passa a valer.</summary>
    private bool ImportAccount()
    {
        var kick = _config.RedeemKick.ToArray();
        var twitch = _config.RedeemTwitch.ToArray();
        if (!ImportDialog.Show(this, _config, DataRoot))
            return false;
        for (int i = 0; i < Accounts; i++)
        {
            var (nowKick, nowTwitch) = (_config.RedeemKick[i], _config.RedeemTwitch[i]);
            _config.RedeemKick[i] = kick[i];
            _config.RedeemTwitch[i] = twitch[i];
            SetRedeem(i, LiveSite.Kick, nowKick, "importação do PokeMulti");
            SetRedeem(i, LiveSite.Twitch, nowTwitch, "importação do PokeMulti");
        }
        return true;
    }
}
