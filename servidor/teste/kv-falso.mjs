// KV de mentira, em memória (só para os testes). Imita put/get/list com metadata e expirationTtl.
export function kvFalso() {
  const dados = new Map();
  return {
    dados,
    async put(chave, valor, opcoes = {}) { dados.set(chave, { valor: String(valor), metadata: opcoes.metadata, ttl: opcoes.expirationTtl }); },
    async get(chave) { return dados.has(chave) ? dados.get(chave).valor : null; },
    async delete(chave) { dados.delete(chave); },
    async list({ prefix = '', cursor } = {}) {
      const keys = [...dados.entries()].filter(([k]) => k.startsWith(prefix)).map(([name, v]) => ({ name, metadata: v.metadata }));
      return { keys, list_complete: true };
    },
  };
}
