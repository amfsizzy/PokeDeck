// Gera servidor/slugs-permitidos.js a partir de PokeIdleMulti/dados.js (o catálogo do simulador).
// Uso: node servidor/gerar-slugs.mjs          (grava o arquivo)
//      node servidor/gerar-slugs.mjs --conferir   (sai 1 se o arquivo gravado estiver desatualizado)
// O Worker só aceita medição de caçada cujo slug seja deste catálogo (D9). Só nomes públicos do jogo; nada de pessoa.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const origem = path.join(aqui, '..', 'PokeIdleMulti', 'dados.js');
const destino = path.join(aqui, 'slugs-permitidos.js');

// Mesma normalização do slug no app: minúsculas, sem acento, tudo que não é letra/número vira "_".
export const slugDe = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

export function gerar(textoDados) {
  const ctx = {}; ctx.globalThis = ctx; ctx.window = ctx;
  vm.runInNewContext(textoDados, ctx, { timeout: 5000 });
  const d = ctx.DADOS_SIMULADOR;
  if (!d || !Array.isArray(d.especies) || !Array.isArray(d.cacadas)) throw new Error('dados.js sem especies/cacadas');
  const especies = [...new Set(d.especies.map(e => slugDe(e.nome)).filter(Boolean))].sort();
  const exatos = [...new Set(d.cacadas.flatMap(c => [slugDe(c.id), slugDe(c.nome)]).filter(Boolean))].sort();
  const regioes = ['kanto', 'johto', 'hoenn', 'sinnoh', 'unova', 'kalos', 'alola', 'galar', 'paldea'];
  const lista = (a) => '[\n' + a.map(x => `  '${x}',`).join('\n') + '\n]';
  return `// GERADO por servidor/gerar-slugs.mjs a partir de PokeIdleMulti/dados.js. Não edite à mão (rode o gerador de novo).
// Catálogo de caçadas que o Worker aceita em /medicao. Slug fora daqui é descartado e contado.
export const ESPECIES = new Set(${lista(especies)});
export const EXATOS = new Set(${lista(exatos)});
export const REGIOES = new Set(${JSON.stringify(regioes)});
`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const novo = gerar(fs.readFileSync(origem, 'utf8'));
  if (process.argv.includes('--conferir')) {
    const atual = fs.existsSync(destino) ? fs.readFileSync(destino, 'utf8') : '';
    if (atual !== novo) { console.error('slugs-permitidos.js desatualizado: rode node servidor/gerar-slugs.mjs'); process.exit(1); }
    console.log('slugs-permitidos.js em dia'); process.exit(0);
  }
  fs.writeFileSync(destino, novo);
  console.log('gerado', destino);
}
