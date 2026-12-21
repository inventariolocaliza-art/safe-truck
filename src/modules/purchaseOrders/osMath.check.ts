/* Regras da OS. Rodar: node src/modules/purchaseOrders/osMath.check.ts */
import assert from 'node:assert/strict';
import { canFinish, finalTotal } from './osMath.ts';

const add = (amount: number, status: 'pending' | 'approved' | 'rejected') => ({
  id: String(amount), description: '', justification: '', amount, status,
  requestedBy: '', requestedAt: '', decidedBy: null, decidedAt: null, decisionNote: null,
});

assert.equal(finalTotal({ total: 1000 }), 1000); // pedido antigo, sem adicionais
assert.equal(finalTotal({ total: 1000, additionals: [add(150.1, 'approved'), add(99, 'rejected'), add(50, 'pending')] }), 1150.1);
assert.equal(canFinish({ status: 'in_progress', additionals: [add(10, 'approved')] }), true);
assert.equal(canFinish({ status: 'in_progress', additionals: [add(10, 'pending')] }), false);
assert.equal(canFinish({ status: 'open' }), false);
console.log('osMath ok');
