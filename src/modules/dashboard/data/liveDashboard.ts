import type { DashboardData } from './demoDashboard';
import { quotesService } from '@/modules/quotes/services/quotesService';
import { quoteTotals } from '@/modules/quotes/quoteMath';
import { purchaseOrdersService } from '@/modules/purchaseOrders/services/purchaseOrdersService';
import { purchasesService } from '@/modules/purchases/services/purchasesService';
import { purchaseTotal } from '@/modules/purchases/purchaseMath';
import { inventoryService } from '@/modules/inventory/services/inventoryService';
import { financialService } from '@/modules/financial/services/financialService';
import { fleetService } from '@/modules/fleet/services/fleetService';
import { isCost } from '@/modules/fleet/fleetMath';
import { KIND_LABEL as FLEET_LABEL } from '@/modules/fleet/types';
import { expensesService } from '@/modules/expenses/services/expensesService';
import { CATEGORY_LABEL } from '@/modules/expenses/types';

const ymd = (d: Date) => d.toLocaleDateString('sv-SE');
const month = (iso: string | null | undefined) => (iso ?? '').slice(0, 7);

/** Últimos `count` meses, incluindo o atual: chave AAAA-MM e rótulo "dez/26". */
function months(count: number) {
  const now = new Date();
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - count + 1 + i, 1);
    const label = d.toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }).replace('. de ', '/').replace('.', '');
    return { key: ymd(d).slice(0, 7), label };
  });
}

function byLabel<T>(rows: T[], label: (r: T) => string, value: (r: T) => number) {
  const map = new Map<string, number>();
  for (const r of rows) map.set(label(r), (map.get(label(r)) ?? 0) + value(r));
  return [...map].map(([l, v]) => ({ label: l, value: v })).filter((r) => r.value > 0);
}

const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

/** Indicadores calculados com os dados reais de cada módulo da empresa. */
export async function getLiveDashboardData(companyId: string): Promise<DashboardData> {
  const [quotes, orders, purchases, products, entries, invoices, records, expenses] = await Promise.all([
    quotesService.listQuotes(companyId),
    purchaseOrdersService.listOrders(companyId),
    purchasesService.listPurchases(companyId),
    inventoryService.listProducts(companyId),
    financialService.listEntries(companyId),
    financialService.listInvoices(companyId),
    fleetService.listRecords(companyId),
    expensesService.list(companyId),
  ]);

  const today = ymd(new Date());
  const in7 = ymd(new Date(Date.now() + 7 * 86_400_000));
  const ago90 = ymd(new Date(Date.now() - 90 * 86_400_000));
  const m12 = months(12);
  const m6 = m12.slice(-6);
  const thisMonth = m12[11].key;
  const lastMonth = m12[10].key;

  const open = entries.filter((e) => e.status === 'open');
  const receivable = open.filter((e) => e.kind === 'receivable');
  const payable = open.filter((e) => e.kind === 'payable');
  const paid = entries.filter((e) => e.status === 'paid');
  const billed = invoices.filter((i) => i.status === 'authorized');

  const inProgress = quotes.filter((q) => q.status === 'draft' || q.status === 'sent');
  const decided = quotes.filter((q) => q.decidedAt && q.decidedAt.slice(0, 10) >= ago90);
  const bought = purchases.filter((p) => p.status !== 'draft' && p.status !== 'cancelled');
  const boughtIn = (m: string) => bought.filter((p) => month(p.approvedAt ?? p.createdAt) === m);
  const openOrders = orders.filter((o) => o.status === 'open' || o.status === 'in_progress');
  const active = products.filter((p) => p.isActive);
  const monthExpenses = expenses.filter((e) => e.status !== 'rejected' && month(e.date) === thisMonth);
  const pendingExpenses = expenses.filter((e) => e.status === 'pending');

  return {
    quotes: {
      inProgress: inProgress.length,
      inProgressValue: sum(inProgress.map((q) => quoteTotals(q.items, q.globalDiscountPct).total)),
      approved: decided.filter((q) => q.status === 'approved').length,
      rejected: decided.filter((q) => q.status === 'rejected').length,
    },
    purchaseOrdersOpen: { count: openOrders.length, value: sum(openOrders.map((o) => o.total)) },
    purchasesMonth: {
      value: sum(boughtIn(thisMonth).map((p) => purchaseTotal(p.items))),
      invoices: boughtIn(thisMonth).length,
      previousValue: sum(boughtIn(lastMonth).map((p) => purchaseTotal(p.items))),
    },
    monthlyBilling: m12.map((m) => ({
      month: m.label,
      value: sum(billed.filter((i) => month(i.issueDate) === m.key).map((i) => i.amount)),
    })),
    receivables: {
      total: sum(receivable.map((e) => e.amount)),
      overdue: sum(receivable.filter((e) => e.dueDate < today).map((e) => e.amount)),
    },
    payables: {
      total: sum(payable.map((e) => e.amount)),
      dueIn7Days: sum(payable.filter((e) => e.dueDate <= in7).map((e) => e.amount)),
    },
    cashFlow: m6.map((m) => {
      const inMonth = paid.filter((e) => month(e.settledAt) === m.key);
      const total = (kind: string) => sum(inMonth.filter((e) => e.kind === kind).map((e) => e.settledAmount ?? e.amount));
      return { month: m.label, inflow: total('receivable'), outflow: total('payable') };
    }),
    inventory: { value: sum(active.map((p) => Math.max(p.balance, 0) * p.unitCost)), items: active.length },
    lowStock: active
      .filter((p) => p.minStock > 0 && p.balance < p.minStock)
      .sort((a, b) => a.balance / a.minStock - b.balance / b.minStock)
      .slice(0, 6)
      .map((p) => ({ name: p.name, unit: p.unit, current: p.balance, minimum: p.minStock })),
    fleetCosts: byLabel(
      records.filter((r) => isCost(r) && month(r.date) === thisMonth),
      (r) => FLEET_LABEL[r.kind],
      (r) => r.amount,
    ),
    employeeExpenses: byLabel(monthExpenses, (e) => CATEGORY_LABEL[e.category], (e) => e.amount),
    pendingExpenseApprovals: { count: pendingExpenses.length, value: sum(pendingExpenses.map((e) => e.amount)) },
  };
}
