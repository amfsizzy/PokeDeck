# UPDATE-LOG

O que mudou em cada versão do PokeDeck, em linguagem simples. A versão mais nova fica em cima. Sem nick, conta ou segredo neste arquivo.

## 0.7.0 beta (desde a 0.4.0)

- **Visual novo.** Barras de cima e de baixo mais finas (sobra mais espaço para o jogo), botões e interruptores menores e ainda fáceis de clicar, barra do topo só com ícones (o nome aparece ao passar o mouse), cor de cada conta legível nos temas claro e escuro, e o simulador diz com clareza quando está sem dados, carregando ou com erro.
- **Tema Natal vinho (opcional).** Em Configurações dá para trocar o roxo de vidro pelo vinho de vidro, com luzinhas discretas em vermelho e verde. Os enfeites podem ser desligados.
- **Painel da direita arrastável.** Arraste pela borda esquerda do painel do simulador; o deck lembra a largura que você deixou.
- **Relato de problema mais seguro.** O relato mostra uma prévia antes de enviar, limpa sozinho e-mail, CPF, telefone, chaves e caminhos do seu PC e, quando um trecho parece senha ou nick, destaca e pergunta "Isto é uma senha ou um nick?". Você decide. O relato continua virando uma issue pública no GitHub.
- **Mais clareza sobre o que é enviado.** Nos envios do menu (contador de uso, calibração e relato) há um botão "i" que mostra, em português simples, o que seria enviado. O fim do menu tem "Sobre o PokeDeck" e, logo abaixo do Modo assistente, "Saiba mais".
- **Aviso de privacidade primeiro.** Em instalação nova, o contador anônimo de uso só manda o primeiro aviso depois que você fecha o aviso de privacidade.
- **Calibrar o simulador com outros jogadores (opcional, desligado por padrão).** A comparação só aparece quando 5 ou mais instalações mediram a mesma caçada; com menos, o simulador diz "sem dados suficientes". Há o painel "Caçadas medidas", e desligar no meio de um envio cancela e descarta o que estava em andamento.
- **Ajudante local, só leitura.** Resumo da noite em frases, explicação do "Vale comprar?" com os números do próprio simulador, relatório de anomalias e sugestão de caçada. Tudo roda no seu PC, sem internet e sem modelo de linguagem.
- **Resumo da noite redesenhado.** O período vem da sua inatividade real, os números ficam grandes, os bônus aparecem por plataforma e as pausas por conta, sem nome de canal.
- **Contas mais cuidadosas.** Com pouca memória livre (padrão: menos de 1 GB) o deck avisa antes de abrir mais uma conta; ele só avisa, nunca fecha conta nem live sozinho. Se a mesma conta estiver aberta em outro lugar, o deck mostra uma janela única com "Retomar aqui" ou "Deixar fechada".
- **Mais segurança e estabilidade.** O atualizador confere o SHA-256 também no arquivo que vai ser trocado; o download de extensões tem limite de tempo e de tamanho; o deck solta lives e vigias ao sair; e uma falha ao guardar a cópia de segurança da configuração vira só uma linha no registro, sem derrubar o deck.
- Vários pequenos acertos internos e muitos testes novos.

## 0.4.0 e anteriores

Veja as notas de cada versão em [Releases](https://github.com/amfsizzy/PokeDeck/releases).
