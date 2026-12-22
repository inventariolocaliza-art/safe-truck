import { DEMO_ENABLED } from '@/lib/demoAuth';
import { db, must, profileNames, type Row } from '@/lib/db';
import { quotesService } from '@/modules/quotes/services/quotesService';
import { billOrderDemo, financialService } from '@/modules/financial/services/financialService';
import { lineTotals, quoteTotals, round2 } from '@/modules/quotes/quoteMath';
import type { PurchaseOrder, PurchaseOrderEvent } from '@/modules/purchaseOrders/types';
import { canFinish, finalTotal, pendingAdditionals } from '@/modules/purchaseOrders/osMath';

/**
 * Modo demonstração: OS no localStorage. Conectado: tabelas das migrações 0005 e 0019; toda escrita
 * passa por funções do banco (generate_purchase_order, os_*), que conferem status e permissão.
 */

interface Store {
  seq: number;
  orders: PurchaseOrder[];
}

const storageKey = (companyId: string) => `elevatruck-demo-purchase-orders:${companyId}`;
const uid = () => crypto.randomUUID();
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const formatOrderNumber = (n: number) => `OS-${String(n).padStart(6, '0')}`;

function load(companyId: string): Store {
  const raw = localStorage.getItem(storageKey(companyId));
  return raw ? (JSON.parse(raw) as Store) : { seq: 0, orders: [] };
}

function persist(companyId: string, store: Store) {
  localStorage.setItem(storageKey(companyId), JSON.stringify(store));
}

const event = (userName: string, action: PurchaseOrderEvent['action'], summary: string, details: string[] = []): PurchaseOrderEvent => ({
  id: uid(),
  at: new Date().toISOString(),
  userName,
  action,
  summary,
  details,
});

/** Pedido ativo (não cancelado) de um orçamento: no máximo um por orçamento. */
const activeFor = (store: Store, quoteId: string) => store.orders.find((o) => o.quoteId === quoteId && o.status !== 'cancelled');

/** Carrega, aplica a mudança e grava: erro dentro de fn não grava nada. */
function mutate(companyId: string, id: string, fn: (o: PurchaseOrder) => void) {
  const store = load(companyId);
  const order = store.orders.find((o) => o.id === id);
  if (!order) throw new Error('OS não encontrada.');
  fn(order);
  persist(companyId, store);
  return order;
}

