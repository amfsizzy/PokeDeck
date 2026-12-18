# Relato de problema: limites conhecidos da limpeza (D13, 1.10)

O relato continua PÚBLICO no GitHub (decisão da dona do projeto, 16/12): o deck limpa o que é certo, pergunta o que é suspeito, e o que escapar depois do aviso e da pergunta é erro de quem escreveu. Este arquivo lista o que a limpeza (app: `RelatoLimpeza.cs`, Worker: `servidor/worker.js`) NÃO pega de propósito ou por custo, depois da rodada final (revisão h-33v). Frases de teste: `servidor/teste/relato-frases.json` (chaves `rodada3` a `rodada8`).

## Corrigido na rodada final

- A1 e A2: até 3 palavras entre "senha"/"nick"/"conta"/"login"/"usuário" e o "é" ("minha senha nova é X", "meu nick no jogo é X"), artigo antes do valor ("meu nick é o Ash123", só se o valor começa com maiúscula ou tem dígito/símbolo) e "nick no jogo:" / "nome no jogo:". A palavra do meio não pode ser negação (não, nem, nunca, ainda, já).
- M1: "minha conta é X" e "meu login é X". M2: "pwd:", "pass:", "senha - X", "senha -> X", "senha => X". M3: "meu token é X" (com dígito ou símbolo), "token do bot: X" e token em 3 partes com ponto (formato do Discord, primeira parte com 20 ou mais caracteres).
- M4, M5 e M6: cada valor suspeito some do texto inteiro (palavra inteira, sem diferenciar maiúscula de minúscula) logo ao ser achado, também escrito sem o embrulho `` ` `` `«»` `*` `~` `[ ]`; as duas ocorrências entram na mesma pergunta e "Sim" tira todas. Nenhuma regra seguinte limpa só um pedaço nem lê os 11 dígitos de dentro de uma senha como outro número.
- M7 (parcial): CPF com espaço ou ponto no lugar do traço (só com dígito verificador certo), RG com "rg" ou "identidade" por perto, telefone com ponto, espaço ou traço depois do DDD e entre os blocos.
- B1 (parcial): e-mail com acento no começo ("joão@gmail.com").

## Corrigido na revisão h-342 (frases em `servidor/teste/relato-frases.json`, chave `rodada7`)

- R1 (alta): a lacuna de até 3 palavras entre o rótulo e o "é" PARA no primeiro "é", "e", "eh", "era", "is", "was", "mas" ou "ou" e nunca atravessa vírgula, ponto e vírgula, ":" ou "=". "minha senha é Tigre77, é isso" e "o usuário é ana_r, é o mesmo do site" voltam a perguntar o valor (o app e o Worker dão o mesmo texto).
- R2 (média): o valor suspeito não é mais escondido dentro de "@valor" nem de "valor@x"; com a resposta "Não", a @menção e o e-mail sem ponto saem limpos como antes.
- B1: o Worker deixou de desistir de esconder as outras ocorrências quando o texto tem uma letra cujo minúsculo muda de tamanho (como "İ").
- B2: "esqueci a senha e o jogo é ótimo" e parecidos não perguntam mais (a lacuna não atravessa "e"/"mas"/"ou").
- B3: lento, rápido, premium, gratuita, grátis, forte, fraca, ótimo, chato, tarde e admin entraram na lista de palavras comuns ("o login é lento", "minha conta é premium").
- B4: "battle pass" e "season pass" não são mais rótulo de senha ("Battle pass: recompensas sumiram").
- B5: "meu nick é An e esqueci a senha" volta a perguntar "An" (se depois do artigo vem palavra fraca, o artigo é que pode ser o valor).

## Limites novos desta revisão (não corrigidos)

- "Pass: 300 gemas não chegaram" (pass com ":" seguido de número ou palavra) ainda pergunta "senha ou nick?" à toa; "pass:" também é um jeito comum de escrever senha, então a pergunta fica. "Não" segue como está.
- "o nick que aparece no ranking é Zezinho99" sai sem pergunta (a regra de "nick é X" não tem lacuna e a de "meu nick é X" exige "meu/minha"; já era assim no ec42c8b).
- Palavra do meio com vírgula ("minha senha, que é nova, é X") não conta como lacuna: o valor não é pego pela regra de lacuna.
- Palavras comuns novas (lento, admin...) deixam de perguntar; um nick que seja exatamente uma delas ("meu nick é admin") sai sem pergunta.

## Volta ao 74393c9 (decisão da dona do projeto, 16/12)

A limpeza (`RelatoLimpeza.cs`, `servidor/worker.js`) e suas frases voltaram ao estado do commit 74393c9 (revisão h-342), desfazendo o 3ea84a9 (revisão h-343). Motivo: o 3ea84a9 passou a tratar valor colado em `/ _ # $ % & + = ~ ^ -` como um token só, e o mesmo valor repetido colado em símbolo deixou de ser escondido ("nick: Zezinho123 e vejam em twitch.tv/Zezinho123", "meu nick é Lobo77#4321 e meu canal é twitch.tv/Lobo77#4321": o segundo ficava cru). No 74393c9 os dois lados somem. Medido com o Worker de cada versão (frases de `rodada8` em `relato-frases.json`, as mesmas no teste do app e do servidor): 0 das 40 frases normais perguntam; 8 de 8 frases com valor repetido colado em símbolo saem sem o valor.

