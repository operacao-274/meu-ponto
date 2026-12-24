// Meu Ponto — API (uma única Vercel Function com roteador interno)
import crypto from 'node:crypto';
import { query } from './_lib/db.js';
import { HttpError, send, readJson, notFound } from './_lib/http.js';
import { requireAuth, checkAdminKey } from './_lib/auth.js';
import * as s from './_lib/service.js';

// [método, padrão, handler(ctx), precisa de login?]
const routes = [
  ['GET',    '/health',                    async () => { await query('select 1'); return { ok: true }; }, false],
  ['POST',   '/auth/login',                ({ body }) => s.login(body), false],
  ['POST',   '/admin/lojas',               ({ req, body }) => { checkAdminKey(req); return s.criarLoja(body); }, false],

  ['GET',    '/me',                        ({ user }) => s.me(user)],
  ['GET',    '/bootstrap',                 ({ user }) => s.bootstrap(user)],
  ['POST',   '/me/pin',                    ({ user, body }) => s.trocarPin(user, body)],
  ['PATCH',  '/loja',                      ({ user, body }) => s.atualizarLoja(user, body)],

  ['GET',    '/usuarios',                  ({ user }) => s.listarUsuarios(user)],
  ['POST',   '/usuarios',                  ({ user, body }) => s.criarUsuario(user, body)],
  ['PATCH',  '/usuarios/:id',              ({ user, params, body }) => s.atualizarUsuario(user, params.id, body)],

  ['GET',    '/produtos',                  ({ user }) => s.listarProdutos(user)],
  ['POST',   '/produtos',                  ({ user, body }) => s.criarProduto(user, body)],
  ['PATCH',  '/produtos/:id',              ({ user, params, body }) => s.atualizarProduto(user, params.id, body)],
  ['DELETE', '/produtos/:id',              ({ user, params }) => s.removerProduto(user, params.id)],
  ['POST',   '/produtos/:id/repor',        ({ user, params, body }) => s.reporProduto(user, params.id, body)],
  ['POST',   '/produtos/:id/ajuste',       ({ user, params, body }) => s.ajustarEstoque(user, params.id, body)],
  ['POST',   '/transferencias',            ({ user, body }) => s.transferir(user, body)],
  ['GET',    '/estoque/movimentos',        ({ user, q }) => s.listarMovimentos(user, q)],

  ['GET',    '/vendas',                    ({ user, q }) => s.listarVendas(user, q)],
  ['POST',   '/vendas',                    ({ user, body }) => s.criarVenda(user, body)],
  ['POST',   '/vendas/:id/cancelar',       ({ user, params, body }) => s.cancelarVenda(user, params.id, body)],
  ['POST',   '/vendas/:id/receber',        ({ user, params, body }) => s.receberFiado(user, params.id, body)],
  ['GET',    '/fiados',                    ({ user }) => s.listarFiados(user)],

  ['GET',    '/gastos',                    ({ user, q }) => s.listarGastos(user, q)],
  ['POST',   '/gastos',                    ({ user, body }) => s.criarGasto(user, body)],
  ['DELETE', '/gastos/:id',                ({ user, params }) => s.removerGasto(user, params.id)],

  ['GET',    '/avarias',                   ({ user, q }) => s.listarAvarias(user, q)],
  ['POST',   '/avarias',                   ({ user, body }) => s.criarAvaria(user, body)],
  ['DELETE', '/avarias/:id',               ({ user, params }) => s.removerAvaria(user, params.id)],

  ['GET',    '/resumo',                    ({ user, q }) => s.resumo(user, q)],
  ['GET',    '/export',                    ({ user }) => s.exportar(user)],
].map(([method, pattern, fn, auth = true]) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  return { method, re, keys, fn, auth };
});

function match(method, path) {
  let pathOk = false;
  for (const r of routes) {
    const m = r.re.exec(path);
    if (!m) continue;
    pathOk = true;
    if (r.method === method) return { r, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
  }
  return pathOk ? 'method' : null;
}

export default async function handler(req, res) {
  const t0 = Date.now();
  const rid = crypto.randomUUID().slice(0, 8);
  const url = new URL(req.url, 'http://x');
  const path = url.pathname.replace(/^\/api/, '') || '/';
  let status = 500, userId;
  try {
    if (req.method === 'OPTIONS') { status = 204; return send(res, 204); }
    const found = match(req.method, path);
    if (found === 'method') throw new HttpError(405, 'Método não permitido', 'metodo');
    if (!found) throw notFound('Rota não encontrada');
    const ctx = { req, params: found.params, q: Object.fromEntries(url.searchParams) };
    if (['POST', 'PATCH', 'PUT'].includes(req.method)) ctx.body = await readJson(req);
    if (found.r.auth) { ctx.user = await requireAuth(req, query); userId = ctx.user.id; }
    const out = await found.r.fn(ctx);
    status = req.method === 'POST' && !path.includes('/auth/') && !(out && out.repetida) ? 201 : 200;
    send(res, status, out);
  } catch (e) {
    if (e instanceof HttpError) { status = e.status; send(res, status, { erro: e.message, codigo: e.code }); }
    else if (e && e.code === '23514') { status = 400; send(res, 400, { erro: 'Valor inválido para o banco', codigo: 'restricao' }); }
    else {
      status = 500;
      console.error(JSON.stringify({ level: 'error', rid, path, method: req.method, err: e?.message, stack: e?.stack?.split('\n').slice(0, 4).join(' | ') }));
      send(res, 500, { erro: 'Erro interno. Tente de novo.', codigo: 'interno', rid });
    }
  } finally {
    console.log(JSON.stringify({ level: 'info', rid, method: req.method, path, status, ms: Date.now() - t0, user: userId }));
  }
}
