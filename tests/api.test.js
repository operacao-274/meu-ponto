// Testes de integração: sobem a API de verdade contra um Postgres real (DATABASE_URL de teste).
// Rodar: DATABASE_URL=postgres://... AUTH_SECRET=... ADMIN_KEY=... node --test tests/
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import handler from '../api/index.js';
import { getPool } from '../api/_lib/db.js';

let srv, base, token, tokenVend, prods;
const CODIGO = 'T' + crypto.randomBytes(4).toString('hex').toUpperCase();
const call = async (method, path, body, tk = token, extra = {}) => {
  const r = await fetch(base + '/api' + path, { method, headers: { 'content-type': 'application/json', ...(tk ? { authorization: 'Bearer ' + tk } : {}), ...extra }, body: body ? JSON.stringify(body) : undefined });
  const txt = await r.text();
  return { status: r.status, body: txt ? JSON.parse(txt) : null };
};
const uuid = () => crypto.randomUUID();

before(async () => {
  srv = http.createServer((req, res) => handler(req, res));
  await new Promise(r => srv.listen(0, r));
  base = 'http://localhost:' + srv.address().port;
});
after(async () => { await getPool().query('delete from lojas where codigo = $1', [CODIGO]); await getPool().end(); srv.close(); });

test('health', async () => { assert.equal((await call('GET', '/health')).status, 200); });

test('admin: criar loja exige chave', async () => {
  const r = await call('POST', '/admin/lojas', { codigo: CODIGO }, null, { 'x-admin-key': 'errada-errada-errada' });
  assert.equal(r.status, 403);
});

test('admin: cria loja com dono e 3 produtos', async () => {
  const r = await call('POST', '/admin/lojas', {
    codigo: CODIGO, nome: 'Coco do Teste', ponto: 'Praia X',
    dono: { nome: 'Dono', login: 'dono', pin: '1234' },
    produtos: [
      { emoji: '🥥', nome: 'Coco', preco: 7, custo: 2.5, estoque: 10, estoque_min: 3 },
      { emoji: '🥤', nome: 'Água de coco', preco: 8, custo: 2.5, estoque: 5 },
      { emoji: '🍮', nome: 'Polpa de coco', preco: 10, custo: 3, estoque: 2 },
    ],
  }, null, { 'x-admin-key': process.env.ADMIN_KEY });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.produtos, 3);
});

test('login: PIN errado 401, certo devolve token; sem token 401', async () => {
  assert.equal((await call('POST', '/auth/login', { codigo: CODIGO, login: 'dono', pin: '9999' }, null)).status, 401);
  const r = await call('POST', '/auth/login', { codigo: CODIGO.toLowerCase(), login: 'DONO', pin: '1234' }, null);
  assert.equal(r.status, 200); token = r.body.token;
  assert.equal((await call('GET', '/me', null, null)).status, 401);
  assert.equal((await call('GET', '/me', null, token.slice(0, -2) + 'xx')).status, 401);
});

test('bootstrap traz loja e produtos', async () => {
  const r = await call('GET', '/bootstrap');
  assert.equal(r.status, 200);
  assert.equal(r.body.loja.codigo, CODIGO);
  prods = Object.fromEntries(r.body.produtos.map(p => [p.nome, p]));
  assert.equal(prods['Coco'].preco, 7);
});

test('venda: preço vem do servidor, baixa estoque e é idempotente', async () => {
  const cid = uuid();
  const body = { client_id: cid, pagamento: 'dinheiro', recebido: 50, itens: [{ produto_id: prods['Coco'].id, qtd: 2 }, { produto_id: prods['Polpa de coco'].id, qtd: 1 }, { produto_id: prods['Coco'].id, qtd: 1 }] };
  const r1 = await call('POST', '/vendas', body);
  assert.equal(r1.status, 201, JSON.stringify(r1.body));
  assert.equal(r1.body.venda.total, 31); // 3x7 + 10
  const r2 = await call('POST', '/vendas', body); // reenvio da fila offline
  assert.equal(r2.status, 200); assert.equal(r2.body.repetida, true); assert.equal(r2.body.venda.id, r1.body.venda.id);
  const ps = (await call('GET', '/produtos')).body;
  assert.equal(ps.find(p => p.nome === 'Coco').estoque, 7);
  assert.equal(ps.find(p => p.nome === 'Polpa de coco').estoque, 1);
});

