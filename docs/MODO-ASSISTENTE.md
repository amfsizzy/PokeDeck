# Modo assistente (Avançado, opcional, desligado por padrão)

Opcional, desligado por padrão, para usuários avançados; os riscos são de quem ligar. Deixa uma IA (Claude ou outra, no mesmo PC) **ler** o estado das contas do PokeDeck. **A IA não faz ações concretas no jogo**: não compra, vende, anuncia, move pokémon, troca caçada nem clica. Só pede leituras (arquivos de leitura e consultas de leitura, como pesquisar o mercado ou abrir telas só para ler).

## Ligar e desligar

Menu **⋯ (Mais) da HUD → Modo assistente** ("deixa o assistente ler o estado das contas (só leitura)"). Desligado por padrão; fica salvo no `deck.json` (`Assistente`).

- **Ligado**: o deck só vigia a pasta `assistente\` (um `FileSystemWatcher`). **Nada é lido nem gravado por tempo.** Sem pedido, o custo é zero de gravação e zero de leitura de página.
- **Desligado**: a pasta `assistente\` é apagada, o vigia é fechado e a página para de guardar dados (na próxima carga o script nem entra).

Pasta: `%LOCALAPPDATA%\PokeDeck\assistente\` (com `--data-dir`, dentro dessa pasta de dados).

## Como pedir um instantâneo

O assistente cria o arquivo `assistente\pedido.txt` (conteúdo livre). O deck vê, grava tudo na hora e **apaga o pedido**. Quando `pedido.txt` sumir e `geral.json` tiver `gravadoEm` novo, está pronto. Escrita atômica (`.tmp` + renomear): o arquivo nunca aparece pela metade.

## Consultas sob pedido (só leitura)

O assistente pode **pesquisar sozinho**, sem a pessoa abrir o mercado nem digitar nada. O pedido é o mesmo `assistente\pedido.txt`, agora com **uma linha por consulta**: `verbo conta=N chave=valor chave="valor com espaço"`. Pedido sem nenhuma linha com `=` (texto livre) continua pedindo o instantâneo de antes.

### Pedidos aceitos

| Linha | O que faz | Mensagem que o app manda ao jogo |
|---|---|---|
| `mercado conta=1 busca=Dratini` | espécies do Mercado da Comunidade que casam com o nome (anúncios, shinys, menor preço em coins e gemas, P5, TM) | `market.especies` |
| `mercado conta=1 especie=Dratini pagina=2` | os **anúncios** da espécie (vendedor, preço, ficha com IVs, nota, nível…); o nome vira id pela lista de espécies (2 mensagens); `especie=147` (id) usa 1 | `market.especies` + `market.listar` |
| `mercado conta=1 ordem=baratos moeda=gemas pagina=1` | a lista de espécies com outra ordem/moeda/página | `market.especies` |
| `mercado conta=1 tipo=itens` | resumo do mercado de itens (por item: anúncios, unidades, menor preço) | `market.itens` |
| `mercado conta=1 vendedor=Fulano` | procura um vendedor pelo nick | `market.vendedor` |
| `precos conta=1 pagina=0` | Tabela de preços (últimas vendas do mercado, 30 por página) | `market.historicoGlobal` |
| `ranking conta=1 aba=nivel` | ranking; abas `nivel poder medalhas capturas torre coins gemas elo pvpMensal bosses guild guildGlobal` (padrão `nivel`; `bosses` aceita `boss=<chave>`) | `ranking.pedir` |
| `perfil conta=1 nick=Bezeno` | perfil público de um jogador (nível, capturas, vitrine de pokémons…) | `ranking.perfil` |
| `resumo` | o **resumo da noite** do deck (as mesmas linhas do menu ⋯ → Resumo da noite: pontos, bônus, baús, pausas, RAM, tempo farmando sem ninguém mexer). Leitura do diário local do deck: **não pede `conta=`**, não fala com o jogo e não conta no limite de 3 s / 120 por hora. A resposta vem em `resumo` (lista de linhas de texto) | nenhuma (nada vai ao jogo) |
| `guilda conta=1 id=168` ou `nome=BRUTALITY` | detalhe de uma guilda (membros, times); `nome=` acha o id no ranking global (2 mensagens) | `guild.detalhe` (+ `ranking.pedir`) |

### Telas do jogo (todas as páginas, só leitura)

Cada tela do jogo ganhou a consulta de **leitura** equivalente à que o cliente faz ao abrir a tela. Mapa de cada tela (o que vem no `welcome`/estado, o que é pedido ao abrir) e o que fica **bloqueado**:

| Tela do jogo | Pedido | De onde vem | Resposta | Ações da tela que continuam BLOQUEADAS |
|---|---|---|---|---|
| Ginásio | `ginasios conta=1` | `ginasio.info` → `ginasio` | `info`: 18 ginásios (tipo, líder, poder, desde quando), nível mínimo, limite do time | `ginasio.desafiar`, `ginasio.painel`, `ginasio.salvar` (registrar time) |
| Torneio | `torneio conta=1` (os três) ou `tipo=campeonato`/`showdown`/`comunidade`; `tipo=campeonato id=2026-12-15` (detalhe de um campeonato) | `campeonato.info`, `showdown.info`, `comunidade.info` (cada um só com o que a tela manda: `id`/`resumo`) | `campeonato` (Mundial/Amador: datas, inscrições, prêmio), `showdown`, `comunidade` (copas dos streamers) | `campeonato.inscrever/cancelar`, `showdown.inscrever/cancelar`, `comunidade.criar/inscrever/sair/excluir` |
| Casa | `casas conta=1 raridade=rara pagina=1` (raridades `comum incomum rara mitica lendaria`); `casas conta=1 tipo=bikes` (Registro de Bikes) | `casas.listar`, `bicicletas.listar` | `casas.lista`: total, contagem por raridade, 30 por página (dono, criador, raridade) | `casa.craftar/fabricar/entrar/sair/usar`, `casa.sincronizar`, `bicicleta.*` |
| Shop/Loja | `loja conta=1` | sem mensagem: `welcome` guardado (vitrine de gemas `lojaProdutos`, NPC `itensCompraveis`, `catalogoBolas`) + GET `/diamantes/precos` | preços e produtos | `shop.buy`, `loja.comprar/equipar`, `shop.autoColecao`, `shop.sell*` |
| Market (NPC) | `loja conta=1` (os preços do NPC vêm no mesmo `welcome`) | idem | idem | `shop.buy`, `shop.sellPokemon`, `shop.sellAllPokemons` |
| RMT (Mercado da Comunidade) | `mercado …`, `precos …` (acima) | `market.*` | acima | `market.comprar/anuncio/cancelar/estender/criar…` |
| Wiki (Pokepédia) | `wiki conta=1` (lista capítulos); `wiki conta=1 pagina=inicio` ou `pagina="Nota, Poder e Calculadora"` | GET `/pokepedia.mjs` (o módulo da wiki que a própria tela usa; nenhuma mensagem ao jogo, nenhuma tela aberta) | `paragrafos`: o texto do capítulo (itens de lista com `- `) | nenhuma ação existe na wiki; `wiki.economia` (números ao vivo do capítulo Economia) não é consultado |
| Mapa/caçadas | `mapa conta=1` | GET `/assets/world/map-markers.json` + `huntSlug`/`outlandTier` do estado | marcadores do mundo e onde a conta está | `hunt.select`, `outland.tier`, `centro.*`, `safari.entrar` |
| Boss (eventos) | `bosses conta=1` | `raid.info` → `raid` | edição (datas de inscrição, equipe, batalha), prêmios | `raid.inscrever`, `raid.equipe`, `boss.entrar/sair/auto` |
| Torre | `torre conta=1` | `torre.info` → `torre` | rotação do dia, recorde, tokens | `torre.entrar/escolher/sair` |
| PvP | `pvp conta=1`; `tipo=guilda` (guerra de guildas); `tipo=tabela pagina=2` (tabela semanal, 100 por página); `tipo=mensal pagina=0` | `pvp.info`, `guild.pvp.info`, `pvp.tabela`, `pvp.mensal` | `pvp`, `guild`, `pvpTabela`, `pvpMensal` | `pvp.fila.entrar/sair`, `pvp.time.salvar`, `pvp.formacao.*`, `guild.pvp.registrar/equipe.salvar` |
| Pokédex | `pokedex conta=1` (vistos/capturados do estado); `pokedex conta=1 fichas=1` (fichas de raid de cada espécie) | estado guardado; `raid.fichas` | `pokedex`, `topCatch` / `fichas` | nenhuma (a tela só lê) |
| Inventário / carteira | `inventario conta=1` | estado guardado (`items`, `balls`, `gold`, `diamonds`, `orbs`…) | itens e moedas | `item.use`, `bolsa.descartar`, `colecao.mover` |
| Passe | `passe conta=1` | estado guardado (`passe` do `welcome`) | `progresso` (degrau, sequência, já resgatou hoje) | `passe.resgatar`, `passe.comprarVip` |
| Depósito | arquivo `conta-N-deposito.json` (instantâneo, abaixo) | estado guardado | todos os pokémons | `colecao.mover`, `team.move`, `pokemon.*` |
| Ranking, Perfil, Guilda | `ranking`, `perfil`, `guilda` (acima) | `ranking.*`, `guild.detalhe` | acima | `guild.entrar/doar/convidar/…` |

Sem tela de Missões/Conquistas no jogo (só as "conquistas" de torneio dentro de `campeonato`). Telas abertas pela pessoa não são redesenhadas: as consultas que usam o socket (todas menos `wiki`, `loja`, `mapa`, `inventario`, `pokedex` sem `fichas`, `passe`) são **recusadas** com o modal aberto. As que não usam o socket só leem o que já está na página ou fazem um GET de arquivo do próprio site (mesma sessão da página, nunca outro endereço).

Pedido com parâmetro fora da lista (`ginasios conta=1 desafiar=1`, `casas conta=1 tipo=comprar`, `torneio conta=1 tipo=inscrever`…) é recusado antes de existir mensagem.

Filtros do mercado (opcionais): `busca ordem(recentes|baratos|caros) moeda(todas|coins|gemas) pagina tipos=FIRE,WATER shiny=1 p5=1 mega=1 lendario=1 tm=1 aoe=1 semoutland=1` e faixas `nivelmin nivelmax potenciamin potenciamax qualidademin qualidademax notamin notamax bstmin bstmax precomin precomax ivhpmin ivhpmax ivatkmin ivatkmax ivdefmin ivdefmax ivspatkmin ivspatkmax ivspdefmin ivspdefmax ivspdmin ivspdmax`.

Pode haver várias linhas no mesmo pedido; elas rodam em ordem. Linhas começando com `#` são ignoradas.

