# Meu Ponto

Gestão simples para vendedor ambulante: vender, estoque, gastos e resumo.
Frontend em `public/index.html`; API em `api/` (Vercel Functions, Node 22); banco Postgres no Neon.

## Como funciona
- **Multi-loja**: cada cliente é uma loja com código próprio. Ninguém vê dados de outra loja.
- **Login**: código da loja + usuário + PIN. Papéis: `dono` (tudo) e `vendedor` (vende, lança gasto, repõe).
- **Sem sinal na praia**: vendas e gastos ficam numa fila no celular e sobem sozinhos quando o sinal volta. Não duplica (cada lançamento tem um `client_id`).
- **Dois estoques**: `ponto` (de onde sai a venda) e `deposito` (onde entra a compra); transferência entre eles.
- **Preço vem do servidor**, estoque baixa a cada venda, cancelar devolve o estoque, fiado fica em aberto até “Pagou”.

## Variáveis de ambiente (Vercel)
| Nome | O que é |
|---|---|
| `DATABASE_URL` | string do Neon (host com `-pooler`) |
| `AUTH_SECRET` | texto aleatório ≥ 32 caracteres (assina os logins) |
| `ADMIN_KEY` | senha ≥ 16 caracteres para criar lojas novas |

## Criar um cliente novo
```bash
curl -X POST https://SEU-DOMINIO/api/admin/lojas \
  -H "x-admin-key: SUA_ADMIN_KEY" -H "content-type: application/json" \
  -d '{"codigo":"PICOLEMARIA","nome":"Picolé da Maria","ponto":"Praia X",
       "dono":{"nome":"Maria","login":"maria","pin":"1234"},
       "produtos":[{"nome":"Picolé","emoji":"🍦","preco":5,"custo":2,"estoque":50,"estoque_min":10}]}'
```

## Rodar local
```bash
psql "$DATABASE_URL" -f db/schema.sql   # banco novo; em banco existente rode só as migrações db/00N_*.sql que faltam
DATABASE_URL=... AUTH_SECRET=... ADMIN_KEY=... node dev.js   # http://localhost:3000
npm test   # testes de integração (precisa de um Postgres de teste)
```

## API (prefixo `/api`, header `Authorization: Bearer <token>`)
`POST /auth/login` · `GET /bootstrap` · `GET /me` · `POST /me/pin` · `PATCH /loja`
`GET|POST /usuarios` · `PATCH /usuarios/:id`
`GET|POST /produtos` · `PATCH|DELETE /produtos/:id` · `POST /produtos/:id/repor` · `POST /produtos/:id/ajuste` · `GET /estoque/movimentos` · `POST /transferencias` · `GET|POST /avarias` · `DELETE /avarias/:id`
`GET|POST /vendas` · `POST /vendas/:id/cancelar` · `POST /vendas/:id/receber` · `GET /fiados`
`GET|POST /gastos` · `DELETE /gastos/:id`
`GET /resumo?periodo=hoje|ontem|7d|30d|mes` (ou `de`/`ate`) · `GET /export` · `GET /health`
Admin: `POST /admin/lojas` (header `x-admin-key`).
