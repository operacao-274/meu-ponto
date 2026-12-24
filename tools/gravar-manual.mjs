// Grava as telas do manual (public/manual/*) a partir do app de verdade, com uma loja de demonstração nova.
// Uso (banco LOCAL, nunca produção): node dev.js  e depois  ADMIN_KEY=... node tools/gravar-manual.mjs
import {createRequire} from 'module';import fs from 'node:fs';const {chromium}=createRequire(import.meta.url)('playwright');
const URL='http://localhost:3000',LOJA='DEMO'+Date.now().toString(36).slice(-5).toUpperCase(),OUT=new globalThis.URL('../public/manual/',import.meta.url).pathname;
const r=await fetch(URL+'/api/admin/lojas',{method:'POST',headers:{'x-admin-key':process.env.ADMIN_KEY,'content-type':'application/json'},body:JSON.stringify({codigo:LOJA,nome:'Coco da Praia',ponto:'Praia do Sol',dono:{nome:'Maria',login:'maria',pin:'2580'},produtos:[
 {nome:'Coco',emoji:'🥥',preco:7,custo:1.8,estoque:12,estoque_min:10},{nome:'Água de coco (litro)',emoji:'🥤',preco:12,custo:4.5,estoque:9,estoque_min:5},{nome:'Polpa de coco',emoji:'🍨',preco:10,custo:1.5,estoque:8,estoque_min:3}]})});
if(!r.ok)throw Error(await r.text());
const b=await chromium.launch();const ctx=await b.newContext({viewport:{width:390,height:800},deviceScaleFactor:2,locale:'pt-BR',timezoneId:'America/Sao_Paulo'});const p=await ctx.newPage();
p.on('pageerror',e=>{throw e});p.on('dialog',d=>d.accept());
const aulas=[];let aula,n=0;
const nova=(id,emoji,titulo,resumo)=>{aula={id,emoji,titulo,resumo,passos:[]};aulas.push(aula)};
// tira a foto, marca onde tocar e executa a ação
async function passo(texto,alvo,acao='click',valor){
 let loc=null,box=null;
 if(alvo){loc=typeof alvo==='string'?p.locator(alvo).first():alvo;for(let i=0;;i++)try{await loc.waitFor({timeout:8000});await loc.scrollIntoViewIfNeeded({timeout:3000});break}catch(e){if(i>3)throw e}}// a tela pode se redesenhar no meio
 await p.evaluate(()=>{document.querySelectorAll('.toast').forEach(t=>t.remove());document.activeElement?.blur()});await p.waitForTimeout(380);
 if(loc){const k=await loc.boundingBox();box=[k.x/390,k.y/800,k.width/390,k.height/800].map(x=>+(x*100).toFixed(2))}
 const img=`${aula.id}-${aula.passos.length+1}.jpg`;await p.screenshot({path:OUT+img,type:'jpeg',quality:72});n++;
 aula.passos.push({t:texto,img,box,...(acao==='fill'?{tipo:'escrever'}:{})});
 if(loc){if(acao==='fill')await loc.fill(valor);else if(acao==='click')await loc.click();await p.waitForTimeout(acao==='fill'?80:300)}
}
const aba=t=>`nav button:has-text("${t}")`;
await p.goto(URL);await p.waitForTimeout(600);
nova('entrar','🔑','Entrar no app','Só precisa fazer uma vez. Depois ele já abre direto.');
await p.evaluate(()=>{document.querySelector('#lCod').value='';document.querySelector('#lUser').value=''});
await passo('Coloque o <b>código da loja</b> que você recebeu.','#lCod','fill',LOJA);
await p.evaluate(()=>{const i=document.querySelector('#lCod');i.dataset.real=i.value;i.value='SUALOJA'});
await passo('Agora o seu <b>usuário</b>.','#lUser','fill','maria');
await passo('E o <b>PIN</b>, a sua senha de números.','#lPin','fill','2580');
await passo('Toque em <b>Entrar</b>.','#lBtn',null);
await p.evaluate(()=>{const i=document.querySelector('#lCod');i.value=i.dataset.real});await p.click('#lBtn');await p.waitForSelector('.pd');await p.waitForTimeout(900);
await passo('Pronto! Esta é a tela principal. Embaixo ficam as abas: <b>Vender, Estoque, Gastos, Fiado e Resumo</b>.');

