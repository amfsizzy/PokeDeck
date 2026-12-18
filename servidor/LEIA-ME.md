# Servidor do PokeDeck (contador anônimo + relatos)

Um Cloudflare Worker pequeno com banco **D1**. A versão com KV já está no ar; esta (D1) **ainda não foi implantada**. Faz só estas coisas:

1. `POST /ping`: conta quantas instalações abriram o PokeDeck em cada dia. Guarda só um hash de `segredo + dia + id aleatório` e a versão (nunca o id, nunca IP, nunca `User-Agent` (o app manda "PokeDeck/versão" no cabeçalho, como todo programa faz; o Worker não guarda), nunca hora exata, nome, conta ou cookie). Como o dia entra no hash, **não dá para ligar um dia ao outro**: não existe "únicos da semana", só a soma de instalação-dias.
2. `POST /relato`: cria uma issue no GitHub do repositório com o relato (bug ou sugestão), usando um token que só existe no Worker. Se o GitHub falhar, responde **502** ao app (que avisa a pessoa) e guarda o relato numa **fila de 7 dias** que o agendador (cron de 30 em 30 min) reenvia sozinho.
3. `GET /stats`: devolve as contagens, protegido por uma chave (cabeçalho `Authorization: Bearer <chave>`). Desde a 0.6 traz também as medições aceitas por dia, as recusadas por motivo (lista fixa) e quantas células do agregado estão publicadas, em quarentena, abaixo do mínimo ou com salto retido: só números. Ao atualizar um servidor já implantado, rode o `schema.sql` de novo (tabela `medicoes_recusadas`). O que o servidor guarda e por quanto tempo: `docs/PRIVACIDADE-MEDICAO.md`.
4. `GET /painel`: página estática (sem nenhum dado dentro) que pede a chave, busca o `/stats` e mostra os números. A chave não vai para o endereço nem fica guardada.

Sem CORS liberado e só aceita `Content-Type: application/json`: uma página qualquer na internet não consegue mandar nada.

O app só envia algo se o endereço do servidor estiver preenchido em `Contador.cs` (`Servidor.UrlPadrao`). Vazio, o app não envia nada e não dá erro.

## Arquivos

- `worker.js`: o Worker. Sem segredos no código.
- `schema.sql`: as tabelas do D1.
- `wrangler.toml`: exemplo (sem ids nem segredos reais).
- `teste/`: testes (`node --test servidor/teste/worker.test.mjs`, precisa do Node 22 ou mais novo, por causa do SQLite embutido) e o servidor falso local usado para provar o app sem internet.
- `EXEMPLO-DIAGNOSTICO.txt`: exemplo do diagnóstico limpo que vai no relato de bug.

## Implantar (só quando você autorizar)

Pré-requisitos: conta gratuita no Cloudflare, Node 18+ e um repositório no GitHub onde as issues vão cair.

