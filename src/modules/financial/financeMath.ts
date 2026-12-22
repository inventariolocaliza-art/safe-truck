import type { DisplayStatus, FinanceEntry, Invoice } from './types.ts';

/* Cálculos puros do financeiro (sem React nem storage). Datas sempre AAAA-MM-DD. Teste: financeMath.check.ts */

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

type Dated = Pick<FinanceEntry, 'status' | 'dueDate'>;

/** Aberta e com vencimento antes de hoje = vencida (não é gravado; muda sozinho com o calendário). */
export const displayStatus = (e: Dated, today: string): DisplayStatus =>
  e.status === 'open' && e.dueDate < today ? 'overdue' : e.status;

export function daysLate(dueDate: string, today: string) {
  const ms = Date.parse(`${today}T12:00:00Z`) - Date.parse(`${dueDate}T12:00:00Z`);
  return Math.max(0, Math.round(ms / 86_400_000));
}

export const inRange = (date: string | null, from: string, to: string) => Boolean(date) && date! >= from && date! <= to;

type Flow = Pick<FinanceEntry, 'kind' | 'status' | 'amount' | 'dueDate' | 'settledAt' | 'settledAmount'>;

export interface CashFlowRow {
  date: string;
  inflow: number;
  outflow: number;
  net: number;
  /** Saldo acumulado desde o início do período (somando o saldo inicial). */
  balance: number;
}

/**
 * Fluxo de caixa por dia. Realizado = baixas (data e valor da baixa). Previsto soma também os títulos
 * em aberto pelo vencimento. opening = saldo realizado antes do período.
 */
export function cashFlow(entries: Flow[], from: string, to: string, includeOpen: boolean) {
  const byDate = new Map<string, { inflow: number; outflow: number }>();
  let opening = 0;
  const add = (date: string, kind: Flow['kind'], value: number) => {
    if (date < from) {
      opening += kind === 'receivable' ? value : -value;
      return;
    }
    if (date > to) return;
    const row = byDate.get(date) ?? { inflow: 0, outflow: 0 };
    if (kind === 'receivable') row.inflow += value;
    else row.outflow += value;
    byDate.set(date, row);
  };
  for (const e of entries) {
    if (e.status === 'paid' && e.settledAt) add(e.settledAt, e.kind, e.settledAmount ?? e.amount);
    // Previsto: só o que vence dentro do período (atrasados antes dele não entram no saldo inicial).
    else if (includeOpen && e.status === 'open' && e.dueDate >= from) add(e.dueDate, e.kind, e.amount);
  }
  let balance = round2(opening);
  const rows: CashFlowRow[] = [...byDate]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, r]) => {
      const net = round2(r.inflow - r.outflow);
      balance = round2(balance + net);
      return { date, inflow: round2(r.inflow), outflow: round2(r.outflow), net, balance };
    });
  return { opening: round2(opening), rows, closing: balance };
}

type BillableOrder = { id: string; receivableId?: string | null };
type LinkedInvoice = Pick<Invoice, 'status' | 'amount' | 'issueDate' | 'purchaseOrderId'>;

/** Quanto da OS ainda não tem nota autorizada (zero se a cobrança não existe ou foi cancelada). */
export function unbilledAmount(order: BillableOrder, entry: Pick<FinanceEntry, 'status' | 'amount'> | undefined, invoices: LinkedInvoice[]) {
  if (!entry || entry.status === 'cancelled') return 0;
  const billed = invoices.filter((i) => i.status === 'authorized' && i.purchaseOrderId === order.id).reduce((s, i) => s + i.amount, 0);
  return Math.max(0, round2(entry.amount - billed));
}

/** Faturamento de um mês (AAAA-MM): notas autorizadas + OS finalizadas, sem somar duas vezes a OS que já tem nota. */
export function monthBilling(
  month: string,
  orders: BillableOrder[],
  entries: Pick<FinanceEntry, 'id' | 'status' | 'amount' | 'issueDate'>[],
  invoices: LinkedInvoice[],
) {
  const byId = new Map(entries.map((e) => [e.id, e]));
  let total = invoices.filter((i) => i.status === 'authorized' && i.issueDate.startsWith(month)).reduce((s, i) => s + i.amount, 0);
  for (const o of orders) {
    const e = byId.get(o.receivableId ?? '');
    if (e?.issueDate.startsWith(month)) total += unbilledAmount(o, e, invoices);
  }
  return round2(total);
}

export interface CategoryRow {
  category: string;
  total: number;
  paid: number;
  open: number;
  share: number;
}

/** Despesas por categoria (competência = vencimento no período; canceladas fora). */
export function expensesByCategory(
  entries: Pick<FinanceEntry, 'kind' | 'status' | 'amount' | 'dueDate' | 'categoryName' | 'settledAmount'>[],
  from: string,
  to: string,
): CategoryRow[] {
  const map = new Map<string, { total: number; paid: number; open: number }>();
  for (const e of entries) {
    if (e.kind !== 'payable' || e.status === 'cancelled' || !inRange(e.dueDate, from, to)) continue;
    const row = map.get(e.categoryName) ?? { total: 0, paid: 0, open: 0 };
    row.total += e.amount;
    if (e.status === 'paid') row.paid += e.amount;
    else row.open += e.amount;
    map.set(e.categoryName, row);
  }
  const grand = [...map.values()].reduce((s, r) => s + r.total, 0);
  return [...map]
    .map(([category, r]) => ({
      category,
      total: round2(r.total),
      paid: round2(r.paid),
      open: round2(r.open),
      share: grand ? round2((r.total / grand) * 100) : 0,
    }))
    .sort((a, b) => b.total - a.total);
}

export const AGING_BUCKETS = ['1–30 dias', '31–60 dias', '61–90 dias', 'Mais de 90 dias'] as const;
export const agingBucket = (days: number) => AGING_BUCKETS[days <= 30 ? 0 : days <= 60 ? 1 : days <= 90 ? 2 : 3];