nova('vender','🛒','Fazer uma venda','Toque no produto, cobre e pronto. O estoque baixa sozinho.');
await passo('Toque no <b>produto</b> que a pessoa quer.','.pd >> nth=0');
await passo('Cada toque soma mais um. Toque de novo para vender <b>2 cocos</b>.','.pd >> nth=0 >> button.p');
await passo('Pode misturar produtos. Toque na <b>água de coco</b>.','.pd >> nth=1');
await passo('Confira o total embaixo e toque em <b>Cobrar</b>.','#bar >> text=Cobrar');
await passo('Escolha <b>como a pessoa pagou</b>.','.sheet .pay:has-text("Dinheiro")');
await passo('No dinheiro, coloque <b>quanto ela deu</b> e o app calcula o troco.','#rec','fill','50');
await passo('Troco calculado. Toque em <b>Confirmar venda</b>.','text=Confirmar venda');
await passo('Venda salva! Toque em <b>Próxima venda</b>.','text=Próxima venda');
await passo('Errou? A venda aparece em Últimas vendas. A <b>lixeira</b> cancela e devolve o estoque.','.card .row >> nth=0 >> button',null);

nova('voz','🎤','Lançar falando','Conte como foi o dia e o app separa tudo sozinho.');
await passo('Toque em <b>Falar</b>, no alto da tela.','.vbtn');
await passo('Toque no microfone e fale. Se preferir, <b>escreva</b> no quadro.','#vozTxt','fill','vendi 4 cocos no pix, 2 polpas no dinheiro, gastei 20 reais de gelo e estragou 1 coco');
await passo('Toque em <b>Ver o que entendi</b>.','text=Ver o que entendi');
await passo('<b>Confira antes de salvar.</b> Dá para corrigir números, trocar o pagamento ou desmarcar o que estiver errado.','.sheet .card',null);
await passo('Tudo certo? Toque em <b>Lançar tudo</b>.','text=Lançar tudo');
await p.waitForTimeout(900);
await passo('Vendas, gasto e avaria foram lançados de uma vez.');

nova('comprar','📦','Chegou mercadoria','Quando pegar mercadoria nova, ela entra no depósito.');
await passo('Abra a aba <b>Estoque</b>.',aba('Estoque'));
await passo('No produto que chegou, toque em <b>Repor</b>.','.pd >> nth=0 >> button.verde');
await passo('Coloque <b>quantos</b> você pegou.','#rq','fill','250');
await passo('E <b>quanto pagou no total</b>. O app atualiza o custo de cada um.','#rv','fill','450');
await passo('Deixe marcado <b>Depósito</b>, que é o seu estoque total.','#segL button:has-text("Depósito")');
await passo('Toque em <b>Adicionar ao estoque</b>.','text=Adicionar ao estoque');await p.waitForTimeout(500);
await p.evaluate(()=>scrollTo(0,0));
await passo('Agora tem 250 cocos no <b>depósito</b>. O ponto não mudou.','.pd >> nth=0 >> .dois',null);
await p.evaluate(async()=>{await api('POST','/produtos/'+D.produtos[1].id+'/repor',{qtd:80,valor:360,local:'deposito'});await atualizar()});

nova('levar','🚚','Levar para o ponto','Do depósito para o lugar onde você vende.');
await p.evaluate(()=>{page='vender';render();scrollTo(0,0)});
await passo('Abra a aba <b>Estoque</b>.',aba('Estoque'));
await passo('Toque em <b>Levar do depósito para o ponto</b>.','#btLevar');
await passo('Coloque quantos <b>cocos</b> está levando.','[data-lev] >> nth=0','fill','30');
await passo('E quantas <b>garrafas de 1 litro</b>. O que não vai, deixe vazio.','[data-lev] >> nth=1','fill','30');
await passo('Toque em <b>Levar</b>.','.sheet button.verde');await p.waitForTimeout(700);
await passo('Saiu do depósito e entrou no ponto. <b>As vendas sempre baixam do ponto.</b>','.pd >> nth=0 >> .dois',null);
await passo('Sobrou no fim do dia? No mesmo botão, escolha <b>Voltar</b> para devolver ao depósito.','#btLevar',null);

nova('fiado','📒','Vender fiado e receber','Para não esquecer quem ficou devendo.');
await p.evaluate(()=>{page='vender';render();scrollTo(0,0)});
await p.click('.pd >> nth=0');await p.waitForTimeout(300);
await passo('Escolha o produto e toque em <b>Cobrar</b>.','#bar >> text=Cobrar');
await passo('Toque em <b>Fiado</b>.','.sheet .pay:has-text("Fiado")');
await passo('Escreva o <b>nome</b> de quem ficou devendo.','#cli','fill','Seu João');
await passo('Toque em <b>Confirmar venda</b>.','text=Confirmar venda');await p.click('text=Próxima venda');await p.waitForTimeout(900);
await passo('Quem deve fica na aba <b>Fiado</b>. O número mostra quantos estão em aberto.',aba('Fiado'));
await passo('Quando a pessoa pagar, toque em <b>Pagou</b>.','button:has-text("Pagou")');
await passo('Escolha como ela pagou e a dívida <b>sai da lista</b>.','.sheet .pay:has-text("Pix")');await p.waitForTimeout(600);
await passo('Tudo recebido!');