### Resposta

Para cada linha, o app grava `assistente\consulta-<verbo>-<busca>-<hora>.json` e, quando termina todas, **apaga o pedido** (se o assistente escreveu um pedido novo no meio, o pedido não é apagado e é atendido em seguida). Quando `pedido.txt` sumir, os arquivos estão prontos.

```json
{
  "pedido": "mercado conta=1 busca=Dratini",
  "conta": 1, "pediuEm": "…", "somenteLeitura": true,
  "ok": true, "verbo": "mercado",
  "enviados": [ { "t": "market.especies", "busca": "Dratini", "ordem": "recentes", "pagina": 0, "…": "…" } ],
  "resposta": { "t": "market", "aba": "especies", "total": 1, "pagina": 0, "porPagina": 24,
                "linhas": [ { "speciesId": 147, "nome": "Dratini", "anuncios": 23, "shinys": 19, "minGold": null, "minOrb": 100, "temP5": true, "tipos": ["DRAGON"] } ] },
  "terminouEm": "…"
}
```

Recusa ou erro: `"ok": false` e `"recusado"` com o motivo (ou `"erro"`, por exemplo "o jogo não respondeu em 8 s"). **Toda recusa também vira arquivo** (`consulta-recusada-…` quando nem o verbo é válido) e uma linha em `assistente\consultas.log` (hora, resultado, pedido). Ficam só as 60 consultas mais novas. Exemplos reais: `docs\exemplo-assistente\consulta-mercado-busca.json`, `consulta-mercado-especie.json`, `consulta-ranking-1.json`, `consulta-recusada-comprar.json`.

