using System.Text.Json;
using System.Text.Json.Nodes;

namespace PokeIdleMulti;

/// <summary>
/// Modo assistente (SÓ LEITURA). Ligado, o deck só vigia a pasta <c>assistente\</c> (um FileSystemWatcher, sem timer): quando o
/// assistente cria <c>pedido.txt</c>, o deck grava na hora conta-N.json, conta-N-deposito.json e geral.json (escrita atômica) e
/// apaga o pedido. Sem pedido, nada é lido nem gravado. Nenhuma ação no jogo, nenhuma porta de rede, nenhuma captura de tela.
/// </summary>
internal sealed partial class DeckForm
{
    private FileSystemWatcher? _assistWatcher;
    private bool _assistBusy;
    private bool _assistAgain;

    /// <summary>
    /// O interruptor único "Modo assistente": ligado = assistente + leitura (ampla e de telas) juntos; desligado = nenhum dos dois (e o que a leitura abriu fecha).
    /// A leitura não tem mais campo nem interruptor próprio (<see cref="DeckConfig.Leitura"/> é derivada).
    /// </summary>
    private async Task SetAssistenteAsync(bool on)
    {
        _config.Assistente = on;
        SaveConfig();
        foreach (var pane in _panes)
        {
            if (!on)
                await pane.SetLeituraAsync(false);
            await pane.SetAssistenteAsync(on);
            if (on)
                await pane.SetLeituraAsync(true);
        }
        if (on)
        {
            StartAssistenteWatcher();
        }
        else
        {
            _assistWatcher?.Dispose();
            _assistWatcher = null;
            Assistente.DeleteFolder();
        }
        PushHud();
    }

    private void StartAssistenteWatcher()
    {
        _assistWatcher?.Dispose();
        _assistWatcher = null;
        try
        {
            Directory.CreateDirectory(Assistente.Folder);
            var watcher = new FileSystemWatcher(Assistente.Folder, Assistente.RequestFile)
            {
                NotifyFilter = NotifyFilters.FileName | NotifyFilters.LastWrite | NotifyFilters.CreationTime,
                IncludeSubdirectories = false,
            };
            FileSystemEventHandler onEvent = (_, _) => RequestAssistente();
            watcher.Created += onEvent;
            watcher.Changed += onEvent;
            watcher.Renamed += (_, _) => RequestAssistente();
            watcher.EnableRaisingEvents = true;
            _assistWatcher = watcher;
            // Um pedido que já estava lá quando o modo ligou.
            if (File.Exists(Path.Combine(Assistente.Folder, Assistente.RequestFile)))
                RequestAssistente();
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException)
        {
            Diag.Write("Modo assistente: não consegui vigiar a pasta: " + ex.Message);
        }
    }

    // O aviso do FileSystemWatcher vem de outra thread: passa para a da janela.
    private void RequestAssistente()
    {
        try
        {
            if (!IsDisposed && IsHandleCreated)
                BeginInvoke(async () => await ProcessAssistenteRequestAsync());
        }
        catch (InvalidOperationException)
        {
            // A janela está fechando.
        }
    }