Limites que ficam por causa da volta (o 3ea84a9 tratava; o 74393c9 não):

- "sempre perguntar": depois de rótulo + ":" "=" "é" "is", palavra comum ou palavra só de letras minúsculas NÃO vira pergunta. "senha: admin", "minha senha é Admin", "my password is admin", "nick: admin", "o usuário é admin", "password: premium" saem sem pergunta e ficam como o texto estava. Quem escreve a senha como uma palavra comum fica cru.
- Valor repetido preso a outro nome ("meu nick é Ash123 ... Ash123_br") segue a regra de palavra inteira: "Ash123_br" é outro valor e não é escondido pelo "Ash123"; no app, "Sim" também troca o "Ash123" dentro dele.
- @menção só com letras, números e "_": "@Zé_do-Ash#7" limpa só até o primeiro símbolo.

## Limites conhecidos (não corrigidos)

- Senha com espaço no meio ("senha: Tigre 77 com espaço"): só a primeira palavra é perguntada; o resto fica.
- Duas coisas na mesma linha de rótulo ("login e senha: ana_r / Tigre77"): só a primeira palavra depois do ":" é tratada.
- Valor que aparece DENTRO de outra palavra maior (sem espaço ou pontuação em volta) não é achado como a mesma ocorrência; só palavra inteira.
- E-mail escrito por extenso ("ana(arroba)gmail.com") e telefone/CPF/RG em formato ainda mais livre (letras no meio, sem contexto) não são limpos.
- Falso positivo: frases normais que têm "senha/nick" seguido de palavra que parece valor ("a senha é obrigatória no login", "the password is incorrect", "Senha: esqueci", apelido de Pokémon) podem gerar a pergunta "senha ou nick?" à toa. A pergunta é barata (Não segue como está); nada vaza por causa disso.
- Números do jogo com 11 dígitos (ouro, dano, "25000000000 de ouro") perguntam "documento ou telefone?" ou, se parecem telefone (DDD + 9 + 8 dígitos), viram [telefone]. Um timestamp de 10 dígitos pode virar [telefone] e uma palavra como "timeout" depois de "login ... :" pode virar [nome].
- Cosmético: com "Sim" para um nick curto que também é parte de uma palavra com hífen ("meu nick é Mail e o e-mail ana@gmail.com") sai "e-[removido]" no lugar de "e-mail"; nada vaza.

O envio ao jogo não muda: só a seção `/relato` do Worker foi alterada (conferido com `git diff`).
