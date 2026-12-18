# Segurança do PokeDeck (versão 0.7.0 beta)

Escrito em 16/12/2026, a partir das decisões da dona do projeto de 15 e 16/12/2026. Cada afirmação aponta para o arquivo que a prova. Sem nick, conta ou segredo neste arquivo.

## 1. O que o PokeDeck guarda e onde

- Os logins das contas (jogo, Twitch, Kick) ficam no perfil do navegador embutido (WebView2) de cada conta, em `%LOCALAPPDATA%\PokeDeck`. Nunca no `deck.json` e nunca no `deck.log`.
- **Prova:** o teste de varredura de credencial (testes do projeto) confere que o `DeckConfig` não tem campo de token, cookie, senha ou sessão, que o `deck.log` sai mascarado e que o `deck.json` e o `deck.log` das instâncias de teste não têm token de sessão.
- **Não compartilhe a pasta `%LOCALAPPDATA%\PokeDeck`**: ela tem as sessões das contas.
- O PokeDeck nunca digita nem guarda a senha: o login é feito pela pessoa, na janela da conta.

## 2. O que sai do PC

- **Atualização:** o deck consulta a API pública de releases do GitHub, sem login e sem dado seu (só o nome do programa e a versão no cabeçalho). Só baixa o exe quando você clica em Atualizar, só do repositório oficial, e confere o SHA-256 que está nas notas do release (`PokeIdleMulti/Atualizador.cs`).
- **Contador de uso:** ligado por padrão, com aviso. O primeiro envio só sai depois que você fecha o aviso (D4, `Contador.cs`). Manda 1 vez por dia só um número aleatório e a versão. Desliga em Configurações.
- **Ajudar a calibrar o simulador:** opcional, **desligada por padrão**. Ligada, manda 1 vez por dia números arredondados por caçada e faixa de nível, a data (sem hora) e um número aleatório que muda todo mês. Nunca vão nome, nick, conta, itens, horário nem o número do contador. "Ver o que seria enviado" mostra o texto exato. O que o servidor guarda e por quanto tempo: `docs/PRIVACIDADE-MEDICAO.md`.
- **Relato de problema:** vira uma issue pública no GitHub (decisão da dona do projeto, 16/12). Antes de enviar o deck limpa sozinho e-mail, CPF/CNPJ, telefone, token, chave, caminho do PC e nick conhecido, e **pergunta** ("isto é uma senha ou um nick?") sobre o trecho suspeito, com a prévia do texto. O que escapar depois do aviso e da pergunta é responsabilidade de quem escreveu. O que a limpeza não pega: `docs/RELATO-LIMITES-CONHECIDOS.md`. A mesma limpeza roda no servidor (`servidor/worker.js`).
- **Diagnóstico (zip):** usuário e senha do proxy mascarados, `hosts` só com contagem, contas como "conta N", prints desligados por padrão e escolhidos a cada vez. O arquivo só sai do PC se a pessoa o enviar.

## 3. Servidor (Cloudflare Worker)

- No ar desde 15/12/2026, plano grátis (D5 e D12). Segredos só no Cloudflare, nunca no repositório.
- Recusa lote com campo a mais, limita tentativas por IP e por dia, só aceita caçadas do catálogo (lista gerada do `dados.js`) e só publica mediana com 5 ou mais instalações (k = 8 para célula nova, D9). Testes: `servidor/teste/*.test.mjs`.
- O limite de frequência do plano grátis é em memória de cada instância; o teto diário global é o que protege.

## 4. Janelas, páginas e hosts permitidos

- Páginas que abrem janela nova: só `pokeidle.io` (e subdomínios), `discord.com`, `accounts.google.com`, `twitch.tv` e `kick.com` (e subdomínios de login). O resto abre no navegador padrão do Windows, fora do perfil da conta. Regra em função pura e testada: `Seguranca.PopupPermitido` e `NovaJanelaPermitida`.
- Mensagens para o deck só vêm da página do jogo (`Seguranca.PaginaDoJogo`).
- A porta de depuração (`--cdp-port`) só liga com `--data-dir` fora das pastas de dados reais, e só aceita `http://127.0.0.1:<porta>`. As DevTools da HUD seguem a mesma regra.
- **ClientToken da Kick:** é o valor público que o site da Kick entrega a qualquer visitante (`KickWatcher.ClientToken`), não é segredo e não vem de arquivo. Provado por teste.

## 5. Modo assistente (só leitura)

- Desligado por padrão. Lê o estado das contas sem foto e sem poder clicar, comprar ou vender. Chat, amigos, bloqueios e qualquer conversa nunca são lidos nem contados; nomes de outros jogadores viram `[jogador]`; segredos nunca entram. Detalhes: `docs/MODO-ASSISTENTE.md`.
- O envio ao jogo (`assistente.js`, `Assistente.cs`, `DeckForm.Assistente.cs`) não muda e é conferido com `git diff` a cada versão.
- Prints para a IA: por enquanto só o desenho; nada é capturado. Quando existir: só temporários, em memória, nunca em disco (D14).

## 6. Decisões de segurança da dona do projeto e o que isso significa

| Tema | Decisão (15/12/2026) | O que muda para quem usa |
|---|---|---|
| Atualizador (D2) | Fica como está: sem assinatura e sem exigir 2FA | Quem controla a conta do GitHub controla o exe e o hash. O SHA-256 protege de download corrompido, não de release malicioso. É um risco aceito e registrado aqui. |
| Extensões (D2) | Aviso com as permissões antes de instalar | A extensão roda no perfil da conta, com a sessão do jogo. Instale só as que você confia. |
| Prints antigos (D6) | Tirados do repositório; pastas de capturas no `.gitignore` | Este repositório público não recebe imagens: a exportação barra png, jpg e semelhantes. |
| Relato (D13) | Pergunta antes de enviar, continua público | Seção 2. |

## 7. Limites conhecidos (para 1.1 e 1.2)

- **1.1:** assinatura do hash do release (B da D2) se o PokeDeck for divulgado para mais gente; lista de extensões permitidas (A da D2) pelo mesmo motivo.
- **1.2:** Rate Limiting do Cloudflare de verdade (hoje é em memória do isolate mais teto diário); limitar o `SELECT` do `/agregado` e travar o recálculo simultâneo.
- A limpeza do relato tem limites (senha com espaço, e-mail por extenso, números do jogo com 11 dígitos): `docs/RELATO-LIMITES-CONHECIDOS.md`.
- A mesma conta do jogo em dois lugares derruba uma das sessões (não é falha de segurança, mas parece).

## 8. Como relatar uma falha de segurança

Abra uma issue em `github.com/amfsizzy/PokeDeck` **sem colar senha, token, cookie ou dado pessoal**; se o problema for sensível, diga só que é de segurança e a dona do projeto combina outro canal. Relatos feitos pelo próprio deck são públicos (seção 2).
