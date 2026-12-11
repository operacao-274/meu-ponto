export class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code || 'erro'; }
}
export const bad = (msg, code = 'invalido') => new HttpError(400, msg, code);
export const notFound = (msg = 'Não encontrado') => new HttpError(404, msg, 'nao_encontrado');
export const forbidden = (msg = 'Sem permissão') => new HttpError(403, msg, 'sem_permissao');
export const unauthorized = (msg = 'Faça login novamente') => new HttpError(401, msg, 'nao_autenticado');
export const conflict = (msg, code = 'conflito') => new HttpError(409, msg, code);

export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(body === undefined ? '' : JSON.stringify(body));
}

export async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body || '{}'); } catch { throw bad('JSON inválido'); } }
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 100_000) throw bad('Corpo grande demais'); chunks.push(c); }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw bad('JSON inválido'); }
}

/* ---------- validação ---------- */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const v = {
  uuid(x, campo) { if (typeof x !== 'string' || !UUID.test(x)) throw bad(`${campo} inválido`); return x.toLowerCase(); },
  str(x, campo, { min = 0, max = 120, def } = {}) {
    if (x === undefined || x === null) { if (def !== undefined) return def; throw bad(`${campo} é obrigatório`); }
    if (typeof x !== 'string') throw bad(`${campo} deve ser texto`);
    const s = x.trim();
    if (s.length < min) throw bad(min > 0 && !s.length ? `${campo} é obrigatório` : `${campo} muito curto`);
    if (s.length > max) throw bad(`${campo} muito longo (máx. ${max})`);
    return s;
  },
  money(x, campo, { min = 0, max = 1_000_000, def } = {}) {
    if ((x === undefined || x === null || x === '') && def !== undefined) return def;
    const n = typeof x === 'string' ? Number(x.replace(/\./g, '').replace(',', '.')) : x;
    if (typeof n !== 'number' || !Number.isFinite(n)) throw bad(`${campo} inválido`);
    if (n < min || n > max) throw bad(`${campo} fora do limite`);
    return Math.round(n * 100) / 100;
  },
  int(x, campo, { min = -1_000_000, max = 1_000_000, def } = {}) {
    if ((x === undefined || x === null || x === '') && def !== undefined) return def;
    const n = typeof x === 'string' ? Number(x) : x;
    if (!Number.isInteger(n)) throw bad(`${campo} deve ser número inteiro`);
    if (n < min || n > max) throw bad(`${campo} fora do limite`);
    return n;
  },
  oneOf(x, campo, list) { if (!list.includes(x)) throw bad(`${campo} inválido`); return x; },
  bool(x, campo, def) { if (x === undefined) return def; if (typeof x !== 'boolean') throw bad(`${campo} inválido`); return x; },
};