    private async Task ProcessAssistenteRequestAsync()
    {
        if (!_config.Assistente)
            return;
        if (_assistBusy)
        {
            _assistAgain = true;
            return;
        }
        _assistBusy = true;
        try
        {
            do
            {
                _assistAgain = false;
                await Task.Delay(150); // quem criou o arquivo ainda pode estar fechando ele
                string request = Path.Combine(Assistente.Folder, Assistente.RequestFile);
                if (!File.Exists(request))
                    continue;
                string text = ReadRequest(request);
                var queries = Assistente.QueryLines(text);
                if (queries.Count == 0)
                    await WriteAssistenteSnapshotsAsync();
                else
                {
                    var telaIniciadas = new HashSet<int>(); // a primeira linha `tela` de CADA conta no pedido limpa um Parar anterior daquela conta
                    string? telaFalhou = null; // falhou um passo de tela: os seguintes não rodam e a tela é fechada
                    foreach (string line in queries)
                    {
                        if (!_config.Assistente)
                            break;
                        bool ehTela = line.TrimStart().StartsWith("tela", StringComparison.OrdinalIgnoreCase);
                        int telaConta = ehTela && int.TryParse(System.Text.RegularExpressions.Regex.Match(System.Text.RegularExpressions.Regex.Replace(line, "\"[^\"]*\"", "\"\""), @"(?:^|\s)conta=(\d+)(?:\s|$)").Groups[1].Value, out int tc) ? tc : 0;
                        string r = await RunConsultaAsync(line, ehTela && !telaIniciadas.Contains(telaConta), ehTela ? telaFalhou : null);
                        if (ehTela)
                        {
                            if (r == "OK")
                                telaIniciadas.Add(telaConta);
                            if (r != "OK" && telaFalhou is null)
                            {
                                telaFalhou = "pedido interrompido: um passo anterior de tela não deu certo";
                                await FecharTelaAsync(line);
                            }
                        }
                    }
                }
                try
                {
                    // Pedido novo escrito enquanto atendia: não apaga (atende no próximo giro).
                    if (queries.Count > 0 && ReadRequest(request) != text)
                    {
                        _assistAgain = true;
                        continue;
                    }
                    File.Delete(request);
                }
                catch (IOException)
                {
                    // O assistente ainda tem o arquivo aberto: ele some no próximo pedido.
                }
            } while (_assistAgain && _config.Assistente);
        }
        catch (Exception ex)
        {
            Diag.Write("Modo assistente: " + ex.Message);
        }
        finally
        {
            _assistBusy = false;
        }
    }

    private static string ReadRequest(string path)
    {
        try
        {
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var reader = new StreamReader(stream);
            string text = reader.ReadToEnd();
            return text.Length > 4000 ? text[..4000] : text;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return "";
        }
    }

    private readonly Assistente.QueryGate _queryGate = new();
    private DateTime _ultimaConsultaLocal = DateTime.MinValue;
    private const int ConsultaLocalIntervaloMs = 1000;