test('venda: validações', async () => {
  assert.equal((await call('POST', '/vendas', { client_id: uuid(), pagamento: 'fiado', itens: [{ produto_id: prods['Coco'].id, qtd: 1 }] })).status, 400); // fiado sem nome
  assert.equal((await call('POST', '/vendas', { client_id: uuid(), pagamento: 'dinheiro', recebido: 1, itens: [{ produto_id: prods['Coco'].id, qtd: 1 }] })).status, 400); // recebido < total
  assert.equal((await call('POST', '/vendas', { client_id: uuid(), pagamento: 'pix', itens: [] })).status, 400);
  assert.equal((await call('POST', '/vendas', { client_id: uuid(), pagamento: 'pix', itens: [{ produto_id: uuid(), qtd: 1 }] })).status, 400);
  assert.equal((await call('POST', '/vendas', { client_id: 'x', pagamento: 'pix', itens: [{ produto_id: prods['Coco'].id, qtd: 1 }] })).status, 400);
});

test('venda com estoque insuficiente passa, mas avisa', async () => {
  const r = await call('POST', '/vendas', { client_id: uuid(), pagamento: 'pix', itens: [{ produto_id: prods['Polpa de coco'].id, qtd: 3 }] });
  assert.equal(r.status, 201); assert.equal(r.body.avisos.length, 1);
});

test('fiado: registra, lista, recebe', async () => {
  const r = await call('POST', '/vendas', { client_id: uuid(), pagamento: 'fiado', cliente: 'Seu João', itens: [{ produto_id: prods['Água de coco'].id, qtd: 2 }] });
  assert.equal(r.status, 201); assert.equal(r.body.venda.status, 'fiado');
  const f = (await call('GET', '/fiados')).body;
  assert.equal(f.total, 16); assert.equal(f.clientes[0].cliente, 'Seu João');
  const rec = await call('POST', `/vendas/${r.body.venda.id}/receber`, { via: 'pix' });
  assert.equal(rec.body.status, 'paga');
  assert.equal((await call('POST', `/vendas/${r.body.venda.id}/receber`, { via: 'pix' })).status, 409);
});

test('cancelar venda devolve estoque', async () => {
  const r = await call('POST', '/vendas', { client_id: uuid(), pagamento: 'cartao', itens: [{ produto_id: prods['Coco'].id, qtd: 1 }] });
  const antes = (await call('GET', '/produtos')).body.find(p => p.nome === 'Coco').estoque;
  assert.equal((await call('POST', `/vendas/${r.body.venda.id}/cancelar`, { motivo: 'errei' })).status, 201);
  assert.equal((await call('GET', '/produtos')).body.find(p => p.nome === 'Coco').estoque, antes + 1);
  assert.equal((await call('POST', `/vendas/${r.body.venda.id}/cancelar`, {})).status, 409);
});

test('reposição soma estoque, atualiza custo e vira gasto de reposição', async () => {
  const r = await call('POST', `/produtos/${prods['Coco'].id}/repor`, { qtd: 20, valor: 60 });
  assert.equal(r.status, 201); assert.equal(r.body.custo, 3);
  const aj = await call('POST', `/produtos/${prods['Coco'].id}/ajuste`, { estoque: 25, obs: 'contagem' });
  assert.equal(aj.body.estoque, 25);
  const movs = (await call('GET', `/estoque/movimentos?produto_id=${prods['Coco'].id}`)).body;
  assert.ok(movs.some(m => m.tipo === 'reposicao' && m.valor === 60));
  assert.ok(movs.some(m => m.tipo === 'ajuste'));
});

