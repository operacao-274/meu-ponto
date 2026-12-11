import crypto from 'node:crypto';
import { unauthorized, forbidden } from './http.js';

const TTL_SEC = 60 * 60 * 24 * 30; // 30 dias: o vendedor não pode ficar deslogado na praia

function secret() {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) throw new Error('AUTH_SECRET ausente ou curto (mín. 32 caracteres)');
  return s;
}
const b64u = buf => Buffer.from(buf).toString('base64url');

/* ---------- PIN (scrypt) ---------- */
export function hashPin(pin) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(pin), salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}
export function checkPin(pin, stored) {
  const [alg, saltB64, hashB64] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hashB64, 'base64');
  const got = crypto.scryptSync(String(pin), Buffer.from(saltB64, 'base64'), expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(expected, got);
}

/* ---------- token assinado (HMAC-SHA256) ---------- */
export function signToken({ usuarioId, lojaId, papel }) {
  const payload = { u: usuarioId, l: lojaId, p: papel, exp: Math.floor(Date.now() / 1000) + TTL_SEC };
  const body = b64u(JSON.stringify(payload));
  const sig = b64u(crypto.createHmac('sha256', secret()).update(body).digest());
  return `${body}.${sig}`;
}
export function verifyToken(token) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expected = b64u(crypto.createHmac('sha256', secret()).update(body).digest());
  const a = Buffer.from(sig || ''), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let p; try { p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
  if (!p.exp || p.exp < Date.now() / 1000) return null;
  return { usuarioId: p.u, lojaId: p.l, papel: p.p };
}

/** Lê o Bearer token e confirma no banco que o usuário/loja seguem ativos. */
export async function requireAuth(req, query) {
  const h = req.headers.authorization || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : null;
  const claims = t && verifyToken(t);
  if (!claims) throw unauthorized();
  const { rows } = await query(
    `select u.id, u.nome, u.login, u.papel, l.id as loja_id, l.nome as loja_nome, l.ponto, l.codigo
       from usuarios u join lojas l on l.id = u.loja_id
      where u.id = $1 and u.loja_id = $2 and u.ativo and l.ativa`, [claims.usuarioId, claims.lojaId]);
  if (!rows[0]) throw unauthorized();
  return rows[0];
}
export function requireDono(user) { if (user.papel !== 'dono') throw forbidden('Só o dono pode fazer isso'); }

export function checkAdminKey(req) {
  const k = process.env.ADMIN_KEY;
  const got = req.headers['x-admin-key'] || '';
  if (!k || k.length < 16) throw forbidden('Administração desativada');
  const a = Buffer.from(String(got)), b = Buffer.from(k);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw forbidden();
}