    /// <summary>
    /// Atende UMA linha de consulta (só leitura): confere verbo e conta, respeita 1 a cada 3 s e 120 por hora por conta, pede à página
    /// da conta (que manda só a mensagem permitida ao jogo) e grava consulta-&lt;verbo&gt;-&lt;busca&gt;-&lt;hora&gt;.json (resposta ou recusa).
    /// </summary>
    private async Task<string> RunConsultaAsync(string line, bool telaInicio = false, string? forcedRefusal = null)
    {
        var started = DateTime.Now;
        var (verb, account, refusal) = Assistente.ParseQuery(line, Accounts, _config.Assistente && _config.Leitura);
        if (refusal is null && forcedRefusal is not null)
            refusal = forcedRefusal;
        var record = new JsonObject { ["pedido"] = line, ["conta"] = account == 0 ? null : account, ["pediuEm"] = started.ToString("o"), ["somenteLeitura"] = true };
        string result = "RECUSADO";
        string? note = refusal;
        if (refusal is null && verb == "resumo")
        {
            // Leitura do diário do deck (nada vai ao jogo): o resumo da noite como mais uma consulta de leitura.
            var linhas = new JsonArray();
            foreach (string l in NoiteLinhas())
                linhas.Add(l);
            record["ok"] = true;
            record["resumo"] = linhas;
            // IA local (0.9): o mesmo resumo contado em frases, só com os números das linhas acima (modelo de texto fixo, sem nome de conta).
            var texto = new JsonArray();
            foreach (string l in NoiteNarrativa())
                texto.Add(l);
            record["texto"] = texto;
            result = "OK";
        }
        else if (refusal is null && verb is "anomalias" or "cacada")
        {
            // IA local (0.9), só leitura de arquivos do PC (diário da noite e medicao-conta-N.json): nada vai ao jogo, sem rede, sem modelo.
            // Ritmo próprio: no máximo 1 consulta local por segundo (espera o resto, sem recusar), porque lê até 4 arquivos na thread da tela.
            var esperaLocal = TimeSpan.FromMilliseconds(ConsultaLocalIntervaloMs) - (DateTime.Now - _ultimaConsultaLocal);
            if (esperaLocal > TimeSpan.Zero && esperaLocal <= TimeSpan.FromMilliseconds(ConsultaLocalIntervaloMs))
                await Task.Delay(esperaLocal);
            _ultimaConsultaLocal = DateTime.Now;
            var trechos = IaLocal.LerTrechos(Enumerable.Range(1, Accounts).Select(i => (i, LerMedicaoDisco(i))));
            var saida = new JsonArray();
            if (verb == "anomalias")
            {
                var agora = DateTime.Now;
                var rs = Noite.Build(_noite.Snapshot(), _noite.Since(agora), agora);
                var avisos = IaLocal.Anomalias(rs, _noite.Snapshot(), trechos);
                foreach (string l in IaLocal.LinhasAnomalias(avisos))
                    saida.Add(l);
                var regras = new JsonArray();
                foreach (var a in avisos)
                    regras.Add(a.Regra);
                record["regras"] = regras;
                record["anomalias"] = saida;
            }
            else
            {
                var (ls, medidas) = IaLocal.SugerirCacada(trechos);
                foreach (string l in ls)
                    saida.Add(l);
                var med = new JsonArray();
                foreach (var m in medidas)
                    med.Add(new JsonObject { ["conta"] = m.Conta, ["pokemon"] = m.AtivoId, ["cacada"] = m.Slug, ["minutos"] = m.Minutos, ["xpPorHora"] = m.XpHora });
                record["medidas"] = med;
                record["sugestao"] = saida;
            }
            record["ok"] = true;
            result = "OK";
        }
        else if (refusal is null)
        {
            var pane = _panes[account - 1];
            string? gate = _queryGate.TryAcquire(account, DateTime.Now, out var wait);
            if (gate is not null)
                note = gate;
            else
            {
                if (wait > TimeSpan.Zero)
                    await Task.Delay(wait);
                string? raw = verb == "tela" ? await pane.TelaAsync(line, telaInicio) : await pane.ConsultaAsync(line);
                if (raw is null)
                    note = pane.Off ? "conta desligada" : "a página da conta não está pronta (carregando, ou o modo assistente foi ligado agora: recarregue a conta)";
                else
                {
                    try
                    {
                        var reply = JsonNode.Parse(raw)!.AsObject();
                        foreach (var (key, child) in reply.ToArray())
                        {
                            reply.Remove(key);
                            record[key] = child;
                        }
                        if (record["ok"]?.GetValue<bool>() == true)
                            result = "OK";
                        else
                        {
                            result = record["erro"] is not null ? "ERRO" : "RECUSADO";
                            note = (record["recusado"] ?? record["erro"])?.ToString();
                        }
                    }
                    catch (Exception ex) when (ex is JsonException or InvalidOperationException)
                    {
                        result = "ERRO";
                        note = "resposta ilegível";
                    }
                }
            }
        }
        if (result != "OK")
        {
            record["ok"] = false;
            record["recusado"] ??= note;
        }
        record["terminouEm"] = DateTime.Now.ToString("o");
        try
        {
            Directory.CreateDirectory(Assistente.Folder);
            string name = Assistente.QueryFileName(verb, line, started);
            Assistente.WriteAtomic(Path.Combine(Assistente.Folder, name), Assistente.ToText(Assistente.Clean(record)!));
            Assistente.LogQuery(result, line, note);
            Assistente.PruneQueryFiles();
            string rotulo = verb == "tela" ? "tela " + (System.Text.RegularExpressions.Regex.Match(line, @"acao=([A-Za-z]+)").Groups[1].Value.ToLowerInvariant()) + " " + (System.Text.RegularExpressions.Regex.Match(line, @"(?:^|\s)(?:alvo|nome|lado|o|n)=(\S+)").Groups[1].Value) : verb;
            Diag.Write($"Modo assistente: {(verb == "tela" ? "leitura" : "consulta")} {result} conta {account}: {rotulo.Trim()}" + (note is null ? "" : " (" + note + ")"));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            Diag.Write("Modo assistente: não consegui gravar a consulta: " + ex.Message);
        }
        return result;
    }

