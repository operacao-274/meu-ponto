import pg from 'pg';

// numeric -> number (valores em reais com 2 casas cabem com folga em double)
pg.types.setTypeParser(1700, v => (v === null ? null : Number(v)));
pg.types.setTypeParser(20, v => (v === null ? null : Number(v)));

let pool;
export function getPool() {
  if (!pool) {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL não configurada');
    pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      max: 5,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 8_000,
      ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: true },
    });
    pool.on('error', err => console.error(JSON.stringify({ level: 'error', msg: 'pg pool error', err: err.message })));
  }
  return pool;
}

export async function query(text, params) {
  return getPool().query(text, params);
}

/** Executa fn(client) dentro de uma transação. Faz rollback em qualquer erro. */
export async function tx(fn) {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    const out = await fn(client);
    await client.query('commit');
    return out;
  } catch (e) {
    await client.query('rollback').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
