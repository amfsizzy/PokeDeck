# NOTICE

PokeDeck é baseado no **PokeIdle Multi** de Artur Bruno (https://github.com/artbruno35/PokeIdleMulti),
licenciado sob a licença MIT. Copyright (c) 2026 Artur Bruno.

O texto da licença original está em [LICENSE](LICENSE) e continua valendo para o código derivado.
Projeto de fã, não oficial, sem ligação com o pokeidle.io.

## Peças de terceiros

- **Microsoft Edge WebView2** (pacote NuGet `Microsoft.Web.WebView2` 1.0.2903.40, e o runtime do WebView2 que já vem no Windows): Microsoft, sob os termos de licença do próprio pacote. O PokeDeck usa o WebView2 como navegador embutido; não redistribui o runtime.
- **.NET 8** (Microsoft, MIT): o exe publicado com `--self-contained true` leva o runtime do .NET junto.
- **Cloudflare Workers e D1**: serviço usado pelo servidor do PokeDeck (`servidor/`), sob os termos do serviço. O código do Worker é deste repositório (MIT).
- **Extensões** que a pessoa instala (Chrome Web Store, pasta ou Chrome): são de terceiros, com a licença de cada uma. O PokeDeck não as inclui.

## Marcas e serviços citados

pokeidle.io, Twitch, Kick, Discord, Google, IdleHub.io e GitHub são marcas ou serviços dos respectivos donos. O PokeDeck não tem ligação com eles. Pokémon e os nomes do jogo pertencem aos seus donos; o PokeDeck não inclui imagens nem dados do jogo além do necessário para ler o estado da conta.

## Versão

0.7.0-beta (a 1.0 ainda não foi publicada). O que mudou em cada versão: [UPDATE-LOG.md](UPDATE-LOG.md).