test('gastos: idempotente e entra no resumo', async () => {
  const cid = uuid();
  const g1 = await call('POST', '/gastos', { client_id: cid, categoria: 'Gelo', valor: '12,50' });
  assert.equal(g1.status, 201, JSON.stringify(g1.body));
  const g2 = await call('POST', '/gastos', { client_id: cid, categoria: 'Gelo', valor: 12.5 });
  assert.equal(g2.body.id, g1.body.id);
  assert.equal((await call('POST', '/gastos', { client_id: uuid(), categoria: 'Gelo', valor: 0 })).status, 400);
  assert.equal((await call('GET', '/gastos?periodo=hoje')).body.gastos.length, 1);
});

test('resumo do dia bate com as operações', async () => {
  const r = (await call('GET', '/resumo?periodo=hoje')).body;
  // vendas válidas: 31 (dinheiro) + 30 (pix, 3 polpas) + 16 (fiado quitado) = 77; a de cartão foi cancelada
  assert.equal(r.faturamento, 77);
  assert.equal(r.vendas, 3);
  assert.equal(r.gastos, 12.5);
  assert.equal(r.reposicao.valor, 60);
  assert.equal(r.recebido, 77);            // 61 na hora + 16 do fiado quitado
  assert.equal(r.sobrou_no_bolso, 4.5);    // 77 - 12,5 - 60
  // custo: 3 cocos a 2,50 + 4 polpas a 3 + 2 águas a 2,50 = 24,50 → lucro 77 - 24,5 - 12,5 = 40
  assert.equal(r.custo_mercadoria, 24.5);
  assert.equal(r.lucro, 40);
  assert.equal(r.por_pagamento.cartao.valor, 0);
  assert.equal(r.a_receber.valor, 0);
});

test('avarias: baixa o estoque uma vez só, desconta do lucro e apagar desfaz', async () => {
  const est = async () => (await call('GET', '/produtos')).body.find(p => p.nome === 'Coco').estoque;
  const antes = await est(), r0 = (await call('GET', '/resumo?periodo=hoje')).body, coco = (await call('GET', '/produtos')).body.find(p => p.nome === 'Coco');
  const corpo = { client_id: uuid(), produto_id: coco.id, qtd: 3, motivo: 'Estragou' };
  const a = await call('POST', '/avarias', corpo);
  assert.equal(a.status, 201, JSON.stringify(a.body));
  assert.equal((await call('POST', '/avarias', corpo)).status, 200); // reenvio da fila offline
  assert.equal(await est(), antes - 3);
  const r1 = (await call('GET', '/resumo?periodo=hoje')).body, custo = Math.round(3 * coco.custo * 100) / 100;
  assert.deepEqual(r1.avarias, { valor: custo, qtd: 3 });
  assert.equal(r1.lucro, Math.round((r0.lucro - custo) * 100) / 100);
  assert.equal(r1.sobrou_no_bolso, r0.sobrou_no_bolso); // o dinheiro já saiu na compra
  assert.equal((await call('GET', '/avarias?periodo=hoje')).body.avarias[0].qtd, 3);
  assert.equal((await call('POST', '/avarias', { ...corpo, client_id: uuid(), qtd: 0 })).status, 400);
  assert.equal((await call('DELETE', '/avarias/' + a.body.id)).status, 200);
  assert.equal(await est(), antes);
  assert.equal((await call('GET', '/resumo?periodo=hoje')).body.lucro, r0.lucro);
});

