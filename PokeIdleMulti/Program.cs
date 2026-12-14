using Microsoft.Web.WebView2.Core;

namespace PokeIdleMulti;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        AppPaths.Init(args);
        Atualizador.Init(args);
        ProcessJob.Start();
        ApplicationConfiguration.Initialize();
        ToolStripManager.Renderer = Theme.Renderer;
        // O que derruba o deck, ou a tarefa que falhou sem ninguém ver, vai para o diagnostico\deck.log.
        // Erro numa tecla/clique da interface: sem isto o WinForms mostra o diálogo de exceção (ou fecha o app) sem deixar rastro.
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (_, e) => Diag.Write("erro na interface (ThreadException): " + e.Exception, NivelLog.Erro);
        AppDomain.CurrentDomain.UnhandledException += (_, e) => Diag.Write("ERRO que fechou o deck: " + e.ExceptionObject, NivelLog.Erro);
        TaskScheduler.UnobservedTaskException += (_, e) => Diag.Write("erro numa tarefa: " + e.Exception.GetBaseException(), NivelLog.Erro);
        // --cdp-port recusada (sem --data-dir de teste, ou com a pasta de dados real): o motivo fica no deck.log.
        if (AppPaths.CdpRecusado is { } cdpRecusado)
            Diag.Write(cdpRecusado);

        // Importar do PokeMulti pela linha de comando (antes de abrir o deck, com o espaço de destino fechado):
        //   PokeDeck.exe --import-multi=4:1 [--multi-dir <pasta do PokeMulti>] [--only-imported] [--with-lives]
        // copia a conta 4 do PokeMulti para o espaço 1 deste PokeDeck e sai. Só copia, nunca move.
        string? import = args.FirstOrDefault(a => a.StartsWith("--import-multi=", StringComparison.Ordinal));
        if (import is not null)
        {
            Environment.ExitCode = RunImport(import["--import-multi=".Length..], args);
            return;
        }

#if TESTE_DIAG
        // Testes sem abrir o deck (só no build de teste com o TesteDiagLimpo.cs ao lado; o Release público não tem): a limpeza do diagnóstico (exit 0 = tudo passou) e a janela de relato com dados de mentira.
        string? testeDiag = args.FirstOrDefault(a => a.StartsWith("--teste-diagnostico=", StringComparison.Ordinal));
        if (testeDiag is not null)
        {
            // O exe é de janela (sem console): o resultado vai para o arquivo; o código de saída diz se passou (0) ou não (1).
            using var saida = new StreamWriter(testeDiag["--teste-diagnostico=".Length..].Trim('"'));
            Environment.ExitCode = TesteDiagLimpo.Rodar(saida);
            return;
        }
        string? testeRelato = args.FirstOrDefault(a => a.StartsWith("--teste-relato=", StringComparison.Ordinal));
        if (testeRelato is not null)
        {
            RelatoDialog.TesteArquivo = testeRelato["--teste-relato=".Length..].Trim('"');
            RelatoDialog.Show(null!, TesteDiagLimpo.DiagnosticoDeExemplo);
            return;
        }
#endif

        try
        {
            CoreWebView2Environment.GetAvailableBrowserVersionString();
        }
        catch (WebView2RuntimeNotFoundException)
        {
            Diag.Write("sem o WebView2 Runtime instalado");
            DeckBox.Show(null,
                "Falta o WebView2 Runtime da Microsoft (o motor de navegador que o deck usa).\n\n" +
                "Baixe em https://go.microsoft.com/fwlink/p/?LinkId=2124703 e abra o deck de novo.",
                "PokeDeck", DeckBoxIcon.Error);
            return;
        }

#if TESTE
        // Teste de consumo das lives: perfil de teste à parte, roda junto com o deck aberto (só no build de teste).
        if (args.Contains("--consumo"))
        {
            using var measuring = new Mutex(true, AppPaths.MutexName("consumo"), out bool alone);
            if (alone)
            {
                // A janela do teste na Área de trabalho 2; as lives ficam como no deck (fora da tela), para a medição valer.
                TestDesktop.Start(hideStrays: false);
                var test = new ConsumptionTest();
                TestDesktop.HideUntilMoved(test);
                Application.Run(test);
            }
            return;
        }

        bool selfTest = args.Contains("--self-test");
#else
        // Release público: --consumo e --self-test não existem (o app abre normal, com as contas de verdade).
        const bool selfTest = false;
#endif
        // Dois decks abertos com as mesmas contas ficam se derrubando ("Account opened elsewhere").
        using var single = new Mutex(true, selfTest ? AppPaths.MutexName("selftest") : AppPaths.MutexName(), out bool first);
        if (!first)
        {
            DeckBox.Show(null, "O PokeDeck já está aberto.", "PokeDeck");
            return;
        }

        // O autoteste abre na Área de trabalho 2 do Windows (sem ela, no 2º monitor), longe de quem está jogando.
        if (selfTest)
            TestDesktop.Start();
        var deck = new DeckForm(selfTest);
        TestDesktop.HideUntilMoved(deck);
        Application.Run(deck);
    }

    private static int RunImport(string spec, string[] args)
    {
        try
        {
            var parts = spec.Split(':');
            int from = int.Parse(parts[0]) - 1, to = int.Parse(parts.Length > 1 ? parts[1] : parts[0]) - 1;
            int dir = Array.IndexOf(args, "--multi-dir");
            string source = dir >= 0 && dir + 1 < args.Length ? args[dir + 1].Trim('"') : MultiImport.DefaultSource;
            var result = MultiImport.Import(source, AppPaths.DataRoot, from, to, args.Contains("--only-imported"), args.Contains("--with-lives"));
            string line = $"importou do PokeMulti a conta \"{result.Account}\" (conta {from + 1}) para o espaço {to + 1}: {result.Files} arquivos " +
                          $"({result.Bytes / 1048576} MB), {result.Skipped} travados ignorados, chave de cookies copiada: {result.LocalStateCopied}. {result.Notes}";
            Diag.Write(line);
            File.WriteAllText(Path.Combine(AppPaths.DataRoot, "importacao.txt"), line);
            return 0;
        }
        catch (Exception e)
        {
            Diag.Write("importar do PokeMulti falhou: " + e.Message);
            return 1;
        }
    }
}