nova('avaria','⚠️','Estragou ou perdeu','Avaria sai do estoque e desconta do lucro.');
await passo('Abra a aba <b>Estoque</b>.',aba('Estoque'));
await passo('Desça até <b>Avarias</b> e toque em <b>Lançar</b>.','.card .row:has-text("Estragou ou perdeu") button');
await passo('Escolha o produto e coloque <b>quantos</b> se perderam.','#avQ','fill','3');
await passo('Marque o <b>motivo</b>.','#avM button:has-text("Quebrou")');
await passo('Diga <b>de onde</b> foi: do ponto ou do depósito.','#segL button:has-text("Ponto")');
await passo('Toque em <b>Lançar avaria</b>.','.sheet button.full:has-text("Lançar avaria")');await p.waitForTimeout(700);
await p.locator('#avLista .row').first().scrollIntoViewIfNeeded();
await passo('Pronto. O app mostra quanto você <b>perdeu no mês</b>.','#avLista .row',null);

nova('gastos','🧾','Lançar gastos','Gelo, combustível, copos… tudo que sai do bolso.');
await p.evaluate(()=>scrollTo(0,0));
await passo('Abra a aba <b>Gastos</b>.',aba('Gastos'));await p.waitForTimeout(400);
await passo('Escolha o <b>tipo</b> do gasto.','.chips button:has-text("Transporte")');
await passo('Coloque o <b>valor</b>.','#gv','fill','100');
await passo('Se quiser, escreva uma <b>observação</b>.','#gd','fill','Combustível da semana');
await passo('Toque em <b>Lançar</b>.','button:has-text("Lançar transporte")');await p.waitForTimeout(700);
await passo('O gasto entra na lista e já <b>desconta do lucro</b>.');

nova('resumo','📊','Ver quanto sobrou','O fechamento do dia, da semana ou do mês.');
await p.evaluate(()=>scrollTo(0,0));
await passo('Abra a aba <b>Resumo</b>.',aba('Resumo'));await p.waitForTimeout(500);
await passo('Veja quanto <b>vendeu</b>, o <b>lucro</b> e o que <b>sobrou no bolso</b>. Aqui ficou negativo porque foi dia de comprar mercadoria: ela volta quando for vendida.','.stats',null);
await passo('Troque o <b>período</b> aqui em cima.','.seg button:has-text("Este mês")');await p.waitForTimeout(500);
await passo('Mais abaixo: o que mais vendeu e como as pessoas pagaram.','.duo',null);

nova('precos','💲','Mudar preços e custos','Faça isto primeiro, para o lucro sair certo.');
await p.evaluate(()=>{page='vender';render();scrollTo(0,0)});
await passo('Toque na <b>engrenagem</b>, no alto da tela.','.cfg');
await passo('Toque em <b>Preços e custos dos produtos</b>.','.sheet >> text=Preços e custos');
await passo('Mude por quanto você <b>vende</b> e quanto <b>custa</b> para você.','[data-k=preco] >> nth=0','fill','8');
await passo('Toque em <b>Salvar</b>. Vale para as próximas vendas.','text=Salvar preços e custos');

nova('exportar','📗','Baixar Excel ou PDF','Para guardar ou mandar para alguém.');
await passo('Toque na <b>engrenagem</b>.','.cfg');
await passo('Toque em <b>Exportar</b>.','.sheet >> text=Exportar');
await passo('Marque o que você quer: vendas, gastos, estoque, avarias…','.exp-op',null);
await passo('Escolha o <b>período</b>.','.sheet .chips button:has-text("Este mês")');
await passo('Toque em <b>Excel</b> ou <b>PDF</b> e o arquivo baixa.','.sheet .pays',null);
await b.close();
const ordem=['entrar','precos','comprar','levar','vender','voz','fiado','avaria','gastos','resumo','exportar'];aulas.sort((a,b)=>ordem.indexOf(a.id)-ordem.indexOf(b.id));
// remove fotos de versões antigas
const usadas=new Set(aulas.flatMap(a=>a.passos.map(x=>x.img)));for(const f of fs.readdirSync(OUT))if(f.endsWith('.jpg')&&!usadas.has(f))fs.unlinkSync(OUT+f);
fs.writeFileSync(OUT+'aulas.js','window.AULAS='+JSON.stringify(aulas)+';\n');console.log(aulas.length,'aulas',n,'telas');
