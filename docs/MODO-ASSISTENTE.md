# Modo assistente (só leitura)

Deixa o assistente (Claude, no mesmo PC) **ler** o estado das contas do PokeDeck sem foto e sem poder clicar, comprar ou vender. Nenhuma ação no jogo existe neste modo; o app só faz **consultas** (pedido explícito, lista de permitidos, abaixo).

## Ligar e desligar

Menu **Configurações (⋯) da HUD → Assistente de IA → Modo assistente** ("deixa o assistente ler o estado das contas (só leitura)"). Desligado por padrão; fica salvo no `deck.json` (`Assistente`).

- **Ligado**: o deck só vigia a pasta `assistente\` (um `FileSystemWatcher`). **Nada é lido nem gravado por tempo.** Sem pedido, o custo é zero de gravação e zero de leitura de página.
- **Desligado**: a pasta `assistente\` é apagada, o vigia é fechado e a página para de guardar dados (na próxima carga o script nem entra).

- **Um interruptor só**: o Modo assistente e a leitura (ampla e de telas) são a mesma coisa. Ligado = assistente + leitura juntos; desligado = nenhum dos dois. O item mostra 1 ou 2 frases: lê status, drops, menus e batalha, nunca chat, amigos e bloqueios, e o simulador liga este modo (abrir o simulador liga o Modo assistente).

Pasta: `%LOCALAPPDATA%\PokeDeck\assistente\` (com `--data-dir`, dentro dessa pasta de dados).

## Como pedir um instantâneo

O assistente cria o arquivo `assistente\pedido.txt` (conteúdo livre). O deck vê, grava tudo na hora e **apaga o pedido**. Quando `pedido.txt` sumir e `geral.json` tiver `gravadoEm` novo, está pronto. Escrita atômica (`.tmp` + renomear): o arquivo nunca aparece pela metade.

## Consultas sob pedido (só leitura)

O assistente pode **pesquisar sozinho**, sem a dona do projeto abrir o mercado nem digitar nada. O pedido é o mesmo `assistente\pedido.txt`, agora com **uma linha por consulta**: `verbo conta=N chave=valor chave="valor com espaço"`. Pedido sem nenhuma linha com `=` (texto livre) continua pedindo o instantâneo de antes.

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
| `resumo` | o **resumo da noite** do deck (as mesmas linhas do menu Configurações → Resumo da noite: pontos, bônus, baús, pausas, RAM, tempo farmando sem ninguém mexer). Leitura do diário local do deck: **não pede `conta=`**, não fala com o jogo e não conta no limite de 3 s / 120 por hora. A resposta vem em `resumo` (lista de linhas de texto) e em `texto` (as mesmas contas em frases, IA local 0.9) | nenhuma (nada vai ao jogo) |
| `anomalias` | relatório de anomalias por regra fixa (RAM, pausas do AutoHunt, tempo farmado, trecho medido que caiu); sem parâmetro, sem `conta=`; lê só o diário e a medição locais. Resposta em `anomalias` e `regras` | nenhuma (nada vai ao jogo) |
| `cacada` | sugestão de caçada só entre caçadas medidas e confiáveis, do mesmo pokémon, margem de 15%; sem parâmetro, sem `conta=`. Resposta em `sugestao` e `medidas` | nenhuma (nada vai ao jogo) |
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

Sem tela de Missões/Conquistas no jogo (só as "conquistas" de torneio dentro de `campeonato`). Telas abertas pela dona do projeto não são redesenhadas: as consultas que usam o socket (todas menos `wiki`, `loja`, `mapa`, `inventario`, `pokedex` sem `fichas`, `passe`) são **recusadas** com o modal aberto. As que não usam o socket só leem o que já está na página ou fazem um GET de arquivo do próprio site (mesma sessão da página, nunca outro endereço).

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
- **Sem roubar a tela:** a consulta é mandada pelo socket sem abrir nada no jogo (o mercado responde mesmo com a tela fechada). Se a dona do projeto está com **qualquer tela aberta** no jogo da conta (modal), a consulta é recusada com "há uma tela aberta no jogo desta conta", para a resposta não redesenhar a tela dela. Nada de foco, clique ou troca de aba.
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

Exemplos reais com valores cortados e o nick trocado: `docs\exemplo-assistente\`.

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

O bloco `twitch` e o bloco `kick` do estado, como o jogo manda: `pct`/`minutos` (tamanho e duração do bônus), `recompensas` (tipo xp/captura/shiny, título, **custo** em pontos), `pacotes`, e `oficiais` (nome, `canal` na Twitch ou `slug` na Kick, `aoVivo`, `espectadores`, `ativo`). O login e os bônus **da pessoa** não entram. Conferido no teste: a Kick oficial tem 25 canais e **não** inclui `surskity`.

## O que NÃO é gravado

Filtro por **lista de permitidos**, em duas camadas:

1. Na página (`assistente.js`): só as chaves do estado da lista de permitidos (ou com nome de mercado/loja/preço) entram; cada valor passa por um filtro que deixa só números, booleanos, textos curtos, listas e objetos (até 5 níveis). Todo o resto vira só um **nome** em `chavesNaoGravadas`. A batalha e as demais mensagens passam pela **leitura ampla** (seção abaixo), que tem filtro próprio e nunca guarda chat, amigos nem bloqueios.
2. No deck (`Assistente.Clean`), sobre o JSON final de cada arquivo: remove qualquer chave com nome de cookie, token, senha, e-mail, sessão, autorização, hash, assinatura, login, IP, dispositivo… e troca por `[removido]` textos com cara de JWT, e-mail, `Bearer`, `auth-token`, id de sessão, uuid, texto opaco longo ou hexadecimal longo. Linhas de log com essas palavras são descartadas.

Nunca entram: cookies, tokens, cabeçalhos de autenticação, senhas, e-mails, ids de sessão. O modo não captura tela e não abre porta de rede. Ao jogo, só manda as mensagens de consulta da lista de permitidos (seção "Consultas sob pedido"), e só quando há um pedido; fora isso o script só escuta o socket e o `fetch` de respostas de mercado.

## Leitura ampla (tudo o que a página recebe do jogo, só escuta)

Desde a 0.3.3 o assistente lê **tudo o que a página recebe do jogo** (status, batalha, drops, PvP, menus...), organizado por assunto, e não só o estado e o mercado. É só escuta: o envio ao jogo (`enviar`, lista de permitidos) é o mesmo, byte a byte; não há clique; continua um só `socket.send` e um só `fetch` (o do arquivo de preços).

- **Por assunto ("balde")**: uma tabela única (`TIPO_BALDE` no `assistente.js`) leva o tipo da mensagem (campo `t`, lido do cabeçalho antes de qualquer `JSON.parse`) ao balde `estado`, `batalha`, `drops`, `pvp`, `mercado`, `outros` ou `desconhecido`. **Lista permitida**: só os tipos PROVADOS (a tabela, mais o mercado) entram com conteúdo. Tipo desconhecido cai em `desconhecido` e guarda **só** o nome do tipo, a contagem, o tamanho e os horários, nunca o conteúdo, até alguém pôr uma linha na tabela (com a prova em `docs\SIMULADOR-AMOSTRAS.md`). Só os formatos PROVADOS na coleta real (`docs\SIMULADOR-AMOSTRAS.md`) têm contador próprio.
- **Anel + tetos**: cada balde guarda só as últimas N mensagens (estado 2, batalha 4, drops 20, pvp 3, outros 5, desconhecido 0: só conta), com teto de bytes por balde e de 220 KB no total (sai primeiro a mais antiga); uma mensagem passa de 24 KB vira só "cortado"; acima de 600 KB (o `welcome`) só conta, e fora do estado nem se faz o `JSON.parse` de mensagem acima de 192 KB; cada objeto guarda no máximo 60 chaves. O balde `mercado` só conta aqui (o mercado já tem o bloco próprio `mercado`).
- **Batalha vira contador**, não pacote: abates, XP ganho (`xp`, `xpTreinador`, `xpPokemon`), ouro, dano do jogador, selvagens vistos (nível mínimo/máximo/médio, vida máxima média e maior), tempo entre abates (medido na chegada dos pacotes) e a contagem dos tipos de evento (`spawn`, `ataque`, `morte` e o que aparecer). A amostra do balde `batalha` é guardada só a cada 10 s (os contadores contam todos os pacotes). A `morte` com `drops` não vazio guarda o item no balde `drops` (formato do item ainda NÃO confirmado: guardado como veio, filtrado).
- **Índice**: `assistente\indice.json` (por conta: tipo, balde, contagem, bytes, maior mensagem, primeira e última vez, tamanho por balde e os contadores da batalha, com a versão do esquema, hoje 1) e, por conta, `conta-N-leitura.json` (contadores, anéis e índice completos). Gravados só sob pedido, junto com os outros arquivos; sem timer de fundo; somem quando o Modo assistente desliga (a pasta inteira é apagada).
- **NÃO lê chat, amigos nem bloqueios (nem a contagem)**: tipos de mensagem de chat, amigos, bloqueios, conversa/DM/sussurro, mensagem, canal, correio, caixa de entrada, mural, notificação, grupo/party, sala, denúncia, mute, convite, comunidade, guilda e de autenticação (login, token, sessão, vínculo com Twitch/Kick/Discord) são descartados pelo cabeçalho, sem guardar nem o nome nem a quantidade; chaves com esses nomes (e `text`, `texto`, `message`, `whisper`, `fala`, `shout`, `sala`) são removidas em qualquer nível (também do `tiposDeMensagem` e de `chavesNaoGravadas`). Nomes de outros jogadores e textos de conversa NUNCA chegam ao disco, por LISTA PERMITIDA (nas duas camadas, `assistente.js` e `Assistente.cs`): texto só é guardado em chave provada (`nome`, `name`, `species`, `especie`, `item`, `golpe`, `huntSlug`, tipos elementais...) DENTRO de objeto provado (`pokemon`, `pokemons`, `selvagem`, `item`, `drops`, `ficha`, `ev`), e só no balde que o admite (pvp e outros: só `pokemon`); qualquer outro texto vira `[jogador]`, array de strings fora de chave provada vira só contagem, e abaixo de chave de pessoa (`participantes`, `jogadores`, `lista`, `top`, `membros`, `equipe`, `nick`, `dono`...) nem o nome das chaves fica. As chaves são normalizadas antes (minúsculas, sem acento, sem `_`, `-` nem `.`). Número e booleano de chave não provada ficam. Nome de tipo de mensagem só é gravado para os tipos provados; todo tipo desconhecido soma só no total `desconhecido` (contagem, tamanho e horários), sem nome. `tiposDeMensagem` usa a mesma lista (o resto soma em `outros`) e os eventos de batalha só têm nome para `spawn`, `ataque` e `morte` (o resto soma em `outros`). Mensagem de batalha acima de 32 KB só conta bytes. Tipos como `toString`, `constructor` e `__proto__` são ignorados e nada é gravado em objeto comum.
- **Segredos**: o mesmo filtro das duas camadas (JS e `Assistente.CleanLeitura` + `Clean` no C#), em qualquer nível.
- **Interruptor**: não existe mais um interruptor só da leitura. Modo assistente e leitura (ampla e de telas) são **uma coisa só**: o item único **Modo assistente** em Configurações liga os dois juntos e, desligado, nenhum dos dois funciona. `DeckConfig.Leitura` e `DeckConfig.LeituraAmpla` viraram propriedades derivadas (`= Assistente`, fora do `deck.json`). Um `deck.json` antigo com `Leitura` ou `LeituraAmpla` abre sem erro, esses campos são ignorados e o estado do Modo assistente se mantém (quem tinha o assistente ligado passa a ter a leitura ligada junto). O script da página entra sempre completo (os bytes enviados ao jogo são os mesmos de antes, com a leitura ampla ligada).

Medida (2026-12-10, instância de teste com a conta de testes caçando Barboach nível 1000; 90 s por rodada, a leitura ampla ligada e desligada na mesma sessão, duas vezes): CPU 6,9% e 5,6% de um núcleo com a leitura contra 6,8% e 9,9% sem; RAM do jogo 175 e 156 MB com contra 155 e 160 MB sem. A diferença some no ruído. Custo por mensagem no Node: ~30 a 65 µs por pacote de batalha (a ~39 por minuto) e sem diferença no `estado`; o `welcome` só conta. A memória guardada é no máximo 220 KB por conta.

## Custo

Sem pedido: um `FileSystemWatcher` e o script na página, que lê as mensagens `welcome`, `estado` e de mercado e, pela leitura ampla, classifica as demais pelo cabeçalho (sem `JSON.parse` do que só precisa ser contado) e mantém contadores e anéis pequenos na memória da página (teto de 220 KB; medidas na seção da leitura ampla). Com pedido: uma leitura de cada conta aberta (o que já está na memória do script, o resumo do AutoHunt/PvP/recompra e as lives) e a escrita de 9 arquivos pequenos.

## Testes

- `node scripts\teste-leitura-ampla.cjs`: contadores com pacotes no formato provado, segredos em qualquer nível nunca chegam ao resumo, chat/amigos/bloqueios/autenticação nunca aparecem (nem nome, nem contagem), nome de outra pessoa mascarado, tetos de tamanho, um só `send` e um só `fetch` no código, interruptor e stop.
- `scripts\lancar-teste-leitura.ps1` + `node scripts\teste-leitura-ampla-live.cjs 9431 150`: instância oculta de teste (dados de teste existentes, porta 9431): confere a leitura ampla contra um contador independente de mensagens cruas, os arquivos gravados e a varredura de segredos. `scripts\medir-leitura.ps1` mede RAM e CPU.

- `node scripts\teste-consultas.cjs`: pedido em texto, lista de permitidos (nenhuma compra/venda/anúncio/cancelar/troca sai, nem forjada), limite de 3 s e 120/h, desligado/desconectado. Inclui: os 246 tipos do cliente do jogo (só os 21 de consulta passam), a lista de ações de cada tela, as consultas das telas, e wiki/loja/mapa/inventário/passe sem mensagem.
- `scripts\lancar-teste-tudo.ps1` + `node scripts\teste-tudo-live.cjs 9393`: instância oculta de teste (CDP) com uma consulta real de cada tela nova, os frames que saíram pelo socket, recusa das ações, tela aberta e varredura de segredos.
- `scripts\lancar-teste-consultas.ps1` + `node scripts\teste-consultas-live.cjs 9391`: instância oculta de teste com recompra/PvP/AutoHunt desligados; consultas reais, recusas, tela aberta, varredura de segredos.
- A consulta `resumo` é coberta no `teste-tudo-live.cjs` (devolve as linhas do resumo da noite sem `conta=` e sem nada sair para o jogo; `resumos`/`resumo_noite` são recusados).
- `node scripts\teste-assistente.cjs`: filtro e serialização (chaves/valores secretos em qualquer nível, só o permitido, deltas, limite de 200 KB, lista oficial, stop/start).
- `scripts\lancar-teste-assistente.ps1` + `node scripts\teste-assistente-live.cjs 9381`: instância oculta de teste (CDP): interruptor do menu, pasta vazia sem pedido, `pedido.txt`, abrir Market e RMT no jogo, desligar apaga a pasta, varredura dos JSON por padrões de segredo.

## Medição por caçada (segunda rodada do simulador)

A leitura ampla agora também conta, por trecho de caçada, abates, XP, ouro e drops por minuto (`leitura.contadores.medicao`), só números. O deck grava `medicao-conta-N.json` na pasta do assistente (sem nick, até 100 trechos). O código de envio do `assistente.js` não mudou (há um teste de hash).
