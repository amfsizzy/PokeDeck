// Servidor FALSO local para provar o app sem internet: roda o Worker de verdade, com D1 (SQLite) em memória e um "GitHub" de mentira.
// Uso: node servidor-falso.mjs <porta> <pasta-de-saida>   (escuta só em 127.0.0.1)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { tratar } from '../worker.js';
import { d1Falso } from './d1-falso.mjs';

const porta = Number(process.argv[2] || 8799);
const saida = path.resolve(process.argv[3] || '.');
fs.mkdirSync(saida, { recursive: true });
const env = { DB: d1Falso(), GITHUB_TOKEN: 'ghp_FALSO_SO_PARA_TESTE', GITHUB_REPO: 'teste/falso', STATS_KEY: 'chave-de-teste' };
let n = 0;
const githubFalso = async (url, init) => {
  const issue = JSON.parse(init.body);
  fs.appendFileSync(path.join(saida, 'issues.jsonl'), JSON.stringify({ url, issue }) + '\n');
  return new Response(JSON.stringify({ html_url: `http://127.0.0.1:${porta}/issue-falsa/${++n}` }), { status: 201 });
};

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const corpo = Buffer.concat(chunks);
  fs.appendFileSync(path.join(saida, 'requisicoes.log'),
    JSON.stringify({ quando: new Date().toISOString(), metodo: req.method, rota: req.url, cabecalhos: Object.keys(req.headers).sort(), corpo: corpo.toString('utf8') }) + '\n');
  const request = new Request('http://x.test' + req.url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : corpo });
  const r = await tratar(request, env, githubFalso);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
  fs.writeFileSync(path.join(saida, 'banco.json'), JSON.stringify({ pings: env.DB.linhas('pings'), fila: env.DB.linhas('fila') }, null, 1));
}).listen(porta, '127.0.0.1', () => fs.writeFileSync(path.join(saida, 'pronto.txt'), String(process.pid)));
