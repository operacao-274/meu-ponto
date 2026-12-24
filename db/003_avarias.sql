-- Avarias: produto que estragou, quebrou ou se perdeu. Sai do estoque e o custo perdido desconta do lucro.
-- Só amplia o que já existe (nenhum dado é alterado); pode rodar antes do deploy.
begin;
alter table movimentos_estoque add column if not exists client_id uuid;  -- idempotência da fila offline
alter table movimentos_estoque drop constraint if exists movimentos_estoque_tipo_check;
alter table movimentos_estoque add constraint movimentos_estoque_tipo_check check (tipo in ('venda','reposicao','ajuste','cancelamento','avaria'));
create unique index if not exists mov_client_idx on movimentos_estoque (loja_id, client_id) where client_id is not null;
commit;
