## Privacidade: contagem de uso e relatos

**O PokeDeck não tem acesso a nada seu.** Não lê, não guarda e não envia suas contas, senhas, cookies, nicks ou qualquer dado do jogo. A única coisa que ele pode avisar é **quantas pessoas usam**.

### Contagem anônima de uso

- Ao abrir, no máximo **uma vez por dia**, o app envia um aviso com **um número aleatório gerado na sua instalação** (sem relação com suas contas, seu nome ou seu computador) e a **versão do app**. Nada além disso. Não há IP guardado, cookie ou cadastro.
- Para que serve: só para eu saber **se alguém usa** o PokeDeck e decidir se vale continuar publicando atualizações no GitHub.
- **Como desligar:** menu **⋯ → "Enviar contagem anônima de uso"** (vem ligado; é só desmarcar). Desligado, o app não avisa nada.
- Se o servidor da contagem não estiver configurado ou estiver fora do ar, o app simplesmente não envia e nada aparece para você.

### Reportar bug / sugestão

- Menu **⋯ → "Reportar bug / sugestão"**. Você escolhe **Bug** ou **Sugestão**, escreve o texto e só envia quando clicar em **Enviar**.
- O relato vira uma **issue pública** aqui no GitHub (com o rótulo `bug` ou `sugestão`). Não escreva senhas nem dados pessoais.
- Num **bug** você pode anexar um **diagnóstico**, marcado por padrão, com **prévia do conteúdo exato** na própria janela (dá para desmarcar). Ele só traz: versão do app, versão do Windows, .NET e WebView2, quantas contas estão ligadas, uso de memória/CPU, quais recursos estão ligados e as últimas linhas do registro de erros do app, **já limpas**: nomes de contas, nicks, caminhos da sua pasta de usuário, e-mails, tokens, cookies e textos longos e opacos são removidos antes de aparecerem na prévia.
- O envio passa por um pequeno servidor que cria a issue por você, para que **nenhuma chave do GitHub fique dentro do app**. Esse servidor não guarda o seu IP, nem o `User-Agent`, nem o código da instalação junto do relato; limita a frequência para evitar spam. Se o GitHub estiver fora do ar, o relato espera numa fila curta e é reenviado sozinho.
