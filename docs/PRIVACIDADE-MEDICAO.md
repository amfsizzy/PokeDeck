# Privacidade: o que o servidor guarda e por quanto tempo

Vale para o servidor do PokeDeck (Cloudflare Worker + banco D1, pasta `servidor/`). Feito em 14/12/2026 (etapa 0.6). O servidor ainda não foi implantado: este texto descreve o código que está no repositório e os testes que o provam (`node --test servidor/teste/*.test.mjs`).

## O que fica desligado

- A calibração (envio de medições e comparação com outros jogadores) vem DESLIGADA em instalação nova e em atualização de uma versão 0.3.x. Só a pessoa liga, em Configurações. Teste: "deck.json da 0.3.x abre com a medição DESLIGADA".
- Desligada, o app não monta lote, não cria número, não baixa nada e não envia nada.

## O que o app envia, no máximo 1 vez por dia, com a calibração ligada

Por caçada e faixa de nível: o nome da caçada (slug público do jogo), a faixa de nível do selvagem, o tempo medido (em minutos), os abates e as taxas por minuto de XP, ouro, abates e drops, tudo arredondado a 2 algarismos; a data (sem hora); a versão do app; e um número aleatório de medição que muda todo mês e não tem relação com o número do contador de uso, com o PC ou com as contas. "Ver o que seria enviado" mostra o texto exato antes.

Nunca vão: nome, nick, número da conta, ficha ou id de pokémon, itens, horário, endereço de rede. O servidor recusa o lote inteiro se vier qualquer campo a mais.

## O que o servidor guarda e por quanto tempo

| Dado | O que é | Quanto tempo |
|---|---|---|
| Contagem de uso (`pings`) | hash de (segredo do servidor + dia + número aleatório) e a versão do app. O hash muda a cada dia, então não liga um dia ao outro | 120 dias |
| Medições (`medicoes`) | hash do número de medição, caçada, dia, faixa de nível, tempo, abates e taxas arredondadas. O número de medição cru nunca é gravado | 37 dias (a janela do agregado é de 30 dias) |
| Medições recusadas (`medicoes_recusadas`) | só o dia, um motivo de uma lista fixa (por exemplo `id_invalido`) e uma contagem. Nada do pedido | 30 dias |
| Medições descartadas por caçada fora do catálogo (`slugs_descartados`) | dia e contagem | 3 dias |
| Agregado publicado (`agregado_cache`) | a mediana e os quartis por caçada e faixa, com o número de instalações; sem id, sem IP, sem hora. É o que o app baixa | substituído a cada hora de uso |
| Relatos de bug (`relatos_dia`, `fila`) | contagem do dia; se o GitHub estiver fora, a issue pronta (já limpa) espera na fila | 3 dias a contagem, 7 dias a fila |
| Trava do recálculo (`travas`) | um aluguel de 2 minutos | some sozinho |

O endereço de rede (IP) só serve para o limite de pedidos e fica na memória do Worker, nunca vai para o banco. O `wrangler.toml` deixa o registro de requisições desligado (`observability`). A Cloudflare, que hospeda o Worker, enxerga o endereço de quem conecta como qualquer provedor; o Worker não grava.

## O que aparece para os outros jogadores

Só o agregado: a mediana por caçada e faixa de nível, e quantas instalações entraram. Uma célula nova só aparece com 8 instalações distintas e depois de 3 dias; uma célula já publicada continua com 5; abaixo de 5 o app mostra "sem dados suficientes" e nenhum número. Um valor fora do comum é descartado (regra de Tukey), cada instalação vale um voto, e o app só usa o agregado para comparar: nunca troca o que você mediu.

## O painel do operador

O `/painel` pede uma chave (que só quem hospeda tem) e mostra só contagens: instalações por dia, versões, medições aceitas por dia, medições recusadas por motivo e quantas células estão publicadas, em quarentena, abaixo do mínimo ou com salto retido. Nenhuma linha de medição, nenhum caçada e nenhum número de instalação sai por ele.

## Como apagar

- Desligar a calibração em Configurações apaga no PC: o número de medição, o dia do último envio, a lista de trechos já enviados e o agregado baixado. O que você mediu no simulador (calibração local) continua, porque é seu e o simulador usa. O Modo assistente desligado apaga a pasta `assistente` inteira, inclusive essas medições locais.
- Se você desligar com um envio ou download em andamento, ele é cancelado e o resultado é descartado: nada é gravado depois da limpeza. Um envio que o servidor já tinha recebido não tem como ser desfeito; ele sai do servidor em 37 dias, como os outros.
- No servidor, o número de medição que você tinha nunca foi gravado (só o hash dele) e muda todo mês; por isso o servidor não tem como achar e apagar "os seus" envios depois. Eles saem sozinhos em 37 dias.

## Limite conhecido: quem confia no número de instalações

O servidor conta instalações pelo hash do número de medição, que é aleatório e sai do próprio app, sem prova de que é um PC de verdade. Um app modificado de propósito poderia mandar vários números diferentes e fazer uma caçada parecer ter mais instalações do que tem. O que limita isso: 5 pedidos por endereço a cada 10 minutos, tetos por dia, só caçadas do catálogo e 8 instalações para uma caçada nova. Também, na virada do mês o mesmo PC passa a valer 2 números, então "5 instalações" pode ser 3 PCs no mês da virada. A comparação do app (5 ou mais) é só uma segunda barreira; quem decide é o servidor. Não vale como proteção contra alguém decidido a falsear; vale como proteção de privacidade contra quem usa o app normalmente. Quem quiser mais garantia sobe `kCelulaNova`.
