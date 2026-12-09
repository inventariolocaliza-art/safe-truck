/* Teste dos cálculos de compra. Rodar: node src/modules/purchases/purchaseMath.check.ts */
import assert from 'node:assert/strict';
import { purchaseTotal, statusAfterReceipt, stockCheck } from './purchaseMath.ts';

// Saldo 10, reservado 4 → disponível 6; precisa 8 e mínimo 5 → sugere 8 + 5 − 6 = 7
assert.deepEqual(stockCheck({ onHand: 10, reserved: 4, minStock: 5 }, 8), { available: 6, reserved: 4, needed: 8, suggested: 7 });

// Estoque cobre tudo → não sugere compra
assert.equal(stockCheck({ onHand: 50, reserved: 0, minStock: 10 }, 5).suggested, 0);

// Reserva maior que o saldo → disponível negativo entra na conta
assert.deepEqual(stockCheck({ onHand: 2, reserved: 5, minStock: 0 }, 1), { available: -3, reserved: 5, needed: 1, suggested: 4 });

// Fracionado arredonda para cima, sem erro de ponto flutuante
assert.equal(stockCheck({ onHand: 0.1, reserved: 0, minStock: 0 }, 3.1).suggested, 3);
assert.equal(stockCheck({ onHand: 0, reserved: 0, minStock: 0 }, 2.5).suggested, 3);

// Total: 3 × 12,50 + 2 × 0,10 = 37,70
assert.equal(purchaseTotal([{ quantity: 3, unitCost: 12.5 }, { quantity: 2, unitCost: 0.1 }]), 37.7);
assert.equal(purchaseTotal([]), 0);

assert.equal(statusAfterReceipt([{ quantity: 5, receivedQty: 5 }, { quantity: 2, receivedQty: 2 }]), 'received');
assert.equal(statusAfterReceipt([{ quantity: 5, receivedQty: 3 }, { quantity: 2, receivedQty: 2 }]), 'partial');

console.log('purchaseMath: todos os testes passaram');