test('dois locais: compra no depósito, transferência idempotente, venda sai do ponto', async () => {
  const coco = async () => (await call('GET', '/produtos')).body.find(p => p.nome === 'Coco');
  const a = await coco();
  await call('POST', `/produtos/${a.id}/repor`, { qtd: 50, valor: 0, local: 'deposito' });
  const t = { client_id: uuid(), produto_id: a.id, qtd: 30, para: 'ponto' };
  assert.equal((await call('POST', '/transferencias', t)).status, 201);
  assert.equal((await call('POST', '/transferencias', t)).status, 200); // reenvio da fila offline
  let b = await coco();
  assert.deepEqual([b.estoque, b.estoque_deposito], [a.estoque + 30, a.estoque_deposito + 20]);
  await call('POST', '/transferencias', { client_id: uuid(), produto_id: a.id, qtd: 5, para: 'deposito' });
  const av = await call('POST', '/avarias', { client_id: uuid(), produto_id: a.id, qtd: 2, local: 'deposito' });
  b = await coco();
  assert.deepEqual([b.estoque, b.estoque_deposito], [a.estoque + 25, a.estoque_deposito + 23]);
  await call('DELETE', '/avarias/' + av.body.id);
  await call('POST', `/produtos/${a.id}/ajuste`, { estoque: 7, local: 'deposito' });
  b = await coco();
  assert.deepEqual([b.estoque, b.estoque_deposito], [a.estoque + 25, 7]);
  assert.equal((await call('POST', '/transferencias', { ...t, client_id: uuid(), para: 'lua' })).status, 400);
  assert.equal((await call('POST', `/produtos/${a.id}/repor`, { qtd: 1, local: 'estoque_min' })).status, 400);
});

test('vendedor: não altera preço nem vê usuários; dono cria vendedor', async () => {
  const u = await call('POST', '/usuarios', { nome: 'Ajudante', login: 'ajudante', pin: '4321' });
  assert.equal(u.status, 201);
  assert.equal((await call('POST', '/usuarios', { nome: 'X', login: 'ajudante', pin: '4321' })).status, 409);
  tokenVend = (await call('POST', '/auth/login', { codigo: CODIGO, login: 'ajudante', pin: '4321' }, null)).body.token;
  assert.equal((await call('PATCH', `/produtos/${prods['Coco'].id}`, { preco: 1 }, tokenVend)).status, 403);
  assert.equal((await call('GET', '/usuarios', null, tokenVend)).status, 403);
  assert.equal((await call('GET', '/export', null, tokenVend)).status, 403);
  assert.equal((await call('POST', '/vendas', { client_id: uuid(), pagamento: 'pix', itens: [{ produto_id: prods['Coco'].id, qtd: 1 }] }, tokenVend)).status, 201);
  // desativado perde acesso na hora, mesmo com token válido
  await call('PATCH', `/usuarios/${u.body.id}`, { ativo: false });
  assert.equal((await call('GET', '/me', null, tokenVend)).status, 401);
});

test('isolamento entre lojas: id de outra loja não é encontrado', async () => {
  const outra = 'O' + crypto.randomBytes(4).toString('hex').toUpperCase();
  await call('POST', '/admin/lojas', { codigo: outra, nome: 'Outra', dono: { nome: 'D', login: 'dono', pin: '1111' }, produtos: [{ nome: 'X', preco: 1 }] }, null, { 'x-admin-key': process.env.ADMIN_KEY });
  const t2 = (await call('POST', '/auth/login', { codigo: outra, login: 'dono', pin: '1111' }, null)).body.token;
  assert.equal((await call('PATCH', `/produtos/${prods['Coco'].id}`, { preco: 1 }, t2)).status, 404);
  assert.equal((await call('POST', '/vendas', { client_id: uuid(), pagamento: 'pix', itens: [{ produto_id: prods['Coco'].id, qtd: 1 }] }, t2)).status, 400);
  await getPool().query('delete from lojas where codigo = $1', [outra]);
});

test('bloqueio após 5 PINs errados', async () => {
  for (let i = 0; i < 5; i++) await call('POST', '/auth/login', { codigo: CODIGO, login: 'dono', pin: '0000' }, null);
  const r = await call('POST', '/auth/login', { codigo: CODIGO, login: 'dono', pin: '1234' }, null);
  assert.equal(r.status, 401); assert.equal(r.body.codigo, 'bloqueado');
  await getPool().query(`update usuarios set falhas_login = 0, bloqueado_ate = null where login = 'dono' and loja_id = (select id from lojas where codigo = $1)`, [CODIGO]);
});

test('rota inexistente 404 e método errado 405', async () => {
  assert.equal((await call('GET', '/nada')).status, 404);
  assert.equal((await call('PUT', '/vendas')).status, 405);
});