### Segurança: o que NUNCA sai

- **Lista de permitidos em duas camadas.** (1) No deck: só os verbos acima, `conta=` obrigatório. (2) No `assistente.js` (único código que fala com o jogo): a mensagem tem de casar **exatamente** com um dos 21 tipos de consulta (os 8 acima + 13 das telas: `ginasio.info`, `campeonato.info`, `showdown.info`, `comunidade.info`, `casas.listar`, `bicicletas.listar`, `raid.info`, `raid.fichas`, `torre.info`, `pvp.info`, `guild.pvp.info`, `pvp.tabela`, `pvp.mensal`) (comparação exata do `t`), só com os campos listados e cada valor validado (texto curto sem aspas/barra, números dentro de faixa, abas conhecidas). Qualquer coisa fora disso é recusada **antes** de existir mensagem. O pedido nunca vira texto de mensagem: o objeto é montado campo a campo e serializado, então injeção (`","t":"market.comprar`) não passa.
- Comprar, vender, anunciar, cancelar, trocar, mover pokémon, loja NPC, doar, entrar em guilda, chat, e também **desafiar ginásio, inscrever/cancelar em torneio, criar copa, craftar/fabricar/entrar em casa, comprar na loja ou no passe, resgatar o passe, entrar na torre/boss, entrar na fila do PvP, salvar time, escolher caçada**: **não existem** neste caminho. O teste automático confere os tipos de mensagem que o cliente do jogo manda (`scripts\tipos-do-cliente.txt`, 246): só os 21 de consulta passam e todo o resto é recusado; o código nem cita os tipos de ação e há um só `send` e um só `fetch` (método GET, só os caminhos `/diamantes/precos` e `/assets/world/map-markers.json`) no arquivo.
- **Limite por conta:** no máximo 1 consulta a cada 3 s (um pedido com várias linhas espera entre elas; consulta de 2 mensagens também) e 120 por hora; passou disso, a linha é recusada com o motivo. Só com o Modo assistente ligado; sem pedido, nada roda (nenhum timer, nenhuma consulta em segundo plano).
- **Sem roubar a tela:** a consulta é mandada pelo socket sem abrir nada no jogo (o mercado responde mesmo com a tela fechada). Se a pessoa está com **qualquer tela aberta** no jogo da conta (modal), a consulta é recusada com "há uma tela aberta no jogo desta conta", para a resposta não redesenhar a tela dela. Nada de foco, clique ou troca de aba.
- A resposta passa pelo mesmo filtro de segredos do resto do modo (chaves e textos com cara de token/e-mail/sessão saem).