const localOrders = {
  async listOrders(companyId: string) {
    return [...load(companyId).orders].sort((a, b) => b.number.localeCompare(a.number));
  },

  async getOrder(companyId: string, id: string) {
    const order = load(companyId).orders.find((o) => o.id === id);
    if (!order) throw new Error('OS não encontrada.');
    return order;
  },

  async getActiveByQuote(companyId: string, quoteId: string) {
    return activeFor(load(companyId), quoteId) ?? null;
  },

  async generateFromQuote(companyId: string, companyName: string, quoteId: string, userName: string) {
    const quote = await quotesService.getQuote(companyId, quoteId);
    if (quote.status !== 'approved') throw new Error('Só é possível gerar OS de orçamento aprovado.');
    if (quote.items.length === 0) throw new Error('O orçamento não tem itens.');

    const store = load(companyId);
    const existing = activeFor(store, quoteId);
    if (existing) throw new Error(`Este orçamento já gerou a ${existing.number}.`);

    const totals = quoteTotals(quote.items, quote.globalDiscountPct);
    store.seq += 1;
    const order: PurchaseOrder = {
      id: uid(),
      number: formatOrderNumber(store.seq),
      companyId,
      companyName,
      quoteId: quote.id,
      quoteNumber: quote.number,
      quoteTitle: quote.title,
      customerId: quote.customerId,
      customerName: quote.customerName,
      customerEmail: quote.customerEmail,
      paymentTerms: quote.paymentTerms,
      deliveryTerms: quote.deliveryTerms,
      items: quote.items.map((i) => ({
        id: uid(),
        quoteItemId: i.id,
        kind: i.kind,
        description: i.description,
        unit: i.unit,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        discountPct: i.discountPct,
        total: lineTotals(i).total,
      })),
      gross: totals.gross,
      discounts: round2(totals.itemDiscounts + totals.globalDiscount),
      total: totals.total,
      status: 'open',
      cancelReason: null,
      createdAt: new Date().toISOString(),
      createdBy: userName,
      history: [],
    };
    order.history.push(
      event(userName, 'created', `OS gerada a partir do orçamento ${quote.number}`, [
        `${order.items.length} ${order.items.length === 1 ? 'item' : 'itens'} · Total: ${brl(order.total)}`,
      ]),
    );
    store.orders.push(order);
    persist(companyId, store);
    await quotesService.recordEvent(companyId, quote.id, userName, `${order.number} gerada`, [`Total: ${brl(order.total)}`]);
    return order;
  },

  async deleteOrder(companyId: string, id: string) {
    const { receivableId } = await localOrders.getOrder(companyId, id);
    const rec = receivableId ? (await financialService.listEntries(companyId)).find((e) => e.id === receivableId) : undefined;
    if (rec?.status === 'paid') throw new Error('A cobrança desta OS já foi recebida; estorne o recebimento no Financeiro antes.');
    if (rec?.status === 'open') await financialService.cancelEntry(companyId, rec.id, 'Sistema', 'OS apagada');
    const store = load(companyId);
    store.orders = store.orders.filter((o) => o.id !== id);
    persist(companyId, store);
  },

  /* ---------- Ciclo da OS: execução, adicionais (2ª aprovação) e finalização ---------- */

  async startExecution(companyId: string, id: string, userName: string) {
    return mutate(companyId, id, (o) => {
      if (o.status !== 'open') throw new Error('Só é possível iniciar uma OS em aberto.');
      o.status = 'in_progress';
      o.startedAt = new Date().toISOString();
      o.history.push(event(userName, 'started', 'Serviço em execução'));
    });
  },

  async addNote(companyId: string, id: string, text: string, userName: string) {
    if (!text.trim()) throw new Error('Escreva o apontamento.');
    return mutate(companyId, id, (o) => {
      if (o.status !== 'in_progress') throw new Error('Apontamentos só com o serviço em execução.');
      (o.notes ??= []).push({ id: uid(), at: new Date().toISOString(), userName, text: text.trim() });
      o.history.push(event(userName, 'note', 'Apontamento registrado', [text.trim()]));
    });
  },

  async requestAdditional(companyId: string, id: string, input: { description: string; justification: string; amount: number }, userName: string) {
    const description = input.description.trim();
    const justification = input.justification.trim();
    if (!description) throw new Error('Descreva o adicional.');
    if (justification.length < 3) throw new Error('Informe a justificativa do adicional.');
    if (!Number.isFinite(input.amount) || input.amount <= 0) throw new Error('Informe o valor do adicional.');
    return mutate(companyId, id, (o) => {
      if (o.status !== 'in_progress') throw new Error('Adicionais só com o serviço em execução.');
      (o.additionals ??= []).push({
        id: uid(), description, justification, amount: Math.round(input.amount * 100) / 100, status: 'pending',
        requestedBy: userName, requestedAt: new Date().toISOString(), decidedBy: null, decidedAt: null, decisionNote: null,
      });
      o.history.push(event(userName, 'additional', 'Adicional enviado para 2ª aprovação', [`${description}: ${brl(input.amount)}`, justification]));
    });
  },

  async decideAdditional(companyId: string, id: string, additionalId: string, approve: boolean, note: string, userName: string) {
    if (!approve && note.trim().length < 3) throw new Error('Informe o motivo da reprovação.');
    return mutate(companyId, id, (o) => {
      const a = pendingAdditionals(o).find((x) => x.id === additionalId);
      if (!a) throw new Error('Adicional não encontrado ou já decidido.');
      a.status = approve ? 'approved' : 'rejected';
      a.decidedBy = userName;
      a.decidedAt = new Date().toISOString();
      a.decisionNote = note.trim() || null;
      o.history.push(
        event(userName, 'decision', `Adicional ${approve ? 'aprovado' : 'reprovado'} (2ª aprovação)`, [`${a.description}: ${brl(a.amount)}`, ...(note.trim() ? [note.trim()] : [])]),
      );
    });
  },

  async finish(companyId: string, id: string, finalNotes: string, userName: string) {
    if (finalNotes.trim().length < 3) throw new Error('Informe a nota fiscal e a conferência final.');
    const current = await localOrders.getOrder(companyId, id);
    if (current.status !== 'in_progress') throw new Error('Só é possível finalizar um serviço em execução.');
    if (!canFinish(current)) throw new Error('Há adicionais aguardando a 2ª aprovação.');
    const receivableId = await billOrderDemo(
      companyId,
      { number: current.number, title: current.quoteTitle || current.quoteNumber, customerId: current.customerId, customerName: current.customerName, amount: finalTotal(current) },
      userName,
    );
    return mutate(companyId, id, (o) => {
      o.receivableId = receivableId;
      o.status = 'finished';
      o.finishedAt = new Date().toISOString();
      o.finishedBy = userName;
      o.finalNotes = finalNotes.trim();
      o.history.push(event(userName, 'finished', 'Serviço concluído e OS encerrada', [`Total final: ${brl(finalTotal(o))}`, finalNotes.trim()]));
    });
  },

  async cancelOrder(companyId: string, id: string, reason: string, userName: string) {
    if (reason.trim().length < 3) throw new Error('Informe o motivo do cancelamento.');
    const store = load(companyId);
    const order = store.orders.find((o) => o.id === id);
    if (!order) throw new Error('OS não encontrada.');
    if (order.status === 'cancelled') throw new Error('A OS já está cancelada.');
    if (order.status === 'finished') throw new Error('Serviço concluído não pode ser cancelado.');
    order.status = 'cancelled';
    order.cancelReason = reason.trim();
    order.history.push(event(userName, 'cancelled', 'OS cancelada', [reason.trim()]));
    persist(companyId, store);
    await quotesService.recordEvent(companyId, order.quoteId, userName, `${order.number} cancelada`, [reason.trim()]);
    return order;
  },
};

/* ---------- Banco (Supabase) ---------- */

