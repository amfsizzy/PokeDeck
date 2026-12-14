# Leitura total do assistente (vem junto com o Modo assistente)

Ligue no menu **Configurações** (⋯), grupo **Assistente de IA**, no interruptor **Modo assistente**: ele liga o assistente e a leitura juntos (não há mais um interruptor Leitura separado). Desligar desliga os dois. O texto do item diz que a IA lê status, drops, menus e batalha, nunca chat, amigos e bloqueios, e que o simulador liga esse modo. Abrir o simulador liga o Modo assistente sozinho. No `deck.json` só existe `Assistente`; `Leitura` e `LeituraAmpla` são derivados dele (um arquivo antigo com esses campos abre igual e eles são ignorados).

## O que faz
A IA escreve linhas no `assistente\pedido.txt`, uma por passo: `tela conta=N acao=<ação> chave=valor`. O app navega, lê e grava `assistente\consulta-tela-...json`. Cada passo vai também para o `consultas.log` e para o `deck.log`.

| ação | exemplo | o que faz |
|---|---|---|
| `abrir` | `tela conta=1 acao=abrir alvo=mercado` | alvos: `mercado` (RMT), `market` (Market NPC), `bag`, `calculadora` |
| `aba` | `tela conta=1 acao=aba nome=vender alvo=market` | só abas da tabela (mercado: pokemon, item, leilao, todas, gold, orb, voltar; market: comprar, vender; bag: treinador, raros, pedras, skins, colecao, bestiario; calculadora: comparar, nota) |
| `rolar` | `tela conta=1 acao=rolar quanto=pagina` | pagina, fim, topo |
| `pagina` | `tela conta=1 acao=pagina n=2` | usa só as setas do paginador do mercado |
| `ofertas` | `tela conta=1 acao=ofertas n=1` ou `especie="Ancient Pinsir"` | "Ver ofertas" da espécie n (único botão `comprar` liberado, só pelo texto exato). Com `especie=` digita o nome na busca do mercado e abre as ofertas da espécie de nome EXATO (Pinsir não confunde com Ancient Pinsir), sem rolar páginas; se não achar, recusa dizendo o que a busca mostrou |
| `buscar` | `tela conta=1 acao=buscar nome=Venusaur` | digita o nome na busca da tela aberta (mercado: `#cm-busca`; Market>Vender: `#mk-pk-busca`). Só filtra a lista; nunca dá Enter nem envia nada. Ao fechar, a busca volta a ficar vazia |
| `ficha` | `tela conta=1 acao=ficha n=3` | abre a ficha da oferta n (mercado) ou do pokémon n (Market>Vender) |
| `ficha` (por nome) | `tela conta=1 acao=ficha nome=Diglett n=2` | no Market>Vender: busca o nome no depósito e abre a n-ésima ocorrência; no mercado: a n-ésima oferta daquela espécie na lista aberta |
| `ficha` (time) | `tela conta=1 acao=ficha fonte=equipe n=4` | abre a ficha do pokémon n do time (painel Equipe da tela principal, 5 botões "i"; n = slot do arquivo de depósito + 1). Fecha antes o menu que a Leitura abriu |
| `comparar` | `tela conta=1 acao=comparar lado=a` | manda a ficha aberta para o lado A ou B do "Comparar" do jogo (simulação local). Com a ficha do time, qualquer pokémon da conta vai no lado A |
| `ler` | `tela conta=1 acao=ler` ou `o=lista|ficha|comparar|bag` | devolve números lado a lado. `o=comparar` traz `vencedor` ("A"/"B"/"empate"/null) e `percentual` (número) lidos da tela |
| `fechar` | `tela conta=1 acao=fechar alvo=tudo` | fecha só o que a Leitura abriu |

`abrir alvo=mercado` com o mercado já aberto dentro das ofertas de uma espécie volta à lista de espécies (clica em "‹ Todas as espécies"; também há `aba nome=voltar`).

## Comparar qualquer pokémon da conta (lado A)
1. Time (5): `ficha fonte=equipe n=1..5` e depois `comparar lado=a`.
2. Depósito: `abrir alvo=market`, `aba nome=vender alvo=market`, `ficha nome=<espécie> n=<ocorrência>`, `comparar lado=a`.
3. Lado B: uma oferta do mercado (`abrir alvo=mercado`, `ofertas especie=<nome>`, `ficha n=1`, `comparar lado=b`).
Nada move, solta, vende, evolui nem troca time: só abre fichas e manda para a calculadora local do jogo.

## Lista de pokémons da conta (a Mochila não tem)
A Mochila (`o=bag`) mostra itens por bolso, não pokémons. A lista de pokémons (time + depósito, com nível, nota, `poder`, IVs...) vem do arquivo `conta-N-deposito.json`, gravado quando o Modo assistente recebe um pedido de instantâneo (`pedido.txt` com texto livre, sem `=`); saldos vêm do verbo `inventario`. `ler o=bag` repete esse aviso na resposta.

## Moedas (conferido com a wiki do jogo)
- `gold` = ouro (Coins).
- `gema vermelha (RMT)` = a Gema do Mercado da Comunidade (campo `orb`/`orbs` do jogo); entra e sai em USDT.
- `gema azul` = o Diamante da Loja (campo `diamonds`), comprado com Pix ou cartão; não se vende no mercado, por isso não aparece nas ofertas.
- Não existe conversão entre as moedas. `precoPorNota` só se compara dentro da mesma moeda.

## Poder: três números diferentes
O mesmo pokémon mostra números diferentes porque são medidas diferentes (wiki do jogo, capítulo Nota, Poder e Calculadora): o `poder` do depósito é o ⚔ do ranking (nível x 10 x score); a ficha mostra Poder no PvE (força na caça) e no PvP (nível comprimido acima de 150), e o Comparar mostra o ⚔ do duelo contra o oponente escolhido. A wiki não diz qual deles usar para comparar força; a Leitura só entrega os rótulos, sem escolher.

`capturar` (imagem) não está habilitado. Qualquer outra ação, alvo ou aba é recusada antes de existir clique.

## Garantias
- Tabela fechada de seletores; a pessoa que pede só escolhe nomes. Lista de veto (botões de comprar/vender/anunciar/depositar/sacar, Mega, Reduzir nível, CAÇAR, ir ao Centro, copiar/baixar, favoritar, DM, confirmar...) vence a tabela e é aplicada antes de cada clique.
- Máximo 20 cliques por minuto por página, contando também os cliques de fechar e de limpar a busca (fechar o que abrimos nunca é recusado, mas conta). Pedido com a mesma chave repetida (por exemplo `acao=` duas vezes) é recusado. Faixa com **Parar**; clique ou tecla real da pessoa também para tudo. Sem passo novo por 90 s, fecha sozinho. Não toca em tela que a pessoa abriu.
- Leitura: nível, P, IV, qualidade, Nota, preço (com a moeda) de cada oferta; ficha com Poder PvE/PvP; resultado do Comparar. A única conta derivada é `precoPorNota` = preço ÷ Nota (divisão simples, rotulada, não é fórmula do jogo). Nick de vendedor não é lido nem gravado.
- Os arquivos passam pelo mesmo filtro do Modo assistente (sem token, cookie, e-mail).
- Para números completos do mercado e do depósito, prefira as consultas do próprio assistente (`mercado`, `inventario`), que vêm das mensagens do jogo; a tela serve para o que só existe nela (Comparar, Poder PvE/PvP, nota).
- Os seletores valem para o jogo v1.537.4: se o jogo mudar, o passo é recusado ("não achei o botão esperado").
