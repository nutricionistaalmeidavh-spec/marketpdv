import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executeCommand } from '../../server/commands.ts';
import { cmd, freshDb, makeUser, startServer } from './helpers.ts';

test('sugestão de compras usa o catálogo e estoque reais sem injetar portas de teste', async () => {
  const db = freshDb();
  const admin = makeUser(db, 'admin', 'admin');
  executeCommand(db, admin, cmd('product.save', {id:'leite',code:'100',eans:[],name:'Leite',detail:'1 L',category:'frios',price:500,cost:300,unit:'un',minStock:5000,active:true}));
  const srv = await startServer(db);
  try {
    const c = srv.client();
    await c.post('/api/auth/login', {username:'admin',password:'senha-forte-123'});
    const r = await c.get('/api/compras/sugestao');
    assert.equal(r.status, 200);
    assert.equal(r.body.find((x:any) => x.productId === 'leite')?.sugeridoMilli, 5000);
  } finally { await srv.close(); }
});

test('venda valida catálogo, congela custo e cancelamento devolve saldo',()=>{
  const db=freshDb(),admin=makeUser(db,'admin','admin');
  const run=(a:string,d:unknown)=>executeCommand(db,admin,cmd(a,d)).result as any;
  const p={id:'p',code:'100',eans:[],name:'Leite',detail:'',category:'frios',price:500,cost:300,unit:'un',minStock:0,active:true};
  run('product.save',p);run('stock.receive',{sku:'p',qty:3000,unitCost:250});run('cash.open',{opening:1000});
  const v={items:[{productId:'p',name:'Leite',unitPrice:500,qty:1000}],payments:[{method:'dinheiro',amount:500}]};
  assert.throws(()=>run('sale.finalize',{...v,items:[{...v.items[0],unitPrice:1}]}),/Preço/);
  assert.throws(()=>run('sale.finalize',{...v,items:[{...v.items[0],productId:'x'}]}),/Produto/);
  const sale=run('sale.finalize',v);
  assert.equal(db.prepare('SELECT cost_snapshot FROM sale_items').get()?.cost_snapshot,250);
  run('product.save',{...p,cost:900});
  assert.equal(db.prepare('SELECT cost_snapshot FROM sale_items').get()?.cost_snapshot,250);
  run('sale.cancel',{saleId:sale.id,reason:'Cliente desistiu'});
  assert.equal(db.prepare('SELECT SUM(qty) n FROM stock_moves WHERE sku=?').get('p')?.n,3000);
});
