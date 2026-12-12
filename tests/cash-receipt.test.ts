import {test} from 'node:test';
import assert from 'node:assert/strict';
import {receiptFromServer,receiptPaymentAmounts} from '../src/features/sales/cash-state.ts';
test('cupom recuperado não duplica troco no pagamento em dinheiro e preserva parcelas',()=>{
 const r=receiptFromServer({number:1,customer:null,subtotal:1000,discount:0,total:1000,paid:1500,change:500,createdAt:0,items:[],payments:[{method:'dinheiro',amount:1000},{method:'credito',amount:500,installments:3}]});
 assert.equal(r.payments?.[0].amount,500);assert.equal(r.installments,3);
 assert.deepEqual(receiptPaymentAmounts(r),[{method:'dinheiro',amount:1000},{method:'credito',amount:500}]);
});