1. **Token do GitHub (o único com poder de criar issues).** GitHub → Settings → Developer settings → Fine-grained personal access tokens → Generate. Em *Repository access* escolha **"Only select repositories"** e **só o repositório do PokeDeck**, validade de até 1 ano e **uma única permissão**: *Issues: Read and write* (nenhuma outra; *Metadata: read* vem junto sozinha). Guarde o valor, ele aparece uma vez.
2. **Issues e rótulos.** No repositório: Settings → General → Features → marque **Issues**. Depois Issues → Labels: crie os rótulos `bug` e `sugestão`. Sem eles o GitHub cria a issue sem rótulo.
2b. **Ser avisada de cada relato.** Com a conta dona do repositório: no repositório, botão **Watch → Custom → marque "Issues"** (ou "All activity"); em github.com/settings/notifications confira que as notificações de *Watching* chegam por e-mail e/ou no app do GitHub. Cada relato vira uma issue nova e o GitHub notifica a dona sozinho. **Cuidado:** o token faz a issue "como se fosse a dona" da conta que o gerou, e o GitHub, por padrão, **não notifica alguém sobre uma ação feita pela própria pessoa**. Duas saídas: (a) gerar o token numa **segunda conta do GitHub** (convidada como colaboradora do repositório com acesso mínimo para abrir issues) e deixar a conta principal só como "Watching"; ou (b) em github.com/settings/notifications ligar **"Include your own updates"** nas notificações por e-mail. Escolha uma e **confirme no teste do passo 9** (relato de teste → chegou aviso?). Sem aviso, olhe a aba Issues e o sino do GitHub.
3. **Entrar no Cloudflare:** `npx wrangler login`.
4. **Preparar a pasta:** copie `wrangler.toml` para a pasta do Worker (ela já está em `servidor\`), troque `GITHUB_REPO` por `seu-usuario/seu-repositorio`.
5. **Criar o banco D1 (grátis, sem cartão):** `npx wrangler d1 create pokedeck-contador`. Cole o `database_id` que o comando mostrar em `wrangler.toml` (no lugar de `COLE-AQUI-O-ID-DO-D1`). Esse arquivo com o id verdadeiro fica só no seu computador. Depois crie as tabelas: `npx wrangler d1 execute pokedeck-contador --remote --file=schema.sql`.
6. **Segredos (digitados na hora, nunca em arquivo):**
   - `npx wrangler secret put GITHUB_TOKEN` (cole o token do passo 1)
   - `npx wrangler secret put STATS_KEY` (invente uma chave longa; é a senha do /stats)
   - se o Worker `pokedeck` já está no ar, os segredos dele continuam valendo e **não precisam ser digitados de novo** (confira com `npx wrangler secret list`); só digite o que faltar
   - opcional: `npx wrangler secret put PEPPER` (qualquer texto longo aleatório; deixa os hashes impossíveis de refazer de fora)
7. **Publicar:** `npx wrangler deploy` (confira antes que o `name` do `wrangler.toml` é o do Worker que já existe, para atualizar em vez de criar outro). O comando mostra o endereço, algo como `https://pokedeck-contador.<seu-subdominio>.workers.dev`.
8. **Ligar o app:** em `PokeIdleMulti\Contador.cs`, coloque esse endereço em `Servidor.UrlPadrao`, gere a nova versão e teste (abrir o app, conferir o /stats e mandar um relato de teste).
9. **Ver os números:**
   `curl -H "Authorization: Bearer SUA_CHAVE" https://pokedeck-contador.<seu-subdominio>.workers.dev/stats`
   Ou abra `https://<endereço>/painel` no navegador e digite a chave.
   Devolve `hoje`, `ontem`, `soma_7_dias`, `soma_30_dias` (instalação-dias, não pessoas únicas), `por_dia` (30 dias) e `versoes_hoje`.

## Antes de ligar, vale conferir

- O repositório das issues é **público**? Então todo relato (e o diagnóstico anexado, que já vem limpo) fica visível a todos. O app avisa isso na janela de relato.
- Os testes do Worker passam: `node --test servidor/teste/*.test.mjs` (65 de 65; passe os arquivos, não a pasta, no Node 22).
- Limites do Worker: relato até 4000 caracteres, diagnóstico até 12000, 3 relatos por IP a cada 10 min, no máximo 50 relatos por dia no total (`MAX_RELATOS_DIA`). O IP só serve para o limite, fica na memória do Worker (como hash com sal que muda) e nunca vai para o disco.

## Desligar ou desfazer

- Parar tudo: `npx wrangler delete` (apaga o Worker). Apagar o banco: `npx wrangler d1 delete pokedeck-contador`.
- Revogar o token no GitHub (Settings → Developer settings) corta a criação de issues na hora.

## Limite de frequência: o que o Worker faz e o que só a Cloudflare resolve

Sem plano pago (decisão D5), o Worker usa três barreiras, todas só na memória do isolate (nada vai para o disco):
1. **Por IP normalizado**: IPv4 como vem, IPv6 reduzido ao /64 (girar o fim do endereço não dá contador novo), IPv4 dentro de IPv6 vira IPv4. A chave é um hash com sal que muda a cada isolate; o IP nunca é guardado.
2. **Teto global por rota e por janela** (`LIMITES.tetoGlobalJanela`): todos os IPs somados. Quem gira IPs bate nele. Custo conhecido: um atacante que chega a esse teto trava a rota por uma janela (10 min) para os outros; o teto fica bem acima do uso legítimo de um isolate.
3. **Teto diário no banco** (`/ping`, `/medicao`, `/relato`). É "contar e depois inserir": sob concorrência pode passar um pouco do teto, e quem tem muitos ids pode encher o teto do dia e atrasar pings legítimos até a meia-noite (UTC). Risco aceito e registrado.

O mapa de contadores tem tamanho máximo (20 000 chaves). Quando enche, o Worker expulsa as chaves mais antigas, nunca zera tudo, e a limpeza das chaves vencidas roda no máximo a cada 30 s.

**O que só o Rate Limiting da Cloudflare resolve** (pendente, D5): limite que vale entre isolates e regiões (cada isolate tem a sua memória, então o limite real é por isolate e não global); limite antes de o Worker rodar (hoje cada pedido barrado ainda consome uma invocação do plano gratuito); bloqueio por país, ASN ou reputação de IP; e proteção contra volume de pedidos que esgote as 100 000 invocações diárias do plano gratuito mesmo sendo todas recusadas.
