// Rodar: node src/modules/expenses/expenseMath.check.ts
import assert from 'node:assert/strict';
import { displayStatus, exceedsLimit, monthUsage } from './expenseMath.ts';
import type { Expense } from './types.ts';

const e = (id: string, userId: string, date: string, amount: number, status: Expense['status'] = 'pending', paidAt: string | null = null) =>
  ({ id, userId, date, amount, status, paidAt }) as Expense;

const list = [
  e('1', 'ana', '2026-12-02', 100),
  e('2', 'ana', '2026-12-05', 250.5, 'approved'),
  e('3', 'ana', '2026-12-06', 999, 'rejected'), // reprovada não conta
  e('4', 'ana', '2026-11-30', 400), // outro mês
  e('5', 'bob', '2026-12-03', 700), // outro funcionário
];

assert.deepEqual(monthUsage(list, 'ana', '2026-12-20', 500), { used: 350.5, limit: 500, remaining: 149.5 });
assert.equal(monthUsage(list, 'ana', '2026-12-20', 0).remaining, null);
assert.equal(monthUsage(list, 'ana', '2026-12-20', 500, '2').used, 100); // edição ignora a própria

assert.equal(exceedsLimit(list, { id: 'n', userId: 'ana', date: '2026-12-20', amount: 149.5 }, 500), false); // exatamente no limite
assert.equal(exceedsLimit(list, { id: 'n', userId: 'ana', date: '2026-12-20', amount: 149.51 }, 500), true);
assert.equal(exceedsLimit(list, { id: 'n', userId: 'ana', date: '2026-12-20', amount: 99999 }, 0), false); // sem limite
assert.equal(exceedsLimit(list, list[1], 300), true); // a aprovada de 250,50 + 100 pendente > 300

assert.equal(displayStatus({ status: 'approved', paidAt: '2026-12-08' }), 'paid');
assert.equal(displayStatus({ status: 'approved', paidAt: null }), 'approved');
assert.equal(displayStatus({ status: 'rejected', paidAt: null }), 'rejected');

console.log('expenseMath: ok');
