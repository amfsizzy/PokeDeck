-- PokeDeck: tabelas do banco D1 (Cloudflare). Rodar uma vez: wrangler d1 execute pokedeck-contador --remote --file=schema.sql
-- Só HASH por dia e versão (o id da instalação nunca é gravado), a trava de relatos do dia e a fila curta de relatos.
CREATE TABLE IF NOT EXISTS pings (
  dia    TEXT NOT NULL,   -- aaaa-mm-dd (UTC)
  hash   TEXT NOT NULL,   -- sha256(PEPPER|dia|id) truncado: o mesmo id dá hashes diferentes em dias diferentes
  versao TEXT NOT NULL,   -- versão do app (ou 'desconhecida')
  PRIMARY KEY (dia, hash)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS relatos_dia (
  dia TEXT PRIMARY KEY,
  n   INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS fila (
  id    TEXT PRIMARY KEY,
  dia   TEXT NOT NULL,
  corpo TEXT NOT NULL      -- a issue já pronta (JSON), reenviada pelo agendador
);

-- Medições de caçada (opt-in, desligado por padrão no app). Só números arredondados e o slug da caçada; nada de conta, nick, ficha ou horário.
CREATE TABLE IF NOT EXISTS medicoes (
  idh       TEXT NOT NULL,   -- sha256(PEPPER|medicao|id de medição) truncado; o id de medição muda todo mês e não tem relação com o do contador
  slug      TEXT NOT NULL,   -- caçada (rota pública do jogo)
  dia       TEXT NOT NULL,   -- aaaa-mm-dd (UTC)
  nivel_min INTEGER NOT NULL,
  nivel_max INTEGER NOT NULL,
  tempo_seg INTEGER NOT NULL,
  abates    INTEGER NOT NULL,
  xp_min    REAL NOT NULL,
  ouro_min  REAL NOT NULL,
  abates_min REAL NOT NULL,
  drops_min REAL NOT NULL,
  PRIMARY KEY (idh, slug, dia)   -- 1 contribuição por instalação, caçada e dia
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS medicoes_dia ON medicoes (dia);
-- O agregado publicado fica pronto aqui (recalculado no máximo 1 vez por hora).
CREATE TABLE IF NOT EXISTS agregado_cache (
  id   INTEGER PRIMARY KEY CHECK (id = 1),
  em   INTEGER NOT NULL,     -- milissegundos Unix
  json TEXT NOT NULL
);

-- 0.5: contagem diária de medições descartadas (slug fora do catálogo) e aluguel do recálculo do agregado. Só números; rode o arquivo de novo (é idempotente).
CREATE TABLE IF NOT EXISTS slugs_descartados (
  dia TEXT PRIMARY KEY,
  n   INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS travas (
  nome TEXT PRIMARY KEY,
  ate  INTEGER NOT NULL      -- milissegundos Unix em que o aluguel vence
);

-- 0.6: contagem diária de medições recusadas por motivo (código fixo do Worker, nunca texto do pedido) para o painel do operador. Só números.
CREATE TABLE IF NOT EXISTS medicoes_recusadas (
  dia    TEXT NOT NULL,
  motivo TEXT NOT NULL,
  n      INTEGER NOT NULL,
  PRIMARY KEY (dia, motivo)
) WITHOUT ROWID;
