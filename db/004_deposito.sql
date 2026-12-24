-- Dois locais de estoque: "ponto" (de onde sai a venda; coluna estoque) e "deposito" (estoque total; coluna estoque_deposito).
-- Só acrescenta; o estoque atual continua sendo o do ponto. Pode rodar antes do deploy.
begin;
alter table produtos add column if not exists estoque_deposito int not null default 0;
alter table movimentos_estoque add column if not exists local text not null default 'ponto' check (local in ('ponto','deposito'));
alter table movimentos_estoque drop constraint if exists movimentos_estoque_tipo_check;
alter table movimentos_estoque add constraint movimentos_estoque_tipo_check check (tipo in ('venda','reposicao','ajuste','cancelamento','avaria','transferencia'));
commit;
