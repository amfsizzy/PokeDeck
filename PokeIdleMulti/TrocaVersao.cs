using System.Security.Cryptography;
using System.Text;

namespace PokeIdleMulti;

/// <summary>
/// As partes da atualização que não dependem da tela, para poderem ser provadas por teste: conferir o SHA-256, montar o script
/// de troca do exe, guardar e achar a versão anterior e limpar sobras. O <see cref="Atualizador"/> só chama estas funções.
/// </summary>
internal static class TrocaVersao
{
    /// <summary>true só se o SHA-256 do arquivo for exatamente o esperado (64 letras hexadecimais, sem diferenciar maiúsculas).</summary>
    public static async Task<bool> ConfereAsync(string arquivo, string? esperado)
    {
        if (string.IsNullOrWhiteSpace(esperado))
            return false;
        await using var read = File.OpenRead(arquivo);
        string real = Convert.ToHexString(await SHA256.HashDataAsync(read)).ToLowerInvariant();
        return real == esperado.Trim().ToLowerInvariant();
    }

    /// <summary>
    /// true se o arquivo tem cara de executável do Windows: começa com "MZ" e o cabeçalho PE (as letras "PE" e dois bytes zero) está onde o próprio arquivo diz.
    /// Pega exe cortado ou corrompido (inclusive com hash "certo", se o publicado já estava ruim) ANTES de qualquer troca.
    /// </summary>
    public static bool ExePareceValido(string arquivo)
    {
        try
        {
            using var fs = new FileStream(arquivo, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            if (fs.Length < 1024)
                return false;
            var cab = new byte[64];
            if (fs.Read(cab, 0, 64) < 64 || cab[0] != (byte)'M' || cab[1] != (byte)'Z')
                return false;
            int pe = BitConverter.ToInt32(cab, 0x3C);
            if (pe < 64 || pe > fs.Length - 24)
                return false;
            fs.Seek(pe, SeekOrigin.Begin);
            var sig = new byte[4];
            return fs.Read(sig, 0, 4) == 4 && sig[0] == 'P' && sig[1] == 'E' && sig[2] == 0 && sig[3] == 0;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            return false;
        }
    }

    /// <summary>
    /// O .cmd que espera o deck sair, copia o exe novo para "&lt;alvo&gt;.novo" e SÓ DEPOIS troca (move) por cima do exe atual:
    /// se a cópia falhar (arquivo ausente, disco cheio, antivírus segurando), o exe atual não é tocado. Antes de trocar, o exe atual
    /// vira "&lt;alvo&gt;.antigo"; depois de abrir o deck novo o script espera alguns segundos e confere se o processo continua vivo:
    /// se o exe novo corrompido não abriu (ou fechou na hora), o antigo volta para o lugar e é aberto no lugar dele. Com
    /// <paramref name="abrir"/> falso (só nos testes) o script não abre o deck no fim; com <paramref name="semJanela"/> (só nos testes) o deck abre sem janela de console.
    /// </summary>
    public static string MontarScript(int pid, string novoExe, string? configDe, string configPara, string alvo, string argumentos,
        string pastaVersoes, int tentativas = 30, bool abrir = true, int esperaSeg = 8, bool semJanela = false)
    {
        static string Q(string s) => s.Replace("%", "%%");
        var sb = new StringBuilder();
        sb.AppendLine("@echo off");
        sb.AppendLine("chcp 65001 >nul");
        sb.AppendLine($"set \"PID={pid}\"");
        sb.AppendLine(":espera");
        sb.AppendLine("\"%SystemRoot%\\System32\\tasklist.exe\" /fi \"PID eq %PID%\" /fo csv /nh 2>nul | \"%SystemRoot%\\System32\\find.exe\" \"\"\"%PID%\"\"\" >nul");
        sb.AppendLine("if not errorlevel 1 (ping -n 2 127.0.0.1 >nul & goto espera)");
        sb.AppendLine("set N=0");
        sb.AppendLine("set TROCOU=0");
        sb.AppendLine(":copia");
        sb.AppendLine($"copy /y \"{Q(novoExe)}\" \"{Q(alvo)}.novo\" >nul 2>&1 && copy /y \"{Q(alvo)}\" \"{Q(alvo)}.antigo\" >nul 2>&1 && move /y \"{Q(alvo)}.novo\" \"{Q(alvo)}\" >nul 2>&1 && goto ok");
        sb.AppendLine("set /a N+=1");
        sb.AppendLine($"if %N% lss {tentativas} (ping -n 2 127.0.0.1 >nul & goto copia)");
        sb.AppendLine($"del /q \"{Q(alvo)}.novo\" >nul 2>&1");
        sb.AppendLine("goto abrir");
        sb.AppendLine(":ok");
        sb.AppendLine("set TROCOU=1");
        if (configDe is not null)
            sb.AppendLine($"copy /y \"{Q(configDe)}\" \"{Q(configPara)}\" >nul 2>&1");
        if (novoExe.StartsWith(Path.Combine(pastaVersoes, "_baixando"), StringComparison.OrdinalIgnoreCase))
            sb.AppendLine($"del /q \"{Q(novoExe)}\" >nul 2>&1");
        sb.AppendLine(":abrir");
        string log = Q(Path.Combine(pastaVersoes, "troca.log"));
        sb.AppendLine($"echo %date% %time% {(abrir ? "abrindo" : "fim da troca:")} {Q(alvo)} (copia: %N% tentativas falhas) >> \"{log}\"");
        if (abrir)
        {
            sb.AppendLine($"start \"\" {(semJanela ? "/b " : "")}\"{Q(alvo)}\" {Q(argumentos)}");
            sb.AppendLine($"echo %date% %time% start terminou com %errorlevel% >> \"{log}\"");
            string nome = Q(Path.GetFileName(alvo));
            sb.AppendLine($"ping -n {esperaSeg + 1} 127.0.0.1 >nul");
            sb.AppendLine($"\"%SystemRoot%\\System32\\tasklist.exe\" /fi \"imagename eq {nome}\" /fo csv /nh >> \"{log}\" 2>&1");
            // O deck novo não está de pé e a troca aconteceu: volta o exe antigo e abre ele.
            sb.AppendLine($"\"%SystemRoot%\\System32\\tasklist.exe\" /fi \"imagename eq {nome}\" /fo csv /nh 2>nul | \"%SystemRoot%\\System32\\find.exe\" /i \"{nome}\" >nul");
            sb.AppendLine("if errorlevel 1 if \"%TROCOU%\"==\"1\" (");
            sb.AppendLine($"  move /y \"{Q(alvo)}.antigo\" \"{Q(alvo)}\" >nul 2>&1");
            sb.AppendLine($"  echo %date% %time% o exe novo nao ficou de pe: voltei o anterior >> \"{log}\"");
            sb.AppendLine($"  start \"\" {(semJanela ? "/b " : "")}\"{Q(alvo)}\" {Q(argumentos)}");
            sb.AppendLine("  goto fim");
            sb.AppendLine(")");
        }
        sb.AppendLine($"del /q \"{Q(alvo)}.antigo\" >nul 2>&1");
        sb.AppendLine(":fim");
        sb.AppendLine("(goto) 2>nul & del \"%~f0\"");
        return sb.ToString();
    }

    /// <summary>Guarda o exe e o deck.json em &lt;pasta&gt;\&lt;versão&gt; e mantém só as <paramref name="manter"/> mais recentes.</summary>
    public static void Guardar(string pastaVersoes, string versao, string exe, string configPath, int manter)
    {
        string dir = Path.Combine(pastaVersoes, versao);
        Directory.CreateDirectory(dir);
        File.Copy(exe, Path.Combine(dir, "PokeDeck.exe"), true);
        if (File.Exists(configPath))
            File.Copy(configPath, Path.Combine(dir, "deck.json"), true);
        File.WriteAllText(Path.Combine(dir, "guardada.txt"), DateTime.Now.ToString("o"));
        var old = Directory.GetDirectories(pastaVersoes).Where(d => !Path.GetFileName(d).StartsWith('_'))
            .OrderByDescending(d => File.GetLastWriteTimeUtc(Path.Combine(d, "guardada.txt"))).Skip(manter);
        foreach (string d in old)
            try { Directory.Delete(d, true); } catch (IOException) { }
    }

    /// <summary>A versão guardada mais recente que não é a atual (com exe), ou null.</summary>
    public static (string Versao, string Exe, string? Config)? Anterior(string pastaVersoes, string atual)
    {
        if (!Directory.Exists(pastaVersoes))
            return null;
        foreach (string d in Directory.GetDirectories(pastaVersoes).Where(d => !Path.GetFileName(d).StartsWith('_'))
                     .OrderByDescending(d => File.GetLastWriteTimeUtc(Path.Combine(d, "guardada.txt"))))
        {
            string ver = Path.GetFileName(d), exe = Path.Combine(d, "PokeDeck.exe"), cfg = Path.Combine(d, "deck.json");
            if (ver != atual && File.Exists(exe))
                return (ver, exe, File.Exists(cfg) ? cfg : null);
        }
        return null;
    }

    /// <summary>Apaga _troca-*.cmd com mais de 1 dia (sobras de trocas que não chegaram a se apagar sozinhas). Devolve quantos apagou.</summary>
    public static int LimparTrocasAntigas(string pastaVersoes, DateTime agoraUtc)
    {
        int apagados = 0;
        try
        {
            if (!Directory.Exists(pastaVersoes))
                return 0;
            foreach (string f in Directory.GetFiles(pastaVersoes, "_troca-*.cmd"))
                if (agoraUtc - File.GetLastWriteTimeUtc(f) > TimeSpan.FromDays(1))
                    try { File.Delete(f); apagados++; } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            // Sem acesso à pasta: segue sem limpar.
        }
        return apagados;
    }
}
