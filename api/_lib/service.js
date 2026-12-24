import { query, tx } from './db.js';
import { bad, notFound, forbidden, unauthorized, conflict, v } from './http.js';
import { hashPin, checkPin, signToken, requireDono } from './auth.js';
import { periodo, noPeriodo, momentoCliente, TZ } from './periodo.js';

const PAGAMENTOS = ['dinheiro', 'pix', 'cartao', 'fiado'];
const PIN = /^\d{4,8}$/;
const LOGIN = /^[a-z0-9._-]{2,30}$/;
const CODIGO = /^[A-Z0-9]{4,20}$/;

/* ======================= AUTH ======================= */
export async function login(body) {
  const codigo = v.str(body.codigo, 'Código da loja', { min: 1, max: 20 }).toUpperCase();
  const lg = v.str(body.login, 'Usuário', { min: 1, max: 30 }).toLowerCase();
  const pin = v.str(body.pin, 'PIN', { min: 1, max: 8 });
  const { rows } = await query(
    `select u.id, u.pin_hash, u.papel, u.bloqueado_ate, u.loja_id
       from usuarios u join lojas l on l.id = u.loja_id
      where l.codigo = $1 and u.login = $2 and u.ativo and l.ativa`, [codigo, lg]);
  const u = rows[0];
  const erro = unauthorized('Loja, usuário ou PIN incorretos');
  if (!u) { checkPin(pin, 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$' + 'A'.repeat(44)); throw erro; } // tempo constante
  if (u.bloqueado_ate && new Date(u.bloqueado_ate) > new Date()) {
    const min = Math.ceil((new Date(u.bloqueado_ate) - Date.now()) / 60e3);
    throw Object.assign(unauthorized(`Muitas tentativas. Tente de novo em ${min} min.`), { code: 'bloqueado' });
  }
  if (!checkPin(pin, u.pin_hash)) {
    await query(`update usuarios set falhas_login = falhas_login + 1,
                   bloqueado_ate = case when falhas_login + 1 >= 5 then now() + interval '15 minutes' else bloqueado_ate end
                 where id = $1`, [u.id]);
    throw erro;
  }
  await query('update usuarios set falhas_login = 0, bloqueado_ate = null where id = $1', [u.id]);
  return { token: signToken({ usuarioId: u.id, lojaId: u.loja_id, papel: u.papel }) };
}

export async function trocarPin(user, body) {
  const atual = v.str(body.pin_atual, 'PIN atual', { min: 1, max: 8 });
  const novo = v.str(body.pin_novo, 'Novo PIN', { min: 4, max: 8 });
  if (!PIN.test(novo)) throw bad('O PIN deve ter de 4 a 8 números');
  const { rows } = await query('select pin_hash from usuarios where id = $1', [user.id]);
  if (!checkPin(atual, rows[0].pin_hash)) throw bad('PIN atual incorreto', 'pin_incorreto');
  await query('update usuarios set pin_hash = $1 where id = $2', [hashPin(novo), user.id]);
  return { ok: true };
}

/* ======================= LOJA ======================= */
export const me = user => ({
  usuario: { id: user.id, nome: user.nome, login: user.login, papel: user.papel },
  loja: { id: user.loja_id, nome: user.loja_nome, ponto: user.ponto, codigo: user.codigo },
});

export async function atualizarLoja(user, body) {
  requireDono(user);
  const nome = body.nome !== undefined ? v.str(body.nome, 'Nome', { min: 1, max: 80 }) : null;
  const ponto = body.ponto !== undefined ? v.str(body.ponto, 'Ponto', { max: 120 }) : null;
  const { rows } = await query(
    `update lojas set nome = coalesce($2, nome), ponto = coalesce($3, ponto) where id = $1
     returning id, nome, ponto, codigo`, [user.loja_id, nome, ponto]);
  return rows[0];
}

/* ======================= USUÁRIOS ======================= */
export async function listarUsuarios(user) {
  requireDono(user);
  const { rows } = await query(
    `select id, nome, login, papel, ativo, criado_em from usuarios where loja_id = $1 order by papel, nome`, [user.loja_id]);
  return rows;
}
export async function criarUsuario(user, body) {
  requireDono(user);
  const nome = v.str(body.nome, 'Nome', { min: 1, max: 60 });
  const lg = v.str(body.login, 'Usuário', { min: 2, max: 30 }).toLowerCase();
  if (!LOGIN.test(lg)) throw bad('Usuário: use letras minúsculas, números, ponto ou traço');
  const pin = v.str(body.pin, 'PIN', { min: 4, max: 8 });
  if (!PIN.test(pin)) throw bad('O PIN deve ter de 4 a 8 números');
  const papel = v.oneOf(body.papel || 'vendedor', 'Papel', ['dono', 'vendedor']);
  try {
    const { rows } = await query(
      `insert into usuarios (loja_id, nome, login, pin_hash, papel) values ($1,$2,$3,$4,$5)
       returning id, nome, login, papel, ativo`, [user.loja_id, nome, lg, hashPin(pin), papel]);
    return rows[0];
  } catch (e) { if (e.code === '23505') throw conflict('Já existe um usuário com esse login'); throw e; }
}
export async function atualizarUsuario(user, id, body) {
  requireDono(user);
  id = v.uuid(id, 'Usuário');
  if (id === user.id && body.ativo === false) throw bad('Você não pode desativar a si mesmo');
  const ativo = v.bool(body.ativo, 'Ativo', null);
  let pinHash = null;
  if (body.pin !== undefined) { if (!PIN.test(String(body.pin))) throw bad('O PIN deve ter de 4 a 8 números'); pinHash = hashPin(body.pin); }
  const nome = body.nome !== undefined ? v.str(body.nome, 'Nome', { min: 1, max: 60 }) : null;
  const { rows } = await query(
    `update usuarios set ativo = coalesce($3, ativo), pin_hash = coalesce($4, pin_hash), nome = coalesce($5, nome),
            falhas_login = case when $4::text is null then falhas_login else 0 end,
            bloqueado_ate = case when $4::text is null then bloqueado_ate else null end
      where id = $1 and loja_id = $2 returning id, nome, login, papel, ativo`,
    [id, user.loja_id, ativo, pinHash, nome]);
  if (!rows[0]) throw notFound('Usuário não encontrado');
  return rows[0];
}

/* ======================= PRODUTOS / ESTOQUE ======================= */
const COLS_PROD = 'id, emoji, nome, descricao, preco, custo, estoque, estoque_deposito, estoque_min, ordem';
const LOCAIS = ['ponto', 'deposito'];
const COLUNA = { ponto: 'estoque', deposito: 'estoque_deposito' }; // único lugar que vira nome de coluna no SQL
const umLocal = x => v.oneOf(x || 'ponto', 'Local', LOCAIS);
export async function listarProdutos(user) {
  const { rows } = await query(`select ${COLS_PROD} from produtos where loja_id = $1 and ativo order by ordem, nome`, [user.loja_id]);
  return rows;
}
function dadosProduto(body, parcial) {
  const o = {};
  const tem = k => body[k] !== undefined;
  if (!parcial || tem('nome')) o.nome = v.str(body.nome, 'Nome', { min: 1, max: 60 });
  if (!parcial || tem('emoji')) o.emoji = v.str(body.emoji, 'Ícone', { max: 8, def: '🥥' }) || '🥥';
  if (!parcial || tem('descricao')) o.descricao = v.str(body.descricao, 'Descrição', { max: 120, def: '' });
  if (!parcial || tem('preco')) o.preco = v.money(body.preco, 'Preço', { min: 0 });
  if (!parcial || tem('custo')) o.custo = v.money(body.custo, 'Custo', { min: 0, def: 0 });
  if (!parcial || tem('estoque_min')) o.estoque_min = v.int(body.estoque_min, 'Estoque mínimo', { min: 0, max: 100000, def: 0 });
  if (!parcial || tem('ordem')) o.ordem = v.int(body.ordem, 'Ordem', { min: 0, max: 1000, def: 0 });
  return o;
}
export async function criarProduto(user, body) {
  requireDono(user);
  const p = dadosProduto(body, false);
  const estoque = v.int(body.estoque, 'Estoque', { min: 0, max: 100000, def: 0 });
  return tx(async c => {
    const { rows } = await c.query(
      `insert into produtos (loja_id, emoji, nome, descricao, preco, custo, estoque, estoque_min, ordem)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning ${COLS_PROD}`,
      [user.loja_id, p.emoji, p.nome, p.descricao, p.preco, p.custo, estoque, p.estoque_min, p.ordem]);
    if (estoque) await c.query(
      `insert into movimentos_estoque (loja_id, produto_id, usuario_id, tipo, qtd, obs) values ($1,$2,$3,'ajuste',$4,'estoque inicial')`,
      [user.loja_id, rows[0].id, user.id, estoque]);
    return rows[0];
  });
}
export async function atualizarProduto(user, id, body) {
  requireDono(user);
  id = v.uuid(id, 'Produto');
  const p = dadosProduto(body, true);
  const keys = Object.keys(p);
  if (!keys.length) throw bad('Nada para atualizar');
  const sets = keys.map((k, i) => `${k} = $${i + 3}`).join(', '); // chaves vêm da lista fixa acima
  const { rows } = await query(
    `update produtos set ${sets}, atualizado_em = now() where id = $1 and loja_id = $2 and ativo returning ${COLS_PROD}`,
    [id, user.loja_id, ...keys.map(k => p[k])]);
  if (!rows[0]) throw notFound('Produto não encontrado');
  return rows[0];
}
export async function removerProduto(user, id) {
  requireDono(user);
  id = v.uuid(id, 'Produto');
  // nunca apaga de verdade: vendas antigas apontam para ele
  const { rowCount } = await query('update produtos set ativo = false, atualizado_em = now() where id = $1 and loja_id = $2 and ativo', [id, user.loja_id]);
  if (!rowCount) throw notFound('Produto não encontrado');
  return { ok: true };
}
export async function reporProduto(user, id, body) {
  id = v.uuid(id, 'Produto');
  const qtd = v.int(body.qtd, 'Quantidade', { min: 1, max: 100000 });
  const valor = v.money(body.valor, 'Valor pago', { min: 0, def: 0 });
  const local = umLocal(body.local), col = COLUNA[local];
  return tx(async c => {
    const { rows } = await c.query(
      `update produtos set ${col} = ${col} + $3,
              custo = case when $4::numeric > 0 then round($4::numeric / $3, 2) else custo end,
              atualizado_em = now()
        where id = $1 and loja_id = $2 and ativo returning ${COLS_PROD}`, [id, user.loja_id, qtd, valor]);
    if (!rows[0]) throw notFound('Produto não encontrado');
    await c.query(
      `insert into movimentos_estoque (loja_id, produto_id, usuario_id, tipo, qtd, valor, obs, local) values ($1,$2,$3,'reposicao',$4,$5,$6,$7)`,
      [user.loja_id, id, user.id, qtd, valor, v.str(body.obs, 'Obs', { max: 120, def: '' }), local]);
    return rows[0];
  });
}
export async function ajustarEstoque(user, id, body) {
  requireDono(user);
  id = v.uuid(id, 'Produto');
  const novo = v.int(body.estoque, 'Estoque', { min: 0, max: 100000 });
  const obs = v.str(body.obs, 'Motivo', { max: 120, def: 'contagem' }) || 'contagem';
  const local = umLocal(body.local), col = COLUNA[local];
  return tx(async c => {
    const cur = await c.query(`select ${col} as atual from produtos where id = $1 and loja_id = $2 and ativo for update`, [id, user.loja_id]);
    if (!cur.rows[0]) throw notFound('Produto não encontrado');
    const diff = novo - cur.rows[0].atual;
    const { rows } = await c.query(`update produtos set ${col} = $3, atualizado_em = now() where id = $1 and loja_id = $2 returning ${COLS_PROD}`, [id, user.loja_id, novo]);
    if (diff) await c.query(
      `insert into movimentos_estoque (loja_id, produto_id, usuario_id, tipo, qtd, obs, local) values ($1,$2,$3,'ajuste',$4,$5,$6)`,
      [user.loja_id, id, user.id, diff, obs, local]);
    return rows[0];
  });
}
/** Leva mercadoria do depósito para o ponto (ou traz de volta). Não bloqueia por falta de saldo: na praia a contagem pode estar atrasada. */
export async function transferir(user, body) {
  const clientId = v.uuid(body.client_id, 'client_id');
  const produtoId = v.uuid(body.produto_id, 'Produto');
  const qtd = v.int(body.qtd, 'Quantidade', { min: 1, max: 100000 });
  const para = v.oneOf(body.para, 'Destino', LOCAIS);
  const obs = v.str(body.obs, 'Obs', { max: 120, def: '' });
  const quando = momentoCliente(body.criado_em);
  return tx(async c => {
    const { rows: [p] } = await c.query(`select ${COLS_PROD} from produtos where id = $1 and loja_id = $2 and ativo for update`, [produtoId, user.loja_id]);
    if (!p) throw notFound('Produto não encontrado');
    const ins = await c.query(
      `insert into movimentos_estoque (loja_id, produto_id, usuario_id, tipo, qtd, local, obs, client_id, criado_em)
       values ($1,$2,$3,'transferencia',$4,$5,$6,$7,coalesce($8, now()))
       on conflict (loja_id, client_id) where client_id is not null do nothing returning id`,
      [user.loja_id, produtoId, user.id, qtd, para, obs, clientId, quando]);
    if (!ins.rows[0]) return { ...p, repetida: true };
    const { rows } = await c.query(
      `update produtos set estoque = estoque + $2, estoque_deposito = estoque_deposito - $2, atualizado_em = now() where id = $1 returning ${COLS_PROD}`,
      [produtoId, para === 'ponto' ? qtd : -qtd]);
    return { ...rows[0], repetida: false };
  });
}
export async function listarMovimentos(user, q) {
  const params = [user.loja_id];
  let filtro = '';
  if (q.produto_id) { params.push(v.uuid(q.produto_id, 'Produto')); filtro = `and m.produto_id = $${params.length}`; }
  if (q.tipo) { params.push(v.oneOf(q.tipo, 'Tipo', ['venda', 'reposicao', 'ajuste', 'cancelamento', 'avaria', 'transferencia'])); filtro += ` and m.tipo = $${params.length}`; }
  const limite = v.int(q.limite, 'Limite', { min: 1, max: 200, def: 50 });
  const { rows } = await query(
    `select m.id, m.tipo, m.qtd, m.local, m.valor, m.obs, m.criado_em, m.venda_id, p.id as produto_id, p.nome as produto, p.emoji, u.nome as usuario
       from movimentos_estoque m join produtos p on p.id = m.produto_id left join usuarios u on u.id = m.usuario_id
      where m.loja_id = $1 ${filtro} order by m.criado_em desc limit ${limite}`, params);
  return rows;
}

/* ======================= VENDAS ======================= */
async function carregarVenda(c, lojaId, id) {
  const { rows } = await c.query(
    `select v.id, v.client_id, v.criado_em, v.total, v.pagamento, v.recebido, v.cliente, v.status, v.pago_em, v.pago_via, v.cancelada_em,
            u.nome as vendedor,
            coalesce(json_agg(json_build_object('produto_id', i.produto_id, 'nome', p.nome, 'emoji', p.emoji, 'qtd', i.qtd, 'preco_unit', i.preco_unit)
                     order by p.ordem) filter (where i.id is not null), '[]') as itens
       from vendas v left join venda_itens i on i.venda_id = v.id left join produtos p on p.id = i.produto_id
       left join usuarios u on u.id = v.usuario_id
      where v.id = $1 and v.loja_id = $2 group by v.id, u.nome`, [id, lojaId]);
  return rows[0] || null;
}

export async function criarVenda(user, body) {
  const clientId = v.uuid(body.client_id, 'client_id');
  const pagamento = v.oneOf(body.pagamento, 'Forma de pagamento', PAGAMENTOS);
  const cliente = v.str(body.cliente, 'Cliente', { max: 60, def: '' });
  if (pagamento === 'fiado' && !cliente) throw bad('Informe o nome de quem ficou devendo');
  const quando = momentoCliente(body.criado_em);
  if (!Array.isArray(body.itens) || !body.itens.length || body.itens.length > 50) throw bad('A venda precisa de pelo menos 1 item');
  const qtdPorProduto = new Map();
  for (const it of body.itens) {
    const pid = v.uuid(it.produto_id, 'Produto');
    qtdPorProduto.set(pid, (qtdPorProduto.get(pid) || 0) + v.int(it.qtd, 'Quantidade', { min: 1, max: 1000 }));
  }
  const ids = [...qtdPorProduto.keys()].sort(); // ordem fixa evita deadlock entre vendas simultâneas

  return tx(async c => {
    const existe = await c.query('select id from vendas where loja_id = $1 and client_id = $2', [user.loja_id, clientId]);
    if (existe.rows[0]) return { venda: await carregarVenda(c, user.loja_id, existe.rows[0].id), repetida: true, avisos: [] };

    const { rows: prods } = await c.query(
      `select id, nome, preco, custo, estoque from produtos where loja_id = $1 and id = any($2::uuid[]) and ativo order by id for update`,
      [user.loja_id, ids]);
    if (prods.length !== ids.length) throw bad('Algum produto não existe mais. Atualize a tela.', 'produto_invalido');

    let total = 0;
    const avisos = [];
    for (const p of prods) {
      const q = qtdPorProduto.get(p.id);
      total += q * p.preco;
      // na praia a venda nunca é bloqueada por estoque desatualizado: só avisa
      if (p.estoque - q < 0) avisos.push(`${p.nome}: estoque ficou negativo (${p.estoque - q}). Confira e ajuste.`);
    }
    total = Math.round(total * 100) / 100;
    let recebido = null;
    if (pagamento === 'dinheiro' && body.recebido !== undefined && body.recebido !== null && body.recebido !== '') {
      recebido = v.money(body.recebido, 'Valor recebido', { min: 0 });
      if (recebido < total) throw bad('Valor recebido é menor que o total');
    }
    const status = pagamento === 'fiado' ? 'fiado' : 'paga';
    let venda;
    try {
      ({ rows: [venda] } = await c.query(
        `insert into vendas (loja_id, usuario_id, client_id, criado_em, total, pagamento, recebido, cliente, status)
         values ($1,$2,$3,coalesce($4, now()),$5,$6,$7,$8,$9) returning id`,
        [user.loja_id, user.id, clientId, quando, total, pagamento, recebido, cliente, status]));
    } catch (e) {
      if (e.code === '23505') throw conflict('Venda já registrada', 'repetida'); // corrida entre dois envios iguais
      throw e;
    }
    for (const p of prods) {
      const q = qtdPorProduto.get(p.id);
      await c.query('insert into venda_itens (venda_id, produto_id, qtd, preco_unit, custo_unit) values ($1,$2,$3,$4,$5)', [venda.id, p.id, q, p.preco, p.custo]);
      await c.query('update produtos set estoque = estoque - $2, atualizado_em = now() where id = $1', [p.id, q]);
      await c.query(
        `insert into movimentos_estoque (loja_id, produto_id, usuario_id, tipo, qtd, venda_id, criado_em) values ($1,$2,$3,'venda',$4,$5,coalesce($6, now()))`,
        [user.loja_id, p.id, user.id, -q, venda.id, quando]);
    }
    return { venda: await carregarVenda(c, user.loja_id, venda.id), repetida: false, avisos };
  });
}

export async function listarVendas(user, q) {
  const { de, ate } = periodo(q);
  const params = [user.loja_id, de, ate];
  let filtro = '';
  if (q.status) { params.push(v.oneOf(q.status, 'Status', ['paga', 'fiado', 'cancelada'])); filtro = `and v.status = $${params.length}`; }
  const limite = v.int(q.limite, 'Limite', { min: 1, max: 500, def: 100 });
  const { rows } = await query(
    `select v.id, v.criado_em, v.total, v.pagamento, v.recebido, v.cliente, v.status, v.pago_em, v.pago_via, u.nome as vendedor,
            json_agg(json_build_object('produto_id', i.produto_id, 'nome', p.nome, 'emoji', p.emoji, 'qtd', i.qtd, 'preco_unit', i.preco_unit) order by p.ordem) as itens
       from vendas v join venda_itens i on i.venda_id = v.id join produtos p on p.id = i.produto_id
       left join usuarios u on u.id = v.usuario_id
      where v.loja_id = $1 and ${noPeriodo('v.criado_em', 2, 3)} ${filtro}
      group by v.id, u.nome order by v.criado_em desc limit ${limite}`, params);
  return { de, ate, vendas: rows };
}

export async function cancelarVenda(user, id, body) {
  id = v.uuid(id, 'Venda');
  return tx(async c => {
    const { rows } = await c.query('select id, status, usuario_id, criado_em from vendas where id = $1 and loja_id = $2 for update', [id, user.loja_id]);
    const venda = rows[0];
    if (!venda) throw notFound('Venda não encontrada');
    if (venda.status === 'cancelada') throw conflict('Essa venda já foi cancelada', 'ja_cancelada');
    if (user.papel !== 'dono' && (venda.usuario_id !== user.id || Date.now() - new Date(venda.criado_em) > 60 * 60e3))
      throw forbidden('Vendedor só cancela a própria venda até 1 hora depois. Peça ao dono.');
    const { rows: itens } = await c.query('select produto_id, qtd from venda_itens where venda_id = $1 order by produto_id', [id]);
    for (const it of itens) {
      await c.query('update produtos set estoque = estoque + $2, atualizado_em = now() where id = $1', [it.produto_id, it.qtd]);
      await c.query(
        `insert into movimentos_estoque (loja_id, produto_id, usuario_id, tipo, qtd, venda_id, obs) values ($1,$2,$3,'cancelamento',$4,$5,$6)`,
        [user.loja_id, it.produto_id, user.id, it.qtd, id, v.str(body?.motivo, 'Motivo', { max: 120, def: '' })]);
    }
    await c.query(`update vendas set status = 'cancelada', cancelada_em = now() where id = $1`, [id]);
    return carregarVenda(c, user.loja_id, id);
  });
}

export async function receberFiado(user, id, body) {
  id = v.uuid(id, 'Venda');
  const via = v.oneOf(body.via, 'Forma de pagamento', ['dinheiro', 'pix', 'cartao']);
  const { rows } = await query(
    `update vendas set status = 'paga', pago_em = now(), pago_via = $3 where id = $1 and loja_id = $2 and status = 'fiado' returning id`,
    [id, user.loja_id, via]);
  if (!rows[0]) throw conflict('Esse fiado não está em aberto', 'fiado_inexistente');
  return carregarVenda({ query }, user.loja_id, id);
}

export async function listarFiados(user) {
  const { rows } = await query(
    `select v.id, v.criado_em, v.total, v.cliente,
            json_agg(json_build_object('nome', p.nome, 'emoji', p.emoji, 'qtd', i.qtd) order by p.ordem) as itens
       from vendas v join venda_itens i on i.venda_id = v.id join produtos p on p.id = i.produto_id
      where v.loja_id = $1 and v.status = 'fiado' group by v.id order by v.criado_em`, [user.loja_id]);
  const porCliente = {};
  for (const f of rows) { const k = f.cliente.trim().toLowerCase(); (porCliente[k] ||= { cliente: f.cliente, total: 0, vendas: 0 }); porCliente[k].total += f.total; porCliente[k].vendas++; }
  return { total: rows.reduce((a, f) => a + f.total, 0), clientes: Object.values(porCliente).sort((a, b) => b.total - a.total), fiados: rows };
}

/* ======================= GASTOS ======================= */
export async function criarGasto(user, body) {
  const clientId = v.uuid(body.client_id, 'client_id');
  const categoria = v.str(body.categoria, 'Categoria', { min: 1, max: 40 });
  const descricao = v.str(body.descricao, 'Descrição', { max: 120, def: '' });
  const valor = v.money(body.valor, 'Valor', { min: 0.01 });
  const quando = momentoCliente(body.criado_em);
  const { rows } = await query(
    `insert into gastos (loja_id, usuario_id, client_id, criado_em, categoria, descricao, valor)
     values ($1,$2,$3,coalesce($4, now()),$5,$6,$7)
     on conflict (loja_id, client_id) do update set client_id = excluded.client_id
     returning id, criado_em, categoria, descricao, valor, (xmax <> 0) as repetido`,
    [user.loja_id, user.id, clientId, quando, categoria, descricao, valor]);
  return rows[0];
}
export async function listarGastos(user, q) {
  const { de, ate } = periodo(q);
  const { rows } = await query(
    `select g.id, g.criado_em, g.categoria, g.descricao, g.valor, u.nome as usuario
       from gastos g left join usuarios u on u.id = g.usuario_id
      where g.loja_id = $1 and ${noPeriodo('g.criado_em', 2, 3)} order by g.criado_em desc limit 300`, [user.loja_id, de, ate]);
  return { de, ate, gastos: rows };
}
export async function removerGasto(user, id) {
  id = v.uuid(id, 'Gasto');
  const { rows } = await query('select usuario_id from gastos where id = $1 and loja_id = $2', [id, user.loja_id]);
  if (!rows[0]) throw notFound('Gasto não encontrado');
  if (user.papel !== 'dono' && rows[0].usuario_id !== user.id) throw forbidden('Só o dono apaga gasto de outra pessoa');
  await query('delete from gastos where id = $1 and loja_id = $2', [id, user.loja_id]);
  return { ok: true };
}

/* ======================= AVARIAS (estragou, quebrou, perdeu) ======================= */
const COLS_AVARIA = `m.id, m.client_id, -m.qtd as qtd, m.valor, m.local, m.obs as motivo, m.criado_em, p.id as produto_id, p.nome as produto, p.emoji, u.nome as usuario
       from movimentos_estoque m join produtos p on p.id = m.produto_id left join usuarios u on u.id = m.usuario_id`;
export async function criarAvaria(user, body) {
  const clientId = v.uuid(body.client_id, 'client_id');
  const produtoId = v.uuid(body.produto_id, 'Produto');
  const qtd = v.int(body.qtd, 'Quantidade', { min: 1, max: 100000 });
  const motivo = v.str(body.motivo, 'Motivo', { max: 120, def: '' });
  const local = umLocal(body.local), col = COLUNA[local];
  const quando = momentoCliente(body.criado_em);
  return tx(async c => {
    const { rows: [p] } = await c.query('select id, custo from produtos where id = $1 and loja_id = $2 and ativo for update', [produtoId, user.loja_id]);
    if (!p) throw notFound('Produto não encontrado');
    // valor = custo perdido, congelado no momento da avaria
    const ins = await c.query(
      `insert into movimentos_estoque (loja_id, produto_id, usuario_id, tipo, qtd, valor, obs, client_id, criado_em, local)
       values ($1,$2,$3,'avaria',$4,$5,$6,$7,coalesce($8, now()),$9)
       on conflict (loja_id, client_id) where client_id is not null do nothing returning id`,
      [user.loja_id, produtoId, user.id, -qtd, Math.round(qtd * p.custo * 100) / 100, motivo, clientId, quando, local]);
    if (ins.rows[0]) await c.query(`update produtos set ${col} = ${col} - $2, atualizado_em = now() where id = $1`, [produtoId, qtd]);
    const { rows } = await c.query(`select ${COLS_AVARIA} where m.loja_id = $1 and m.client_id = $2`, [user.loja_id, clientId]);
    return { ...rows[0], repetida: !ins.rows[0] };
  });
}
export async function listarAvarias(user, q) {
  const { de, ate } = periodo(q);
  const { rows } = await query(
    `select ${COLS_AVARIA} where m.loja_id = $1 and m.tipo = 'avaria' and ${noPeriodo('m.criado_em', 2, 3)} order by m.criado_em desc limit 500`, [user.loja_id, de, ate]);
  return { de, ate, avarias: rows };
}
export async function removerAvaria(user, id) {
  id = v.uuid(id, 'Avaria');
  return tx(async c => {
    const { rows: [m] } = await c.query(`select usuario_id, produto_id, qtd, local from movimentos_estoque where id = $1 and loja_id = $2 and tipo = 'avaria' for update`, [id, user.loja_id]);
    if (!m) throw notFound('Avaria não encontrada');
    if (user.papel !== 'dono' && m.usuario_id !== user.id) throw forbidden('Só o dono apaga avaria de outra pessoa');
    await c.query('delete from movimentos_estoque where id = $1', [id]);
    const col = COLUNA[m.local];
    await c.query(`update produtos set ${col} = ${col} - $2, atualizado_em = now() where id = $1`, [m.produto_id, m.qtd]); // qtd é negativa: o estoque volta
    return { ok: true };
  });
}

/* ======================= RESUMO ======================= */
export async function resumo(user, q) {
  const { de, ate } = periodo(q);
  const P = [user.loja_id, de, ate];
  const [vendas, produtos, pagamentos, gastos, repos, quitados, dias, aReceber, avar] = await Promise.all([
    query(`select count(*)::int as vendas, coalesce(sum(total),0) as faturamento,
                  coalesce(sum(total) filter (where status = 'paga' and pagamento <> 'fiado'),0) as recebido_na_hora,
                  coalesce(sum(total) filter (where status = 'fiado'),0) as fiado_aberto,
                  coalesce(sum(i.custo),0) as custo, coalesce(sum(i.itens),0)::int as itens
             from vendas v
             left join lateral (select sum(qtd * custo_unit) as custo, sum(qtd) as itens from venda_itens where venda_id = v.id) i on true
            where v.loja_id = $1 and v.status <> 'cancelada' and ${noPeriodo('v.criado_em', 2, 3)}`, P),
    query(`select p.id, p.emoji, p.nome, coalesce(sum(i.qtd),0)::int as qtd, coalesce(sum(i.qtd * i.preco_unit),0) as valor,
                  coalesce(sum(i.qtd * (i.preco_unit - i.custo_unit)),0) as lucro
             from produtos p
             left join venda_itens i on i.produto_id = p.id and exists (
                   select 1 from vendas v where v.id = i.venda_id and v.status <> 'cancelada' and ${noPeriodo('v.criado_em', 2, 3)})
            where p.loja_id = $1 and (p.ativo or i.id is not null)
            group by p.id order by valor desc, p.ordem`, P),
    query(`select pagamento, count(*)::int as vendas, sum(total) as valor from vendas v
            where loja_id = $1 and status <> 'cancelada' and ${noPeriodo('v.criado_em', 2, 3)} group by pagamento`, P),
    query(`select categoria, count(*)::int as qtd, sum(valor) as valor from gastos g
            where loja_id = $1 and ${noPeriodo('g.criado_em', 2, 3)} group by categoria order by valor desc`, P),
    query(`select coalesce(sum(valor),0) as valor, coalesce(sum(qtd),0)::int as qtd from movimentos_estoque m
            where loja_id = $1 and tipo = 'reposicao' and ${noPeriodo('m.criado_em', 2, 3)}`, P),
    query(`select coalesce(sum(total),0) as valor from vendas v
            where loja_id = $1 and pagamento = 'fiado' and pago_em is not null and ${noPeriodo('v.pago_em', 2, 3)}`, P),
    query(`select to_char((criado_em at time zone '${TZ}')::date, 'YYYY-MM-DD') as dia, count(*)::int as vendas, sum(total) as valor
             from vendas v where loja_id = $1 and status <> 'cancelada' and ${noPeriodo('v.criado_em', 2, 3)} group by 1 order by 1`, P),
    query(`select coalesce(sum(total),0) as valor, count(*)::int as qtd from vendas where loja_id = $1 and status = 'fiado'`, [user.loja_id]),
    query(`select coalesce(sum(valor),0) as valor, coalesce(-sum(qtd),0)::int as qtd from movimentos_estoque m
            where loja_id = $1 and tipo = 'avaria' and ${noPeriodo('m.criado_em', 2, 3)}`, P),
  ]);
  const vd = vendas.rows[0];
  const totalGastos = gastos.rows.reduce((a, g) => a + g.valor, 0);
  const reposicao = repos.rows[0].valor;
  const recebido = vd.recebido_na_hora + quitados.rows[0].valor;
  const r2 = n => Math.round(n * 100) / 100;
  return {
    de, ate,
    faturamento: vd.faturamento,
    vendas: vd.vendas,
    itens: vd.itens,
    ticket_medio: vd.vendas ? r2(vd.faturamento / vd.vendas) : 0,
    custo_mercadoria: r2(vd.custo),
    gastos: r2(totalGastos),
    lucro: r2(vd.faturamento - vd.custo - totalGastos - avar.rows[0].valor), // venda - custo do que saiu - despesas - avarias
    avarias: avar.rows[0],
    reposicao: { valor: reposicao, qtd: repos.rows[0].qtd },
    recebido: r2(recebido),                                       // dinheiro que de fato entrou
    fiado_quitado: quitados.rows[0].valor,
    sobrou_no_bolso: r2(recebido - totalGastos - reposicao),      // caixa: entrou - saiu
    a_receber: aReceber.rows[0],                                  // todos os fiados em aberto, de qualquer data
    por_produto: produtos.rows,
    por_pagamento: Object.fromEntries(PAGAMENTOS.map(k => [k, pagamentos.rows.find(r => r.pagamento === k) || { vendas: 0, valor: 0 }]).map(([k, r]) => [k, { vendas: r.vendas, valor: r.valor }])),
    gastos_por_categoria: gastos.rows,
    por_dia: dias.rows,
  };
}

/* ======================= BOOTSTRAP / BACKUP ======================= */
export async function bootstrap(user) {
  const [produtos, res, ult, fiados] = await Promise.all([
    listarProdutos(user), resumo(user, { periodo: 'hoje' }), listarVendas(user, { periodo: 'hoje', limite: 20 }), listarFiados(user),
  ]);
  return { ...me(user), produtos, resumo_hoje: res, vendas_hoje: ult.vendas, fiados, servidor_em: new Date().toISOString() };
}
export async function exportar(user) {
  requireDono(user);
  const L = [user.loja_id];
  const [produtos, vendas, itens, gastos, movs] = await Promise.all([
    query('select * from produtos where loja_id = $1 order by criado_em', L),
    query('select * from vendas where loja_id = $1 order by criado_em', L),
    query('select i.* from venda_itens i join vendas v on v.id = i.venda_id where v.loja_id = $1', L),
    query('select * from gastos where loja_id = $1 order by criado_em', L),
    query('select * from movimentos_estoque where loja_id = $1 order by criado_em', L),
  ]);
  return { exportado_em: new Date().toISOString(), loja: me(user).loja, produtos: produtos.rows, vendas: vendas.rows, venda_itens: itens.rows, gastos: gastos.rows, movimentos_estoque: movs.rows };
}

/* ======================= ADMIN (criar loja de cliente) ======================= */
export async function criarLoja(body) {
  const codigo = v.str(body.codigo, 'Código', { min: 4, max: 20 }).toUpperCase();
  if (!CODIGO.test(codigo)) throw bad('Código: 4 a 20 letras/números, sem espaço');
  const nome = v.str(body.nome, 'Nome', { min: 1, max: 80 });
  const ponto = v.str(body.ponto, 'Ponto', { max: 120, def: '' });
  const d = body.dono || {};
  const dnome = v.str(d.nome, 'Nome do dono', { min: 1, max: 60 });
  const dlogin = v.str(d.login, 'Login do dono', { min: 2, max: 30 }).toLowerCase();
  if (!LOGIN.test(dlogin)) throw bad('Login do dono inválido');
  if (!PIN.test(String(d.pin))) throw bad('PIN do dono: 4 a 8 números');
  const produtos = Array.isArray(body.produtos) ? body.produtos.map(p => ({ ...dadosProduto(p, false), estoque: v.int(p.estoque, 'Estoque', { min: 0, max: 100000, def: 0 }) })) : [];
  return tx(async c => {
    let loja;
    try { ({ rows: [loja] } = await c.query('insert into lojas (codigo, nome, ponto) values ($1,$2,$3) returning id, codigo, nome, ponto', [codigo, nome, ponto])); }
    catch (e) { if (e.code === '23505') throw conflict('Já existe loja com esse código'); throw e; }
    const { rows: [dono] } = await c.query(
      `insert into usuarios (loja_id, nome, login, pin_hash, papel) values ($1,$2,$3,$4,'dono') returning id, nome, login`,
      [loja.id, dnome, dlogin, hashPin(String(d.pin))]);
    for (const [i, p] of produtos.entries()) {
      const { rows: [np] } = await c.query(
        `insert into produtos (loja_id, emoji, nome, descricao, preco, custo, estoque, estoque_min, ordem) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
        [loja.id, p.emoji, p.nome, p.descricao, p.preco, p.custo, p.estoque, p.estoque_min, p.ordem || i + 1]);
      if (p.estoque) await c.query(`insert into movimentos_estoque (loja_id, produto_id, usuario_id, tipo, qtd, obs) values ($1,$2,$3,'ajuste',$4,'estoque inicial')`, [loja.id, np.id, dono.id, p.estoque]);
    }
    return { loja, dono, produtos: produtos.length };
  });
}
