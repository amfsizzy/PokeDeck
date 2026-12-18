namespace PokeIdleMulti;

/// <summary>A área "Versão" do menu ⋯: ver a versão, procurar atualização, atualizar e voltar para a versão guardada (<see cref="Atualizador"/>).</summary>
internal sealed partial class DeckForm
{
    private Atualizador.Release? _verNova;
    private string _verMsg = "";
    private bool _verBusy;
    /// <summary>Aviso roxo "Versão nova disponível" na HUD: ligado quando o deck acha uma versão ainda não avisada, desligado ao dispensar ou atualizar.</summary>
    private bool _verAviso;

    /// <summary>De quanto em quanto tempo a checagem automática procura versão nova com o app aberto (6 h; no build de TESTE dá para encurtar com --versao-intervalo-seg=N).</summary>
    private static readonly TimeSpan VersaoIntervalo = LerVersaoIntervalo();

    private static TimeSpan LerVersaoIntervalo()
    {
#if TESTE
        foreach (var arg in Environment.GetCommandLineArgs())
            if (arg.StartsWith("--versao-intervalo-seg=", StringComparison.Ordinal)
                && int.TryParse(arg["--versao-intervalo-seg=".Length..], out int seg) && seg > 0)
                return TimeSpan.FromSeconds(seg);
#endif
        return TimeSpan.FromHours(6);
    }

    private object BuildVersaoState()
    {
        var anterior = Atualizador.Anterior();
        return new
        {
            atual = Atualizador.Rotulo,
            nova = _verNova?.Versao,
            msg = _verMsg,
            busy = _verBusy,
            anterior = anterior?.Versao,
            aviso = _verAviso,
        };
    }

    /// <summary>Ao abrir e depois a cada 6 h com o app aberto (também na bandeja): só AVISA (nunca instala sozinha). Sem rede, fica quieta e tenta de novo na próxima volta.</summary>
    private async Task VersaoChecagemDiariaAsync()
    {
        if (_selfTest)
            return;
        await Task.Delay(TimeSpan.FromSeconds(AppPaths.CustomDir ? 5 : 45));
        var volta = TimeSpan.FromMilliseconds(Math.Min(TimeSpan.FromMinutes(10).TotalMilliseconds, VersaoIntervalo.TotalMilliseconds / 2));
        while (!_exiting && !IsDisposed)
        {
            long agora = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            if (agora - _config.VersaoChecadaEm >= VersaoIntervalo.TotalMilliseconds)
                await ProcurarVersaoAsync(false);
            await Task.Delay(volta);
        }
    }

    private async Task ProcurarVersaoAsync(bool manual)
    {
        if (_verBusy)
            return;
        _verBusy = true;
        if (manual)
            _verMsg = "Procurando…";
        PushHud();
        try
        {
            var (result, nova, msg) = await Atualizador.ProcurarAsync();
            if (result != Atualizador.Resultado.SemRede)
            {
                _config.VersaoChecadaEm = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                SaveConfig();
            }
            _verNova = nova;
            if (manual || result == Atualizador.Resultado.Nova)
                _verMsg = msg;
            else if (result != Atualizador.Resultado.Nova)
                _verMsg = "";
            if (manual && result == Atualizador.Resultado.Nova && nova!.Versao != _config.VersaoAvisada)
            {
                // Quem procurou na mão já viu a versão nova: não avisa de novo sozinho.
                _config.VersaoAvisada = nova.Versao;
                SaveConfig();
            }
            if (!manual && result == Atualizador.Resultado.Nova && nova!.Versao != _config.VersaoAvisada)
                AvisarVersaoNova(nova.Versao);
        }
        finally
        {
            _verBusy = false;
            PushHud(true);
        }
    }

    /// <summary>Avisa UMA vez por versão: aviso roxo na HUD e, se o deck está na bandeja, o aviso que abre o deck ao clicar.</summary>
    private void AvisarVersaoNova(string versao)
    {
        _config.VersaoAvisada = versao;
        SaveConfig();
        _verAviso = true;
        Diag.Write("aviso de versão nova " + versao + (_inTray ? " (bandeja)" : " (HUD)"));
        if (_inTray)
            TrayToast.Popup("Versão nova do PokeDeck", "A versão " + versao + " está disponível. Clique aqui para abrir.", () => LeaveTray(false));
    }

    private async Task AtualizarVersaoAsync()
    {
        _verAviso = false;
        if (_verBusy || _verNova is not { } rel)
        {
            PushHud(true);
            return;
        }
        if (Atualizador.RespostaTeste == 0 && !DeckBox.Confirm(this,
                $"Atualizar o PokeDeck para a versão {rel.Versao}?\n\nO deck guarda a versão atual (e as suas configurações) para você poder voltar, fecha e abre de novo na versão nova.",
                "PokeDeck", "Atualizar"))
            return;
        _verBusy = true;
        _verMsg = "Baixando a versão " + rel.Versao + "…";
        PushHud(true);
        try
        {
            var (file, erro, hashBaixado) = await Atualizador.BaixarAsync(rel);
            if (file is null)
            {
                _verMsg = erro ?? "Não consegui atualizar. Nada foi trocado.";
                return;
            }
            SaveConfig();
            try
            {
                Atualizador.GuardarAtual(_configPath);
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException)
            {
                _verMsg = "Não consegui guardar a versão atual (" + e.Message + "). Nada foi trocado.";
                return;
            }
            _noite.Add("ev", b: "atualizando para a versão " + rel.Versao);
            if (!Atualizador.LancarTroca(file, null, _configPath, hashBaixado))
            {
                _verMsg = "Não consegui preparar a troca. Nada foi trocado.";
                return;
            }
            _verMsg = "Fechando para trocar…";
            PushHud(true);
            _exiting = true;
            Close();
        }
        finally
        {
            if (!_exiting)
            {
                _verBusy = false;
                PushHud(true);
            }
        }
    }

    private void VoltarVersao()
    {
        if (_verBusy)
            return;
        var anterior = Atualizador.Anterior();
        if (anterior is not { } prev)
        {
            _verMsg = "Não há versão anterior guardada.";
            PushHud(true);
            return;
        }
        int pick = Atualizador.RespostaTeste != 0 ? Atualizador.RespostaTeste : DeckBox.Choose(this,
            $"Voltar para a versão {prev.Versao}?\n\nUse isto só se a versão atual estiver instável. O deck fecha e abre de novo na versão antiga.\n\n" +
            "Quer também voltar as configurações (deck.json) de quando essa versão estava guardada? As configurações de hoje se perdem.",
            "PokeDeck", "Voltar e restaurar as configurações", "Voltar só o programa", danger: true);
        if (pick == 0)
            return;
        bool config = pick == 1 && prev.Config is not null;
        SaveConfig();
        try
        {
            // Guarda o exe de hoje antes de trocar: a versão mais nova não se perde (dá para "atualizar" de novo sem baixar).
            Atualizador.GuardarAtual(_configPath);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            _verMsg = "Não consegui guardar a versão atual (" + e.Message + "). Nada foi trocado.";
            PushHud(true);
            return;
        }
        _noite.Add("ev", b: "voltando para a versão " + prev.Versao);
        if (!Atualizador.LancarTroca(prev.Exe, config ? prev.Config : null, _configPath))
        {
            _verMsg = "Não consegui preparar a volta. Nada foi trocado.";
            PushHud(true);
            return;
        }
        _verMsg = "Fechando para voltar…";
        PushHud(true);
        _exiting = true;
        Close();
    }
}
