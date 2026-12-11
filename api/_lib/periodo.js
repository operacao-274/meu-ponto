import { bad } from './http.js';
export const TZ = 'America/Sao_Paulo';
const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
export const hojeSP = (d = new Date()) => fmt.format(d); // 'YYYY-MM-DD'
const addDias = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Converte ?periodo=hoje|7d|mes|ontem ou ?de=&ate= num intervalo de datas (inclusive) no fuso de SP. */
export function periodo(q) {
  const hoje = hojeSP();
  if (q.de || q.ate) {
    const de = q.de || q.ate, ate = q.ate || q.de;
    if (!ISO.test(de) || !ISO.test(ate) || de > ate) throw bad('Período inválido');
    if ((new Date(ate) - new Date(de)) / 864e5 > 400) throw bad('Período longo demais');
    return { de, ate };
  }
  switch (q.periodo || 'hoje') {
    case 'hoje': return { de: hoje, ate: hoje };
    case 'ontem': { const o = addDias(hoje, -1); return { de: o, ate: o }; }
    case '7d': return { de: addDias(hoje, -6), ate: hoje };
    case '30d': return { de: addDias(hoje, -29), ate: hoje };
    case 'mes': return { de: hoje.slice(0, 8) + '01', ate: hoje };
    default: throw bad('Período inválido');
  }
}
/** Trecho SQL: coluna dentro do intervalo [de, ate] em horário de SP. Usa os parâmetros $a e $b. */
export const noPeriodo = (col, a, b) =>
  `${col} >= ($${a}::date)::timestamp at time zone '${TZ}' and ${col} < ($${b}::date + 1)::timestamp at time zone '${TZ}'`;

/** Data/hora informada pelo celular (vendas feitas offline). Aceita até 7 dias atrás; nunca no futuro. */
export function momentoCliente(x) {
  if (x === undefined || x === null) return null;
  const t = new Date(x);
  if (Number.isNaN(t.getTime())) throw bad('criado_em inválido');
  const agora = Date.now();
  if (t.getTime() > agora + 5 * 60e3) return new Date(agora);
  if (t.getTime() < agora - 7 * 864e5) throw bad('Venda offline antiga demais (mais de 7 dias)');
  return t;
}
