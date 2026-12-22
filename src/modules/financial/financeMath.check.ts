/* Teste dos cálculos financeiros. Rodar: node src/modules/financial/financeMath.check.ts */
import assert from 'node:assert/strict';
import { agingBucket, cashFlow, daysLate, displayStatus, expensesByCategory, monthBilling } from './financeMath.ts';
import { toCsv } from '../../utils/exportExcel.ts';

const today = '2026-12-09';

// Vencido só quando aberto e com vencimento antes de hoje
assert.equal(displayStatus({ status: 'open', dueDate: '2026-12-08' }, today), 'overdue');
assert.equal(displayStatus({ status: 'open', dueDate: today }, today), 'open');
assert.equal(displayStatus({ status: 'paid', dueDate: '2026-01-01' }, today), 'paid');

assert.equal(daysLate('2026-11-09', today), 30);
assert.equal(daysLate('2026-12-10', today), 0);
assert.equal(daysLate('2026-03-01', '2026-03-31'), 30); // atravessa horário de verão sem errar
assert.equal(agingBucket(30), '1–30 dias');
assert.equal(agingBucket(31), '31–60 dias');
assert.equal(agingBucket(91), 'Mais de 90 dias');

const base = { dueDate: '2026-12-05', settledAt: null, settledAmount: null } as const;
const entries = [
  // Antes do período: entra no saldo inicial (1000 − 300 = 700)
  { ...base, kind: 'receivable', status: 'paid', amount: 1000, settledAt: '2026-11-20', settledAmount: 1000 },
  { ...base, kind: 'payable', status: 'paid', amount: 300, settledAt: '2026-11-25', settledAmount: 300 },
  // No período: recebido com juros (vale o valor da baixa)
  { ...base, kind: 'receivable', status: 'paid', amount: 500, settledAt: '2026-12-02', settledAmount: 510.5 },
  { ...base, kind: 'payable', status: 'paid', amount: 200.1, settledAt: '2026-12-02', settledAmount: 200.1 },
  // Em aberto: só no previsto
  { ...base, kind: 'payable', status: 'open', amount: 100, dueDate: '2026-12-20' },
  // Cancelado: nunca
  { ...base, kind: 'receivable', status: 'cancelled', amount: 999, dueDate: '2026-12-03' },
] as const;

const real = cashFlow([...entries], '2026-12-01', '2026-12-31', false);
assert.equal(real.opening, 700);
assert.deepEqual(real.rows, [{ date: '2026-12-02', inflow: 510.5, outflow: 200.1, net: 310.4, balance: 1010.4 }]);
assert.equal(real.closing, 1010.4);

const proj = cashFlow([...entries], '2026-12-01', '2026-12-31', true);
assert.equal(proj.rows.length, 2);
assert.equal(proj.closing, 910.4);

const cats = expensesByCategory(
  [
    { kind: 'payable', status: 'paid', amount: 300, dueDate: '2026-12-01', categoryName: 'Frota', settledAmount: 300 },
    { kind: 'payable', status: 'open', amount: 100, dueDate: '2026-12-10', categoryName: 'Frota', settledAmount: null },
    { kind: 'payable', status: 'open', amount: 100, dueDate: '2026-12-10', categoryName: 'Adm', settledAmount: null },
    { kind: 'payable', status: 'cancelled', amount: 999, dueDate: '2026-12-10', categoryName: 'Adm', settledAmount: null },
    { kind: 'receivable', status: 'open', amount: 999, dueDate: '2026-12-10', categoryName: 'Vendas', settledAmount: null },
  ],
  '2026-12-01',
  '2026-12-31',
);
assert.deepEqual(cats, [
  { category: 'Frota', total: 400, paid: 300, open: 100, share: 80 },
  { category: 'Adm', total: 100, paid: 0, open: 100, share: 20 },
]);

// CSV para Excel pt-BR: BOM, ";" , vírgula decimal, aspas escapadas, data dd/mm/aaaa
assert.equal(
  toCsv(['Nome', 'Valor', 'Data'], [['Peças "A"; filtro', 1234.5, '2026-12-09']]),
  '﻿Nome;Valor;Data\r\n"Peças ""A""; filtro";1234,50;09/12/2026',
);

// Faturamento: OS finalizada conta; com nota vinculada não soma duas vezes; cobrança cancelada sai
const os = [{ id: 'os1', receivableId: 'r1' }, { id: 'os2', receivableId: null }];
const rec = { id: 'r1', status: 'open', amount: 1500, issueDate: '2026-12-22' } as const;
const nf = (amount: number, status: 'authorized' | 'cancelled' = 'authorized', purchaseOrderId: string | null = 'os1') => ({ amount, status, purchaseOrderId, issueDate: '2026-12-23' });
assert.equal(monthBilling('2026-12', os, [rec], []), 1500);
assert.equal(monthBilling('2026-11', os, [rec], []), 0);
assert.equal(monthBilling('2026-12', os, [{ ...rec, status: 'paid' }], [nf(1500)]), 1500);
assert.equal(monthBilling('2026-12', os, [rec], [nf(1000)]), 1500); // nota parcial
assert.equal(monthBilling('2026-12', os, [rec], [nf(1500, 'cancelled')]), 1500);
assert.equal(monthBilling('2026-12', os, [rec], [nf(200, 'authorized', null)]), 1700); // nota avulsa
assert.equal(monthBilling('2026-12', os, [{ ...rec, status: 'cancelled' }], []), 0);

console.log('financeMath: todos os testes passaram');
