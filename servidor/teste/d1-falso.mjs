// D1 de mentira para os testes: SQLite de verdade em memória (node:sqlite), com a mesma forma de uso do D1
// (prepare().bind().run()/first()/all(), batch). Roda o SQL do Worker de verdade, sem Cloudflare e sem internet.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCHEMA = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'schema.sql'), 'utf8');

export function d1Falso() {
  const db = new DatabaseSync(':memory:');
  db.exec(SCHEMA);
  const preparar = (sql) => {
    let args = [];
    const st = {
      bind(...a) { args = a; return st; },
      async run() { const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; },
      async first() { return db.prepare(sql).get(...args) ?? null; },
      async all() { return { results: db.prepare(sql).all(...args), success: true }; },
      _sql: sql, _args: () => args,
    };
    return st;
  };
  return {
    prepare: preparar,
    async batch(sts) { const out = []; for (const s of sts) out.push(await s.run()); return out; },
    // só para os testes olharem o que ficou no disco
    linhas(tabela) { return db.prepare(`SELECT * FROM ${tabela}`).all(); },
    tudo() { return JSON.stringify(['pings', 'relatos_dia', 'fila', 'slugs_descartados'].map(t => db.prepare(`SELECT * FROM ${t}`).all())); },
  };
}
