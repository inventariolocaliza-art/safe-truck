/* Teste dos cálculos de orçamento. Rodar: node src/modules/quotes/quoteMath.check.ts */
import assert from 'node:assert/strict';
import { lineTotals, nextCatalogCode, parseDecimal, priceMarginPct, quoteTotals, round2 } from './quoteMath.ts';

// Número digitado: ponto de milhar sem vírgula ("1.500" é mil e quinhentos, não 1,5)
assert.equal(parseDecimal('1.500'), 1500);
assert.equal(parseDecimal('12.000.000'), 12000000);
assert.equal(parseDecimal('1.234,56'), 1234.56);
assert.equal(parseDecimal('1500'), 1500);
assert.equal(parseDecimal('1,5'), 1.5);
assert.equal(parseDecimal('12.5'), 12.5);
assert.equal(parseDecimal('0.25'), 0.25);

// Código automático do catálogo
assert.equal(nextCatalogCode([], 'product'), 'PC0001');
assert.equal(nextCatalogCode(['PC0001', 'PC0009', 'SV0003', 'FILTRO-01'], 'product'), 'PC0010');
assert.equal(nextCatalogCode(['PC0001', 'sv0003'], 'service'), 'SV0004');
assert.equal(nextCatalogCode(['PC9999'], 'product'), 'PC10000');

assert.equal(round2(0.1 + 0.2), 0.3);
assert.equal(round2(1.005), 1.01);

// Item: 3 x R$ 100, desconto 10%, custo R$ 60
const line = lineTotals({ quantity: 3, unitPrice: 100, unitCost: 60, discountPct: 10 });
assert.deepEqual(
  { gross: line.gross, discount: line.discount, total: line.total, cost: line.cost, margin: line.margin },
  { gross: 300, discount: 30, total: 270, cost: 180, margin: 90 },
);
assert.equal(round2(line.marginPct), 33.33);

// Desconto fora da faixa é limitado a 0–100
assert.equal(lineTotals({ quantity: 1, unitPrice: 50, unitCost: 0, discountPct: 150 }).total, 0);
assert.equal(lineTotals({ quantity: 1, unitPrice: 50, unitCost: 0, discountPct: -5 }).total, 50);

// Orçamento: 270 + 2 x 49,90 = 369,80; desconto geral 5% = 18,49; total 351,31
const t = quoteTotals(
  [
    { quantity: 3, unitPrice: 100, unitCost: 60, discountPct: 10 },
    { quantity: 2, unitPrice: 49.9, unitCost: 20, discountPct: 0 },
  ],
  5,
);
assert.equal(t.gross, 399.8);
assert.equal(t.itemDiscounts, 30);
assert.equal(t.subtotal, 369.8);
assert.equal(t.globalDiscount, 18.49);
assert.equal(t.total, 351.31);
assert.equal(t.cost, 220);
assert.equal(t.margin, 131.31);
assert.equal(round2(t.marginPct), 37.38);

// Orçamento vazio não divide por zero
assert.equal(quoteTotals([], 10).marginPct, 0);
assert.equal(priceMarginPct(80, 100), 20);
assert.equal(priceMarginPct(10, 0), 0);

console.log('quoteMath: todos os testes passaram');
