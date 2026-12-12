import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const dir=mkdtempSync(join(tmpdir(),'marketpdv-e2e-'));
const base='http://127.0.0.1:4317';
const server=spawn(process.execPath,['--disable-warning=ExperimentalWarning','server/main.ts'],{env:{...process.env,MARKETPDV_DATA:dir,MARKETPDV_PORT:'4317',MARKETPDV_STATIC:resolve('dist')},stdio:'inherit'});
let browser;
try{
 for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}if(i===99)throw Error('Servidor indisponível');await new Promise(r=>setTimeout(r,150));}
 browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:1440,height:900}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 // Observa commits reais do componente raiz do caixa, sem instrumentar a produção.
 await page.addInitScript(()=>{
   window.cashRenderCommits=0;window.catalogCommits=0;window.cartRowCommits={};
   const hook={supportsFiber:true,renderers:new Map(),inject(renderer){this.renderers.set(1,renderer);return 1;},onCommitFiberUnmount(){},onCommitFiberRoot(_id,root){
     const visit=f=>{if(!f)return null;if(f.type==='div'&&f.memoizedProps?.className==='app')return f;return visit(f.child)||visit(f.sibling);};
     const app=visit(root.current);
     if(app?.return?.flags&1)window.cashRenderCommits++;
     const count=f=>{if(!f)return;const p=f.memoizedProps;if((f.flags&1)&&p?.categories&&p?.addProduct&&p?.scan)window.catalogCommits++;if((f.flags&1)&&p?.l?.productId&&p?.p?.id&&p?.onQty){const id=p.l.productId;window.cartRowCommits[id]=(window.cartRowCommits[id]??0)+1;}count(f.child);count(f.sibling);};count(root.current);
   }};
   window.__REACT_DEVTOOLS_GLOBAL_HOOK__=hook;
 });
 await page.clock.install({time:new Date('2026-12-12T12:00:50Z')});
 const post=async(path,data)=>{const r=await page.request.post(base+path,{data});assert.ok(r.ok(),await r.text());return r.json();};
 const get=async(path)=>{const r=await page.request.get(base+path);assert.ok(r.ok(),await r.text());return r.json();};
 const cmd=(action,data)=>post('/api/command',{commandId:randomUUID(),action,data});
 await post('/api/auth/setup',{name:'Operador E2E',username:'admin',password:'senha-forte-123'});
 await cmd('product.save',{id:'arroz',code:'100',eans:['4006381333931'],name:'Arroz Teste',detail:'1 kg',category:'mercearia',price:1000,cost:500,unit:'un',minStock:1000,active:true});
 await cmd('stock.receive',{sku:'arroz',qty:10000,unitCost:500});
 await cmd('product.save',{id:'feijao',code:'101',eans:[],name:'Feijão Teste',detail:'',category:'mercearia',price:500,cost:200,unit:'un',minStock:0,active:true});
 await cmd('cash.open',{opening:10000});
 await page.goto(base+'/');await page.locator('#ean').waitFor();await page.getByText('Arroz Teste',{exact:true}).first().waitFor();
 await page.waitForTimeout(350);
 assert.ok(await page.evaluate(()=>window.cashRenderCommits)>0,'instrumentação deve observar os commits iniciais');
 await page.evaluate(()=>{window.cashRenderCommits=0;});
 await page.locator('#busca').fill('Arroz');await page.getByText('Arroz Teste',{exact:true}).first().waitFor();await page.waitForTimeout(100);
 await page.locator('#busca').fill('');await page.locator('#ean').fill('123');await page.locator('#ean').fill('');await page.waitForTimeout(100);
 assert.equal(await page.evaluate(()=>window.cashRenderCommits),0,'digitação no catálogo e leitor não deve renderizar o caixa inteiro');
 const typingCommits=await page.evaluate(()=>window.cashRenderCommits);
 await page.evaluate(()=>{window.cashRenderCommits=0;});
 await page.clock.runFor(15000);
 assert.equal(await page.evaluate(()=>window.cashRenderCommits),0,'relógio sem mudança de promoções não deve renderizar o caixa inteiro');
 const clockCommits=await page.evaluate(()=>window.cashRenderCommits);
 await page.getByRole('button',{name:'Adicionar Arroz Teste'}).click();await page.getByRole('button',{name:'Adicionar Feijão Teste'}).click();await page.locator('.item').nth(1).waitFor();
 assert.ok(await page.evaluate(()=>window.cartRowCommits.arroz>0&&window.cartRowCommits.feijao>0&&window.catalogCommits>0),'instrumentação precisa identificar linhas e catálogo');
 await page.evaluate(()=>{window.catalogCommits=0;window.cartRowCommits={};});
 await page.getByRole('button',{name:'Aumentar Arroz Teste'}).click();await page.waitForTimeout(100);
 const isolated=await page.evaluate(()=>({catalog:window.catalogCommits,rows:window.cartRowCommits}));assert.equal(isolated.catalog,0);assert.equal(isolated.rows.arroz,1);assert.equal(isolated.rows.feijao??0,0);
 await page.getByRole('button',{name:'Remover Arroz Teste'}).click();await page.getByRole('button',{name:'Remover Feijão Teste'}).click();
 console.log('P12_RENDER '+JSON.stringify({typingCommits,clockCommits,...isolated}));

 await page.getByRole('button',{name:'Favoritar Arroz Teste'}).click();await page.getByRole('button',{name:'Favoritos',exact:true}).click();await page.getByRole('button',{name:'Adicionar Arroz Teste'}).click();await page.getByRole('button',{name:'Desfazer último item'}).click();assert.match(await page.getByTestId('total').textContent(),/0,00/);
 await page.getByRole('button',{name:'Favoritos',exact:true}).click();
 await page.locator('#ean').fill('4006381333931');await page.locator('#ean').press('Enter');
 await page.locator('#ean').fill('4006381333931');await page.locator('#ean').press('Enter');
 await page.keyboard.press('F10');await page.getByTestId('confirmar-pagamento').waitFor();
 await page.locator('#recebido').fill('20,00');await page.locator('#recebido').focus();await page.keyboard.press('End');await page.keyboard.press('Backspace');await page.keyboard.type('0');assert.equal(await page.locator('#recebido').evaluate(e=>document.activeElement===e),true);
 mkdirSync('artifacts',{recursive:true});await page.screenshot({path:'artifacts/checkout.png'});
 let committed=false;
 await page.route('**/api/command',async route=>{const d=route.request().postDataJSON();if(d.action==='sale.finalize'){const res=await route.fetch();assert.ok(res.ok(),await res.text());committed=true;await route.abort('failed');}else await route.continue();});
 await page.getByTestId('confirmar-pagamento').click();
 for(let i=0;i<50&&!committed;i++)await new Promise(r=>setTimeout(r,100));
 assert.ok(committed,'venda deve ter sido gravada antes da resposta perdida');
 await page.unroute('**/api/command');await page.reload();
 await page.getByText('Venda recuperada do servidor; não é necessário cobrar novamente.').waitFor();
 const last=await get('/api/sales/last');assert.equal(last.sale.number,1);assert.equal(last.sale.total,2000);assert.equal(last.nextNumber,2);
 assert.equal((await get('/api/stock?sku=arroz')).qty,8000);
 await page.goto(base+'/#/gestao/vendas');await page.getByLabel('Número da venda').fill('1');await page.getByRole('button',{name:'Consultar',exact:true}).click();
 await page.getByLabel('Arroz Teste 1 kg · quantidade a devolver').fill('1');
 await page.getByRole('checkbox',{name:'Repor estoque'}).check();
 await page.getByRole('button',{name:'Calcular devolução'}).click();
 await page.getByRole('button',{name:'Confirmar devolução'}).waitFor();
 await page.getByLabel('Motivo',{exact:true}).first().fill('Devolução E2E');
 await page.getByRole('checkbox',{name:'Conferi os valores e efetuei o estorno externo, quando aplicável'}).check();
 await page.getByRole('button',{name:'Confirmar devolução'}).click();
 await page.getByRole('status').filter({hasText:'Operação concluída'}).waitFor();
 assert.equal((await get('/api/stock?sku=arroz')).qty,9000);
 assert.equal((await get('/api/sales/by-number?number=1')).sale.returns[0].amount,1000);
 await page.goto(base+'/#/gestao/produtos');await page.getByRole('heading',{name:'Etiquetas de preço / prateleira'}).waitFor();
 await page.getByRole('button',{name:'Novo produto',exact:true}).click();await page.getByRole('dialog',{name:'Novo produto'}).waitFor();await page.getByLabel('Nome',{exact:true}).fill('Produto de teste');await page.keyboard.press('Escape');await page.getByRole('dialog',{name:'Novo produto'}).waitFor({state:'hidden'});
 await page.locator('section').filter({has:page.getByRole('heading',{name:'Etiquetas de preço / prateleira'})}).last().getByRole('combobox').selectOption('arroz');
 await page.getByRole('img',{name:'Código de barras 4006381333931'}).waitFor();
 mkdirSync('artifacts',{recursive:true});await page.screenshot({path:'artifacts/etiquetas.png'});
 await page.goto(base+'/#/gestao/backups');await page.getByRole('button',{name:'Criar backup agora'}).click();await page.getByText('Backup criado e verificado.').waitFor();await page.getByRole('button',{name:'Verificar e restaurar'}).first().click();await page.getByRole('dialog',{name:'Restaurar backup'}).waitFor();assert.equal(await page.getByRole('button',{name:'Restaurar banco'}).isDisabled(),true);await page.screenshot({path:'artifacts/backup.png'});await page.getByRole('button',{name:'Voltar',exact:true}).click();
 // Backup protegido e diagnóstico em telas reais, sem modificar o banco.
 await page.getByLabel('Proteger novo backup manual por senha').check();
 await page.getByLabel('Senha (mínimo 12 caracteres)').fill('senha-backup-e2e-2026');
 await page.getByRole('button',{name:'Criar backup agora'}).click();
 await page.getByText('Backup criado e verificado.').waitFor();
 await page.getByRole('row').filter({hasText:'Protegido'}).first().getByRole('button',{name:'Verificar e restaurar'}).click();
 await page.getByLabel('Senha do backup').fill('senha-incorreta-2026');
 await page.getByRole('button',{name:'Conferir integridade'}).click();
 await page.getByRole('dialog',{name:'Conferir backup'}).getByRole('alert').waitFor();
 await page.getByLabel('Senha do backup').fill('senha-backup-e2e-2026');
 await page.getByRole('button',{name:'Conferir integridade'}).click();
 await page.getByRole('dialog',{name:'Restaurar backup'}).waitFor();
 await page.screenshot({path:'artifacts/backup-protegido.png'});
 await page.getByRole('button',{name:'Voltar',exact:true}).click();
 await page.goto(base+'/#/gestao/diagnostico');await page.getByText('SQLite: integridade OK').waitFor();await page.screenshot({path:'artifacts/diagnostico.png'});
 await page.goto(base+'/#/gestao/monitor');await page.getByRole('heading',{name:'Giro, demanda e ruptura'}).waitFor();await page.screenshot({path:'artifacts/alertas.png'});
 await page.goto(base+'/#/gestao/promocoes');await page.getByLabel('Tipo',{exact:true}).selectOption('kit');await page.getByLabel('Nome da promoção').fill('Combo teste');await page.getByLabel('Produto 1',{exact:true}).selectOption('arroz');await page.getByLabel('Produto 2',{exact:true}).selectOption('feijao');await page.getByLabel('Preço promocional (R$)').fill('15');await page.getByRole('button',{name:'Salvar',exact:true}).click();await page.getByText('Combo teste',{exact:true}).waitFor();await page.screenshot({path:'artifacts/combo.png'});
 // Inspeção automatizada de todas as páginas de gestão no build real.
 await cmd('customer.save',{id:'audit-client',name:'Cliente auditoria',cpf:'',phone:'',addresses:[],creditLimit:0,active:true});
 await cmd('finance.bankSave',{id:'audit-bank',name:'Conta de auditoria',opening:50000});
 await cmd('finance.accountCreate',{kind:'pagar',category:'operacional',name:'Energia elétrica',amount:12800,due:new Date().toISOString().slice(0,10)});
 const tabs=[['painel','Painel'],['contas','Contas'],['conciliacao','Conciliação'],['dre','DRE'],['relatorios','Relatórios'],['licenca','Licença'],['vendas','Vendas / estorno'],['produtos','Produtos'],['estoque','Estoque'],['clientes','Clientes'],['compras','Compras'],['promocoes','Promoções'],['sugestao','Sugestão de compras'],['comissoes','Comissões'],['assistente','Assistente'],['dispositivos','Rede e dispositivos'],['configuracoes','Configurações'],['backups','Backup e restauração'],['diagnostico','Diagnóstico'],['monitor','Alertas e fechamento']];
 const uiAudit=[];
 for(const [width,height] of [[1440,900],[1024,640]]){
  await page.setViewportSize({width,height});
  for(const [tab,title] of tabs){
   await page.goto(base+'/#/gestao/'+tab);
   await page.getByRole('heading',{level:1,name:title,exact:true}).waitFor();
   await page.waitForLoadState('networkidle');
   const check=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,main:!!document.querySelector('main.g-main'),sections:document.querySelectorAll('main section').length}));
   assert.ok(check.main,tab+' deve renderizar o conteúdo de Gestão');
   assert.ok(check.scroll<=check.width+2,tab+' ultrapassou largura da janela');
   uiAudit.push({tab,width,height,...check});
   await page.screenshot({path:'artifacts/gestao-'+width+'-'+tab+'.png'});
  }
 }
 writeFileSync('artifacts/ui-audit.json',JSON.stringify(uiAudit,null,2));
 console.log('UI_AUDIT '+JSON.stringify({views:tabs.length,checks:uiAudit.length,viewportSizes:[1440,1024]}));
 assert.deepEqual(errors,[],'nenhum erro de execução no browser');
 console.log('E2E: venda, resposta perdida, recuperação, devolução e etiqueta OK');
}finally{await browser?.close();server.kill();await new Promise(r=>setTimeout(r,300));rmSync(dir,{recursive:true,force:true});}
