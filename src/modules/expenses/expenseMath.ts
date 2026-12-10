import type { Expense } from './types';

/** Situação exibida: aprovada com título pago vira "Reembolsada". */
export const displayStatus = (e: Pick<Expense, 'status' | 'paidAt'>) => (e.status === 'approved' && e.paidAt ? 'paid' : e.status);

/**
 * Quanto o funcionário já usou do limite no mês da data informada (pendentes + aprovadas; reprovadas não contam).
 * limit 0 = sem limite.
 */
export function monthUsage(expenses: Expense[], userId: string, date: string, limit: number, ignoreId?: string) {
  const month = date.slice(0, 7);
  const used = expenses
    .filter((e) => e.userId === userId && e.id !== ignoreId && e.status !== 'rejected' && e.date.slice(0, 7) === month)
    .reduce((s, e) => s + e.amount, 0);
  const rounded = Math.round(used * 100) / 100;
  return { used: rounded, limit, remaining: limit > 0 ? Math.round((limit - rounded) * 100) / 100 : null };
}

/** A despesa estoura o limite do mês? (considera as anteriores do mesmo funcionário) */
export function exceedsLimit(expenses: Expense[], e: Pick<Expense, 'id' | 'userId' | 'date' | 'amount'>, limit: number) {
  if (limit <= 0) return false;
  return monthUsage(expenses, e.userId, e.date, limit, e.id).used + e.amount > limit + 0.001;
}
