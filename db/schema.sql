-- Meu Ponto — schema (Postgres / Neon)
-- Multi-loja desde o início: cada vendedor/cliente é uma "loja".
-- Dinheiro em numeric(12,2); datas em timestamptz (relatórios usam America/Sao_Paulo).

create extension if not exists pgcrypto;

create table if not exists lojas (
  id          uuid primary key default gen_random_uuid(),
  codigo      text not null unique check (codigo ~ '^[A-Z0-9]{4,20}$'),
  nome        text not null check (length(nome) between 1 and 80),
  ponto       text not null default '' check (length(ponto) <= 120),
  ativa       boolean not null default true,
  criado_em   timestamptz not null default now()
);

create table if not exists usuarios (
  id            uuid primary key default gen_random_uuid(),
  loja_id       uuid not null references lojas(id) on delete cascade,
  nome          text not null check (length(nome) between 1 and 60),
  login         text not null check (login ~ '^[a-z0-9._-]{2,30}$'),
  pin_hash      text not null,
  papel         text not null default 'vendedor' check (papel in ('dono','vendedor')),
  ativo         boolean not null default true,
  falhas_login  int not null default 0,
  bloqueado_ate timestamptz,
  criado_em     timestamptz not null default now(),
  unique (loja_id, login)
);

create table if not exists produtos (
  id           uuid primary key default gen_random_uuid(),
  loja_id      uuid not null references lojas(id) on delete cascade,
  emoji        text not null default '🥥' check (length(emoji) <= 8),
  nome         text not null check (length(nome) between 1 and 60),
  descricao    text not null default '' check (length(descricao) <= 120),
  preco        numeric(12,2) not null check (preco >= 0),
  custo        numeric(12,2) not null default 0 check (custo >= 0),
  estoque      int not null default 0,                  -- no ponto (de onde sai a venda)
  estoque_deposito int not null default 0,              -- no depósito (estoque total)
  estoque_min  int not null default 0 check (estoque_min >= 0),
  ordem        int not null default 0,
  ativo        boolean not null default true,
  criado_em    timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists produtos_loja_idx on produtos (loja_id, ordem) where ativo;

create table if not exists vendas (
  id          uuid primary key default gen_random_uuid(),
  loja_id     uuid not null references lojas(id) on delete cascade,
  usuario_id  uuid references usuarios(id) on delete set null,
  client_id   uuid not null,                         -- gerado no celular: torna o envio idempotente (fila offline)
  criado_em   timestamptz not null default now(),
  total       numeric(12,2) not null check (total >= 0),
  pagamento   text not null check (pagamento in ('dinheiro','pix','cartao','fiado')),
  recebido    numeric(12,2) check (recebido is null or recebido >= 0),
  cliente     text not null default '' check (length(cliente) <= 60),
  status      text not null default 'paga' check (status in ('paga','fiado','cancelada')),
  pago_em     timestamptz,                           -- quando um fiado foi quitado
  pago_via    text check (pago_via in ('dinheiro','pix','cartao')),
  cancelada_em timestamptz,
  unique (loja_id, client_id),
  check (pagamento <> 'fiado' or length(cliente) > 0)
);
create index if not exists vendas_loja_data_idx on vendas (loja_id, criado_em desc);
create index if not exists vendas_fiado_idx on vendas (loja_id) where status = 'fiado';

create table if not exists venda_itens (
  id          uuid primary key default gen_random_uuid(),
  venda_id    uuid not null references vendas(id) on delete cascade,
  produto_id  uuid not null references produtos(id) on delete cascade,  -- só some se a loja inteira for apagada
  qtd         int not null check (qtd > 0),
  preco_unit  numeric(12,2) not null check (preco_unit >= 0),   -- congelados no momento da venda
  custo_unit  numeric(12,2) not null check (custo_unit >= 0)
);
create index if not exists venda_itens_venda_idx on venda_itens (venda_id);
create index if not exists venda_itens_produto_idx on venda_itens (produto_id);

create table if not exists gastos (
  id          uuid primary key default gen_random_uuid(),
  loja_id     uuid not null references lojas(id) on delete cascade,
  usuario_id  uuid references usuarios(id) on delete set null,
  client_id   uuid not null,
  criado_em   timestamptz not null default now(),
  categoria   text not null check (length(categoria) between 1 and 40),
  descricao   text not null default '' check (length(descricao) <= 120),
  valor       numeric(12,2) not null check (valor > 0),
  unique (loja_id, client_id)
);
create index if not exists gastos_loja_data_idx on gastos (loja_id, criado_em desc);

-- Livro-razão do estoque: toda mudança de quantidade fica registrada.
create table if not exists movimentos_estoque (
  id          uuid primary key default gen_random_uuid(),
  loja_id     uuid not null references lojas(id) on delete cascade,
  produto_id  uuid not null references produtos(id) on delete cascade,
  usuario_id  uuid references usuarios(id) on delete set null,
  tipo        text not null check (tipo in ('venda','reposicao','ajuste','cancelamento','avaria','transferencia')),
  qtd         int not null check (qtd <> 0),             -- negativo = saída
  valor       numeric(12,2) not null default 0 check (valor >= 0),  -- valor pago na reposição ou custo perdido na avaria
  local       text not null default 'ponto' check (local in ('ponto','deposito')),  -- onde mexeu; na transferência, o destino
  client_id   uuid,                                      -- avarias e transferências: torna o envio idempotente (fila offline)
  venda_id    uuid references vendas(id) on delete cascade,
  obs         text not null default '' check (length(obs) <= 120),
  criado_em   timestamptz not null default now()
);
create index if not exists mov_loja_data_idx on movimentos_estoque (loja_id, criado_em desc);
create index if not exists mov_produto_idx on movimentos_estoque (produto_id);
create unique index if not exists mov_client_idx on movimentos_estoque (loja_id, client_id) where client_id is not null;