### O que dá e o que não dá para consultar

Dá: Mercado da Comunidade (espécies, anúncios de uma espécie com preço e ficha, resumo de itens, vendedor, tabela de preços), rankings (12 abas), perfil de jogador, detalhe de guilda, e as telas Ginásio, Torneio, Casa/Bikes, Boss, Torre, PvP (info, guerra de guildas, tabela, mensal), Pokédex, Loja/Market NPC, Mapa, Wiki, Inventário e Passe (tabela "Telas do jogo").
Não dá: seus anúncios, histórico de vendas/compras da conta, favoritos (outras mensagens, não incluídas de propósito), a loja NPC (preço vem do `welcome`, ver acima), anúncios de **itens** (só o resumo), critérios de ordenação avançados (`criterios`), e qualquer ação. Precisa da conta ligada, carregada no jogo (socket conectado) e sem tela aberta.

## Arquivos

| Arquivo | Conteúdo |
|---|---|
| `conta-1.json` … `conta-4.json` | estado de cada conta (abaixo), menos de 200 KB |
| `conta-N-deposito.json` | todos os pokémons da conta (a lista `pokemons` do jogo, com os campos usados no mercado) |
| `geral.json` | versão do app, horário, contas ligadas, **lista oficial de streamers** (Twitch/Kick), últimas linhas do `deck.log` e dos resgates |

