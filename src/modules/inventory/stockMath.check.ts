/* Teste das regras de estoque. Rodar: node src/modules/inventory/stockMath.check.ts */
import assert from 'node:assert/strict';
import { movementDelta, stockLevel, validateQuantity } from './stockMath.ts';

// Variação de saldo
assert.equal(movementDelta('in', 10, 5), 5);
assert.equal(movementDelta('out', 10, 2.5), -2.5);
assert.equal(movementDelta('adjust', 10, 7), -3); // contou 7, tinha 10
assert.equal(movementDelta('adjust', 10, 12), 2);
assert.equal(movementDelta('out', 1, 0.1 + 0.2), -0.3);

// Validação
assert.equal(validateQuantity('in', 0, 0), 'A quantidade deve ser maior que zero.');
assert.equal(validateQuantity('in', 0, -1), 'A quantidade deve ser maior que zero.');
assert.equal(validateQuantity('in', 0, NaN), 'Informe uma quantidade válida.');
assert.equal(validateQuantity('out', 5, 5), null); // pode zerar
assert.match(validateQuantity('out', 5, 5.001) ?? '', /Saldo insuficiente/);
assert.equal(validateQuantity('out', 5, 6, true), null); // empresa que permite saldo negativo
assert.equal(validateQuantity('adjust', 5, 0), null); // ajuste para zero é válido
assert.match(validateQuantity('adjust', 5, 5) ?? '', /igual ao saldo/);
assert.match(validateQuantity('adjust', 5, -1) ?? '', /negativa/);

// Situação
assert.equal(stockLevel(0, 10), 'zero');
assert.equal(stockLevel(-1, 0), 'zero');
assert.equal(stockLevel(9, 10), 'low');
assert.equal(stockLevel(10, 10), 'ok');
assert.equal(stockLevel(3, 0), 'ok');

console.log('stockMath: todos os testes passaram');
