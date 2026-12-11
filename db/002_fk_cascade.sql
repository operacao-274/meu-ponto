alter table venda_itens drop constraint venda_itens_produto_id_fkey;
alter table venda_itens add constraint venda_itens_produto_id_fkey foreign key (produto_id) references produtos(id) on delete cascade;