Exemplos fictícios (valores inventados): `docs\exemplo-assistente\`.

### `conta-N.json`

- `conta`, `nomeNoDeck`, `ligada`, `quadro` (ok/warn/bad), `gravadoEm`.
- `jogo` (o que o jogo mandou pelo socket, filtrado): `conectado`, `estadoCompleto` (o `welcome` foi visto; ligar o modo numa conta já aberta só dá o quadro inteiro depois da próxima carga/reconexão), `ultimaAtualizacao`, `estado` (nick, level, xp, `gold`, `diamonds` = gemas, `orbs`, `items` (id → quantidade), `balls`, `automation`, `activeId`, `huntSlug`, `outlandTier`, `loja` (VIP, boosts), `pvp`, `bonusXp`, `caixas`, `pastas`, `vitrine`, `pokedex`…), `mercado`, `chavesNaoGravadas` (só os NOMES do que o jogo manda e o modo não grava), `pokemonsNoDeposito`, `tiposDeMensagem` (tipo → quantas vieram).
- `autohunt` (`modo` ligado/desligado, `estado` com status/filtro da /hunt), `pvp` (fila ligada + estado: na fila, vitórias, derrotas, pontos), `autoMarketRecompra` (`config` e `estado`: limites e o que a conta tem de bolas, revives, poções), `rotomSniper` (instalado/ligado/config), `bonusDasLives` (tempo restante dos bônus Twitch/Kick), `lives` (vagas, canais, no ar, saldos, "de fora"), `recursos` (`ramMB`, `cpuNucleos`).

Os nomes de campos são os do jogo, sem tradução e sem regra inventada.

### O que o mercado expõe (`jogo.mercado`)

- `welcome`: o que o jogo manda ao entrar: `mercado` (regras: categorias do catálogo, taxas de orb/gold, `pokemonMin`, cooldowns, máximo de anúncios), `itensCompraveis` (item, preço), `catalogoBolas`, `lojaProdutos` (a vitrine de gemas, só id/nome/preço/desconto).
- `mensagens.market`: as **últimas 6** respostas do **Mercado da Comunidade** (botão RMT do jogo) como vieram: aba `especies` com `linhas` (espécie, nº de anúncios, shinys, menor preço em gold e em orb, tem P5, tem TM…), página, ordem, filtros. **Só chega quando a aba é aberta no jogo**; o que fica é o último recebido, com `em` (horário). Telas de detalhe ("Ver ofertas") entram do mesmo jeito.
- A loja NPC (botão Market: comprar bolas/poções, vender pokémon do depot) é calculada pelo próprio jogo: não há mensagem de preços além do `welcome`/`itensCompraveis`.
- `http`: respostas JSON do próprio site com "mercado/loja/preço" no caminho, se houver (no teste não houve nenhuma).

### Lista oficial de streamers (`geral.json → streamersOficiais`)

O bloco `twitch` e o bloco `kick` do estado, como o jogo manda: `pct`/`minutos` (tamanho e duração do bônus), `recompensas` (tipo xp/captura/shiny, título, **custo** em pontos), `pacotes`, e `oficiais` (nome, `canal` na Twitch ou `slug` na Kick, `aoVivo`, `espectadores`, `ativo`). O login e os bônus **da pessoa** não entram.

## O que NÃO é gravado

Filtro por **lista de permitidos**, em duas camadas:

1. Na página (`assistente.js`): só as chaves do estado da lista de permitidos (ou com nome de mercado/loja/preço) entram; cada valor passa por um filtro que deixa só números, booleanos, textos curtos, listas e objetos (até 5 níveis). Todo o resto vira só um **nome** em `chavesNaoGravadas`. Mensagens de batalha nem são lidas.
2. No deck (`Assistente.Clean`), sobre o JSON final de cada arquivo: remove qualquer chave com nome de cookie, token, senha, e-mail, sessão, autorização, hash, assinatura, login, IP, dispositivo… e troca por `[removido]` textos com cara de JWT, e-mail, `Bearer`, `auth-token`, id de sessão, uuid, texto opaco longo ou hexadecimal longo. Linhas de log com essas palavras são descartadas.

Nunca entram: cookies, tokens, cabeçalhos de autenticação, senhas, e-mails, ids de sessão. O modo não captura tela e não abre porta de rede. Ao jogo, só manda as mensagens de consulta da lista de permitidos (seção "Consultas sob pedido"), e só quando há um pedido; fora isso o script só escuta o socket e o `fetch` de respostas de mercado.

## Custo

Sem pedido: um `FileSystemWatcher` e o script na página, que lê só as mensagens `welcome`, `estado` e de mercado (a batalha, o chat etc. só são contadas por nome). Com pedido: uma leitura de cada conta aberta (o que já está na memória do script, o resumo do AutoHunt/PvP/recompra e as lives) e a escrita de 9 arquivos pequenos.

## Testes

- `node scripts\teste-consultas.cjs`: pedido em texto, lista de permitidos (nenhuma compra/venda/anúncio/cancelar/troca sai, nem forjada), limite de 3 s e 120/h, desligado/desconectado. Inclui: os 246 tipos do cliente do jogo (só os 21 de consulta passam), a lista de ações de cada tela, as consultas das telas, e wiki/loja/mapa/inventário/passe sem mensagem.
- `scripts\lancar-teste-tudo.ps1` + `node scripts\teste-tudo-live.cjs 9393`: instância oculta de teste (CDP) com uma consulta real de cada tela nova, os frames que saíram pelo socket, recusa das ações, tela aberta e varredura de segredos.
- `scripts\lancar-teste-consultas.ps1` + `node scripts\teste-consultas-live.cjs 9391`: instância oculta de teste com recompra/PvP/AutoHunt desligados; consultas reais, recusas, tela aberta, varredura de segredos.
- A consulta `resumo` é coberta no `teste-tudo-live.cjs` (devolve as linhas do resumo da noite sem `conta=` e sem nada sair para o jogo; `resumos`/`resumo_noite` são recusados).
- `node scripts\teste-assistente.cjs`: filtro e serialização (chaves/valores secretos em qualquer nível, só o permitido, deltas, limite de 200 KB, lista oficial, stop/start).
- `scripts\lancar-teste-assistente.ps1` + `node scripts\teste-assistente-live.cjs 9381`: instância oculta de teste (CDP): interruptor do menu, pasta vazia sem pedido, `pedido.txt`, abrir Market e RMT no jogo, desligar apaga a pasta, varredura dos JSON por padrões de segredo.