const ORDER_SELECT = '*, purchase_order_items(*), purchase_order_events(*), purchase_order_notes(*), purchase_order_additionals(*)';

async function toOrders(rows: Row[]): Promise<PurchaseOrder[]> {
  const names = await profileNames(rows.flatMap((r) => ((r.purchase_order_events ?? []) as Row[]).map((e) => e.user_id)));
  const byDate = (key: string) => (a: Row, b: Row) => String(a[key]).localeCompare(String(b[key]));
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    companyId: r.company_id,
    companyName: '',
    quoteId: r.quote_id,
    quoteNumber: r.quote_number,
    quoteTitle: r.quote_title,
    customerId: r.customer_id,
    customerName: r.customer_name,
    customerEmail: r.customer_email ?? '',
    paymentTerms: r.payment_terms,
    deliveryTerms: r.delivery_terms,
    items: ((r.purchase_order_items ?? []) as Row[]).sort((a, b) => a.position - b.position).map((i) => ({
      id: i.id, quoteItemId: i.quote_item_id, kind: i.kind, description: i.description, unit: i.unit,
      quantity: Number(i.quantity), unitPrice: Number(i.unit_price), discountPct: Number(i.discount_pct), total: Number(i.total),
    })),
    gross: Number(r.gross),
    discounts: Number(r.discounts),
    total: Number(r.total),
    status: r.status,
    cancelReason: r.cancel_reason,
    createdAt: r.created_at,
    createdBy: r.created_by_name,
    history: ((r.purchase_order_events ?? []) as Row[]).sort(byDate('created_at')).map((e) => ({
      id: e.id, at: e.created_at, userName: names.get(e.user_id) ?? 'Usuário', action: e.action, summary: e.summary, details: e.details ?? [],
    })),
    notes: ((r.purchase_order_notes ?? []) as Row[]).sort(byDate('created_at')).map((n) => ({ id: n.id, at: n.created_at, userName: n.user_name, text: n.text })),
    additionals: ((r.purchase_order_additionals ?? []) as Row[]).sort(byDate('requested_at')).map((a) => ({
      id: a.id, description: a.description, justification: a.justification, amount: Number(a.amount), status: a.status,
      requestedBy: a.requested_by_name, requestedAt: a.requested_at, decidedBy: a.decided_by_name, decidedAt: a.decided_at, decisionNote: a.decision_note,
    })),
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    finishedBy: r.finished_by_name,
    finalNotes: r.final_notes,
    receivableId: r.receivable_id ?? null,
  }));
}

const dbOrders: typeof localOrders = {
  async listOrders(companyId) {
    return toOrders(await must(db.from('purchase_orders').select(ORDER_SELECT).eq('company_id', companyId).order('created_at', { ascending: false })));
  },

  async getOrder(companyId, id) {
    const r = await must<Row | null>(db.from('purchase_orders').select(ORDER_SELECT).eq('company_id', companyId).eq('id', id).maybeSingle());
    if (!r) throw new Error('OS não encontrada.');
    return (await toOrders([r]))[0];
  },

  async getActiveByQuote(companyId, quoteId) {
    const r = await must<Row | null>(
      db.from('purchase_orders').select(ORDER_SELECT).eq('company_id', companyId).eq('quote_id', quoteId).neq('status', 'cancelled').maybeSingle(),
    );
    return r ? (await toOrders([r]))[0] : null;
  },

  // Número, duplicidade, itens congelados e histórico: generate_purchase_order (numa transação).
  async generateFromQuote(companyId, _companyName, quoteId) {
    const id = await must<string>(db.rpc('generate_purchase_order', { p_quote_id: quoteId }));
    return dbOrders.getOrder(companyId, id);
  },

  async deleteOrder(_companyId, id) {
    await must(db.rpc('delete_purchase_order', { p_order_id: id }));
  },

  async startExecution(companyId, id) {
    await must(db.rpc('os_start', { p_order_id: id }));
    return dbOrders.getOrder(companyId, id);
  },

  async addNote(companyId, id, text) {
    await must(db.rpc('os_add_note', { p_order_id: id, p_text: text }));
    return dbOrders.getOrder(companyId, id);
  },

  async requestAdditional(companyId, id, input) {
    await must(db.rpc('os_request_additional', { p_order_id: id, p_description: input.description, p_justification: input.justification, p_amount: input.amount }));
    return dbOrders.getOrder(companyId, id);
  },

  async decideAdditional(companyId, id, additionalId, approve, note) {
    await must(db.rpc('os_decide_additional', { p_additional_id: additionalId, p_approve: approve, p_note: note }));
    return dbOrders.getOrder(companyId, id);
  },

  async finish(companyId, id, finalNotes) {
    await must(db.rpc('os_finish', { p_order_id: id, p_final_notes: finalNotes }));
    return dbOrders.getOrder(companyId, id);
  },

  async cancelOrder(companyId, id, reason) {
    await must(db.rpc('cancel_purchase_order', { p_order_id: id, p_reason: reason }));
    return dbOrders.getOrder(companyId, id);
  },
};

export const purchaseOrdersService: typeof localOrders = DEMO_ENABLED ? localOrders : dbOrders;
