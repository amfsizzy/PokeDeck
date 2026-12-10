# PokeDeck

Um deck para jogar o [PokeIdle.io](https://pokeidle.io/app) em várias contas, numa janela só (Windows), compartilhado com a guilda. Projeto de fã, não oficial.

> **Versão 0.3.2 BETA (pré-lançamento).** Ainda em teste: pode ter erros. Se achar um, use ⋯ → Reportar bug / sugestão.

## Baixar

- **[Baixar o PokeDeck.exe (0.3.2 beta)](https://github.com/amfsizzy/PokeDeck/releases/download/v0.3.2/PokeDeck.exe)**
- [Código-fonte (zip)](https://github.com/amfsizzy/PokeDeck/archive/refs/tags/v0.3.2.zip)
- [Todas as versões](https://github.com/amfsizzy/PokeDeck/releases)

## Como usar

1. Coloque o `PokeDeck.exe` numa pasta qualquer, menos em Arquivos de Programas (o **Atualizar** troca o exe no lugar, e lá o Windows não deixa).
2. Abra. Não precisa instalar. Precisa do WebView2 Runtime da Microsoft (já vem no Windows 10/11 atualizado).
3. **Aviso do Windows (SmartScreen).** O PokeDeck não tem certificado de assinatura (é caro e este é um projeto de fã), então
   o Windows mostra "O Windows protegeu o computador". Clique em **Mais informações** e depois em **Executar assim mesmo**.
   Se preferir não confiar no exe, compile você mesmo (veja abaixo), pois o código-fonte está aqui.
4. O login, as configurações e os registros ficam em `%LOCALAPPDATA%\PokeDeck`. **Nunca compartilhe essa pasta.**
   Ao lado do exe o app não guarda nada, exceto na hora de atualizar: o arquivo `PokeDeck.exe.novo` aparece por instantes e
   logo é movido por cima do exe.

Depois, as atualizações chegam pelo próprio app (menu ⋯ → Versão). O SHA-256 do exe vem numa linha no fim do texto do release, e o **Atualizar** do deck o confere sozinho.

Para compilar você mesmo: .NET 8 SDK e, dentro de `PokeIdleMulti`:
`dotnet publish PokeIdleMulti.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true`

## O que tem

- Várias contas lado a lado, cada uma com o seu perfil de navegador, e uma HUD roxa com menus que abrem para baixo
  (Lives, Auto Market, PvP, Economia) e atalhos de Mercado e PvP.
- Lives da Twitch e da Kick sem vídeo, para o bônus de XP, com resgate de pontos e baú. O menu de Lives tem um cartão
  por canal (streamer, plataforma, status e pontos): clicar no nome troca a live; clicar no cartão abre o resgate, com
  os bônus e as durações que o canal vende e o preço. Ranking de pontos por plataforma e resgate automático com bônus
  e duração por site.
- AutoHunt por conta (Desligado, o padrão, ou Ligado): lê a extensão /hunt e respeita o filtro dela. Se a /hunt estiver
  desligada ou o filtro mudar, ele para e avisa.
- Recompra, Auto Market (com escolha do revive e controles do Rotom Sniper), fila de PvP e voto no IdleHub.io.
- Extensões, diagnóstico e importação das contas de uma instalação do PokeMulti (é cópia; a original não muda).
- Bandeja do Windows: o X pergunta sempre ("Ir pra bandeja" ou "Desligar contas e sair") e dá para continuar farmando.
  Resumo da noite (⋯ → Resumo): o que aconteceu enquanto você estava fora.
- Área Versão (⋯ → Versão): procura atualização ao abrir e a cada 6 h, atualiza com um clique (só se o SHA-256 bater) e
  volta para a versão anterior. O aviso aparece uma vez por versão.
- Relato de bug ou sugestão dentro do app, com prévia antes de enviar.
- Modo assistente (**Avançado**, opcional, desligado por padrão): só leitura, sem nenhuma ação no jogo.

## Foco em memória

O deck tenta gastar pouca memória, para rodar bem em PCs mais simples: contas paradas voltam ao modo leve; cada conta tem
economia própria (modo leve, animações, zoom e anúncios); a tela de login parada é descarregada depois de alguns minutos.
O menu de uso mostra a memória de cada conta e tem o botão **Nova sessão**, que fecha de verdade o navegador daquela conta
e abre outro (o login fica), avisando quanto de memória voltou. O gráfico de RAM das últimas 2 horas mostra o valor de
agora, o máximo, o mínimo e os acontecimentos (baú, Nova sessão, conta aberta).

## Onde ficam os dados (privacidade)

Tudo fica **só no seu PC**, em `%LOCALAPPDATA%\PokeDeck`: o `deck.json` (configurações) e um perfil de navegador por conta
(com os logins do jogo, da Twitch e da Kick). O projeto não tem acesso a nenhuma conta nem a nenhum dado seu. As únicas
exceções são a **checagem de atualização**, a **contagem anônima de uso** e o **relato de bug/sugestão**, listados campo por campo em
[O que sai do seu PC](#o-que-sai-do-seu-pc).

**Nunca compartilhe a pasta `%LOCALAPPDATA%\PokeDeck`**: ela tem os seus logins. O zip do diagnóstico completo (botão de
diagnóstico) traz o nome de usuário do Windows nos caminhos: confira antes de enviar a alguém.

## O que sai do seu PC

O PokeDeck não coleta dados pessoais. Fora o que o próprio jogo, a Twitch e a Kick já recebem de você (as páginas
deles rodam dentro do app, como em qualquer navegador), existem **uma checagem de atualização no GitHub e dois envios para
o servidor do projeto**, e esta é a lista completa, campo por campo. O servidor do projeto está ativo e recebe **só o que esta seção lista**, nada além. Os dois
envios para ele (contagem e relato) têm interruptor ou só saem quando você aperta **Enviar**.

### 0) Checagem de atualização (API pública do GitHub; sem enviar dados)

O deck consulta a lista pública de releases do GitHub (`github.com/amfsizzy/PokeDeck`), sem login e **sem enviar nenhum
dado seu**: só o nome do programa e a versão (`PokeDeck/0.3.2`) no cabeçalho do pedido, como qualquer navegador faria.
Roda 1 vez ao abrir e a cada 6 h com o app aberto (também na bandeja), e quando você clica em **Procurar atualização**. Achou versão nova, avisa uma vez por versão (aviso roxo "Versão nova disponível" no deck, e um aviso na bandeja se o deck estiver lá); sem rede, fica quieto. Só avisa, nunca instala sozinha. O exe só é
baixado quando você clica em **Atualizar**, só desse repositório, e só é usado se o SHA-256 publicado bater.

### 1) Contagem anônima de uso (`POST /ping`; ligada por padrão, desliga em ⋯ → "Enviar contagem anônima de uso")

Só **uma vez por dia**, ao abrir o app. O corpo do pedido tem exatamente **2 campos**:

| Campo | O que é |
|---|---|
| `id` | código aleatório de 128 bits, gerado nesta instalação pelo sistema (não vem do PC, do Windows, do usuário nem das contas). Apagar o `deck.json` gera outro. |
| `versao` | o número da versão do app, por exemplo `0.3.2` |

**Não vai:** nome, e-mail, contas, nicks, pontos, caminhos, nome do PC ou do usuário, configurações, lista de lives, nada do jogo.
O pedido de rede, como qualquer pedido, chega ao servidor com o seu IP e um cabeçalho `User-Agent` (`PokeDeck/0.3.2`): o
servidor **não grava nenhum dos dois** (veja abaixo).

**O que o servidor guarda por aviso:** uma única entrada com a **data (dia, sem hora)**, um **hash** (SHA-256 de
`segredo do servidor + dia + id`, cortado) e a **versão**. Como o dia entra no hash, **o mesmo id dá hashes diferentes
em dias diferentes: o servidor não consegue ligar um dia ao outro** nem voltar do hash para o id. Por isso ele só sabe
"quantas instalações abriram hoje", nunca "quem" nem "há quantos dias". Nada de IP, `User-Agent`, hora exata, cookie
ou cadastro. As entradas somem sozinhas em 120 dias. O limite anti-spam usa o IP só na memória do servidor (como hash com
sal que muda sozinho), nunca no disco, e o registro de requisições do Cloudflare fica desligado.

### 2) Relato de bug ou sugestão (`POST /relato`; só quando você aperta **Enviar**)

Menu **⋯ → Reportar bug / sugestão**. O corpo do pedido tem estes campos, e **só estes**:

| Campo | O que é | Quando |
|---|---|---|
| `tipo` | `bug` ou `sugestao` | sempre |
| `texto` | **o que você digitou** na janela (até 4000 caracteres) | sempre |
| `versao` | número da versão do app | sempre |
| `diagnostico` | o diagnóstico limpo, **exatamente como aparece na prévia** da janela (até 12000 caracteres) | só em bug, com "Anexar diagnóstico" marcado (dá para desmarcar) |

O diagnóstico é montado por lista de campos permitidos: versão do app, Windows (nome e build), .NET, WebView2, **quantas**
contas estão ligadas (só o número), memória e CPU do app, quais recursos estão ligados/desligados e as **últimas linhas
do log do app**, já limpas de nomes de contas, nicks, usuário e nome do PC, caminhos, e-mails, IPs, tokens e cookies
(linhas que falam de login ou credencial somem inteiras). **As linhas do log trazem data e hora** de cada evento: você as vê
na prévia antes de enviar.

O relato **vira uma issue pública** neste repositório, com o rótulo `bug` ou `sugestão`: **não escreva senhas nem dados
pessoais**, o texto que você digita não passa pelo filtro do diagnóstico (o servidor só tira e-mails e tokens óbvios). Quem
cria a issue é o servidor do projeto; o app não tem nenhum token do GitHub. O servidor **não grava IP, `User-Agent` nem
id de instalação** junto do relato: a issue não tem nada que ligue o relato a você, a não ser o que você mesmo escrever.
Se o GitHub estiver fora do ar, o relato fica numa fila curta do servidor (até 7 dias, só o texto da issue) e é reenviado
sozinho; o app avisa você.

### Teste de conexão do diagnóstico (só quando você abre o diagnóstico)

O diagnóstico testa a conexão do seu PC com o **site do jogo** (`pokeidle.io`): consulta o DNS e abre a página inicial do
jogo, só para mostrar o status, o tempo de resposta e se o relógio do PC está certo. É o mesmo endereço que o jogo já usa
dentro do app, e **nenhum dado seu vai nesse teste**: só o nome do programa (`PokeDeck-diagnostico/1.0`) no cabeçalho do pedido.

### O que NÃO sai
Contas, logins, cookies, senhas, nicks do jogo, nomes de contas, ouro, pokémon, pontos, lives escolhidas, caminhos e arquivos
do seu PC. O **Modo assistente** (opcional) só grava arquivos de leitura na sua pasta e **não envia nada** para fora.

## Aviso de risco das automações

O PokeDeck automatiza coisas: resgate de pontos da Twitch/Kick, baú de bônus, várias lives abertas ao mesmo tempo,
recompra, fila de PvP, AutoHunt. **Nada disso foi confirmado como permitido** pelos termos do jogo, da Twitch ou da Kick.
**Use por sua conta e risco**: existe a chance de bloqueio ou suspensão de contas. Se o jogo ou uma plataforma pedir que
estas funções saiam do ar, elas serão retiradas. Recompra e Auto Market gastam ouro de verdade: confira os valores e
comece por uma conta só.

## Extensões de terceiros

Extensões como **/hunt for PokeIdle** (Liang), **Rotom Sniper** e **Auto Hunt for PokeIdle** **não vêm junto** com o
PokeDeck. Cada uma é de seu autor e tem a sua licença. O PokeDeck só usa a **API pública da /hunt**, sem copiar código dela.
Antes de instalar uma extensão (🧩 Extensões), o app mostra as permissões do `manifest.json` e pede confirmação: a
extensão roda dentro do perfil da conta, que tem o seu login. Instale só as que você confia.

## Modo assistente (Avançado)

Opcional, **desligado por padrão**, para usuários avançados. Fica em ⋯ (Mais) → Modo assistente, rotulado "Avançado".

O que é: deixa uma IA que você já usa no seu PC (por exemplo o Claude ou outra IA local) **ler** o estado das contas.
**A IA NÃO faz ações concretas no jogo**: não compra, não vende, não anuncia, não move pokémon, não troca a caçada e não
clica. Ela só pede **leituras**: o app grava arquivos de leitura (pasta `assistente\`). Nada é enviado para fora do seu PC
pelo PokeDeck.

Como usar: ligue o interruptor; a IA cria `assistente\pedido.txt`; o app grava os arquivos (`conta-N.json`, `geral.json`…)
e apaga o pedido. Desligar apaga a pasta. Os arquivos passam por um filtro que remove token, cookie, senha, e-mail e
afins, mas **mostram os dados reais da sua conta** (nick, nível, ouro): quem tiver acesso à pasta vê isso.
Detalhes em [docs/MODO-ASSISTENTE.md](docs/MODO-ASSISTENTE.md) e exemplos fictícios em `docs/exemplo-assistente`.

**Leitura (opcional, desligada por padrão).** Ao lado do rótulo do Modo assistente há uma pílula pequena, "Leitura". Ligada, a
IA pode pedir ao app para **abrir telas do jogo só para olhar** (mercado, Market, mochila, ficha de pokémon, o "Comparar" do
próprio jogo), trocar de aba, rolar, ler e fechar. Continua sem comprar, vender, anunciar, confirmar, mover pokémon ou
trocar a caçada: cada clique vem de uma lista fechada e os botões de ação do jogo são vetados antes de qualquer clique. Uma
faixa roxa mostra "Assistente lendo, só olhando" com o botão **Parar**; se você mexer na tela, ele para e fecha o que
abriu. No máximo 20 cliques por minuto. Só vale com o Modo assistente ligado. Detalhes em [docs/LEITURA-TOTAL.md](docs/LEITURA-TOTAL.md).

**Os riscos são de quem ligar.** Se a sua IA tiver outras ferramentas além deste modo, o que ela fizer com elas não é
responsabilidade do PokeDeck.

## English summary

**Version 0.3.2 BETA (pre-release).** PokeDeck is an unofficial fan project, **based on PokeIdle Multi by Artur Bruno (MIT)**, in a separate repository: a Windows
app to play PokeIdle.io on several accounts in one window (separate WebView2 profiles), with video-less Twitch/Kick lives
for the XP bonus, auto-restock, PvP queue and its own HUD. All data stays on your PC. Besides an update check against GitHub's public releases API on start and every 6 h while the app is open (no data sent; it only announces a new version, once per version), the only network calls the project
itself makes are an optional anonymous once-a-day usage ping (random per-install id + version, can be turned off) and an
optional bug/suggestion report that you preview before sending; with no server address configured, nothing is sent.
Automations may violate the rules of the game/platforms: use at your own risk. Third-party extensions (/hunt, Rotom
Sniper, Auto Hunt) are not included. The optional "Assistant mode" (off by default, Advanced) only writes read-only files;
it never buys, sells or clicks in the game. See NOTICE.md and LICENSE.

## Créditos e licença

> **Baseado no [PokeIdle Multi](https://github.com/artbruno35/PokeIdleMulti), de Artur Bruno (licença MIT).**

Este é um projeto **independente (repositório separado)**, **baseado no PokeIdle Deck / PokeIdle Multi de Artur Bruno**
([artbruno35/PokeIdleMulti](https://github.com/artbruno35/PokeIdleMulti), licença MIT, versão 2026.11.20). A base é dele; as
modificações estão por cima. Veja [NOTICE.md](NOTICE.md) e [LICENSE](LICENSE): o copyright original foi mantido e acrescentei
só a linha do PokeDeck.

[MIT](LICENSE): Copyright (c) 2026 Artur Bruno; Copyright (c) 2026 PokeDeck (modificações).