    /// <summary>Depois de uma falha, recusa ou Parar num passo de tela: fecha o que a Leitura abriu (sem esperar o limite de ritmo, é só fechar).</summary>
    private async Task FecharTelaAsync(string line)
    {
        var (verb, account, refusal) = Assistente.ParseQuery(line, Accounts, _config.Assistente && _config.Leitura);
        if (verb != "tela" || refusal is not null || account < 1)
            return;
        try
        {
            await _panes[account - 1].TelaAsync($"tela conta={account} acao=fechar alvo=tudo", false);
        }
        catch (Exception ex) when (ex is not OutOfMemoryException)
        {
            Diag.Write("Modo assistente: não consegui fechar a tela da leitura: " + ex.Message);
        }
    }

    private static async Task<JsonNode?> AssistSafe(Func<Task<JsonNode?>> read)
    {
        try
        {
            return await read();
        }
        catch (Exception ex) when (ex is not OutOfMemoryException)
        {
            return JsonValue.Create("erro: " + ex.Message);
        }
    }

    private static JsonNode? Node(object? value) => value is null ? null : JsonSerializer.SerializeToNode(value, HudJson);

    /// <summary>Grava agora os arquivos do assistente (só leitura do que o deck e as páginas já têm).</summary>
    private async Task WriteAssistenteSnapshotsAsync()
    {
        string folder = Assistente.Folder;
        Directory.CreateDirectory(folder);
        string now = DateTime.Now.ToString("o");
        var running = new JsonArray();
        var indiceContas = new JsonArray(); // a leitura ampla de cada conta, resumida no índice
        JsonNode? official = null; // a lista oficial de streamers do jogo (igual em todas as contas): vai no geral.json
        for (int i = 0; i < Accounts; i++)
        {
            var pane = _panes[i];
            int index = i;
            var conta = new JsonObject
            {
                ["conta"] = i + 1,
                ["nomeNoDeck"] = _config.AccountNames[i],
                ["ligada"] = !pane.Off,
                ["quadro"] = Tone(pane.Status),
                ["gravadoEm"] = now,
            };
            JsonNode? deposito = null;
            if (!pane.Off)
                running.Add(i + 1);
            string? page = await pane.ReadAssistenteAsync();
            if (page is null)
            {
                conta["jogo"] = null;
                conta["aviso"] = pane.Off ? "conta desligada" : "sem leitura da página (carregando, ou recarregue a conta)";
            }
            else
            {
                var parsed = JsonNode.Parse(page)!.AsObject();
                var jogo = parsed["conta"]?.DeepClone();
                if (jogo is JsonObject jo)
                    jo.Remove("streamersOficiais");
                conta["jogo"] = jogo;
                official ??= HasOfficial(parsed["conta"]?["streamersOficiais"]) ? parsed["conta"]!["streamersOficiais"]!.DeepClone() : null;
                deposito = parsed["deposito"]?.DeepClone();
                if (Assistente.LeituraAmpla && parsed["leitura"] is JsonObject leitura)
                {
                    MedicaoDisco.Gravar(folder, i + 1, leitura["contadores"]?["medicao"]); // medicao por cacada: so numeros e slug, um arquivo por conta
                    string arquivo = $"conta-{i + 1}-leitura.json";
                    Assistente.WriteAtomic(Path.Combine(folder, arquivo), Assistente.ToText(Assistente.CleanLeitura(leitura)!));
                    indiceContas.Add(Assistente.IndexEntry(i + 1, arquivo, leitura));
                }
            }
            conta["autohunt"] = new JsonObject
            {
                ["modo"] = _config.AutoHunt[i] ? "ligado" : "desligado",
                ["estado"] = await AssistSafe(() => Task.FromResult(Node(pane.AutoHuntLast))),
            };
            conta["pvp"] = new JsonObject
            {
                ["filaLigada"] = _config.Pvp[i] || pane.PvpGame,
                ["estado"] = await AssistSafe(async () => Node(await pane.ReadPvpAsync())),
            };
            conta["autoMarketRecompra"] = new JsonObject
            {
                ["config"] = Node(_config.Restock[index]),
                ["estado"] = await AssistSafe(async () => Node(await pane.ReadRestockAsync())),
            };
            conta["rotomSniper"] = new JsonObject
            {
                ["instalado"] = _hasSniper[i],
                ["ligado"] = _sniperOn,
                ["config"] = Node(_sniperCfg),
            };
            conta["bonusDasLives"] = await AssistSafe(async () =>
            {
                string? raw = await pane.ReadBonusAsync();
                if (raw is null or "null")
                    return null;
                return JsonNode.Parse(JsonSerializer.Deserialize<string>(raw)!);
            });
            conta["lives"] = Node(HudLives(i));
            var use = _acctUse[i];
            conta["recursos"] = new JsonObject
            {
                ["ramMB"] = Math.Round(use.Bytes / 1048576.0),
                ["cpuNucleos"] = Math.Round(use.Cores, 2),
            };

            Assistente.WriteAtomic(Path.Combine(folder, $"conta-{i + 1}.json"), Assistente.ToText(Assistente.Clean(conta)!));
            var dep = deposito ?? new JsonObject { ["total"] = 0, ["pokemons"] = new JsonArray(), ["aviso"] = "sem leitura da página" };
            Assistente.WriteAtomic(Path.Combine(folder, $"conta-{i + 1}-deposito.json"), Assistente.ToText(Assistente.Clean(dep)!));
        }

        if (Assistente.LeituraAmpla)
        {
            var indice = new JsonObject
            {
                ["esquema"] = Assistente.LeituraSchema,
                ["gravadoEm"] = now,
                ["aviso"] = "Chat, amigos, bloqueios e autenticação não são lidos (nem contados). Nomes de outros jogadores vêm como [jogador].",
                ["contas"] = indiceContas,
            };
            Assistente.WriteAtomic(Path.Combine(folder, Assistente.IndexFile), Assistente.ToText(Assistente.CleanLeitura(indice)!));
        }

        var geral = new JsonObject
        {
            ["app"] = "PokeDeck",
            ["versao"] = typeof(DeckForm).Assembly.GetName().Version?.ToString(),
            ["gravadoEm"] = now,
            ["somenteLeitura"] = true,
            ["streamersOficiais"] = official ?? new JsonObject { ["aviso"] = "o jogo ainda não mandou a lista (recarregue a conta com o modo ligado)" },
            ["contasLigadas"] = running,
            ["deckLog"] = Tail(Path.Combine(Diag.Folder, "deck.log"), 50),
        };
        var resgates = new JsonObject();
        for (int i = 0; i < Accounts; i++)
            resgates[$"conta{i + 1}"] = Tail(_redeemLog.FileOf(i), 15);
        geral["resgates"] = resgates;
        Assistente.WriteAtomic(Path.Combine(folder, "geral.json"), Assistente.ToText(Assistente.Clean(geral)!));
    }

    private static bool HasOfficial(JsonNode? node) =>
        node is JsonObject o && (o["twitch"] is JsonObject || o["kick"] is JsonObject);

    private static JsonArray Tail(string path, int count)
    {
        var array = new JsonArray();
        try
        {
            if (File.Exists(path))
                foreach (string line in Assistente.CleanLines(File.ReadLines(path).TakeLast(count * 3)).TakeLast(count))
                    array.Add(line);
        }
        catch (IOException)
        {
        }
        return array;
    }
}
