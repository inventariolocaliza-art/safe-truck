import { quotesService } from '@/modules/quotes/services/quotesService';
import { lineTotals, quoteTotals, round2 } from '@/modules/quotes/quoteMath';
import type { PurchaseOrder, PurchaseOrderEvent } from '@/modules/purchaseOrders/types';
import { canFinish, finalTotal, pendingAdditionals } from '@/modules/purchaseOrders/osMath';

/**
 * shortcut: dados guardados no localStorage do navegador (por empresa) enquanto o banco não está
 * conectado. Ao conectar o Supabase, trocar o corpo destas funções pelas tabelas da migração
 * 0005_purchase_orders.sql (lá a numeração e o bloqueio de duplicidade são feitos no banco).
 */

interface Store {
  seq: number;
  orders: PurchaseOrder[];
}

const storageKey = (companyId: string) => `elevatruck-demo-purchase-orders:${companyId}`;
const uid = () => crypto.randomUUID();
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const formatOrderNumber = (n: number) => `PED-${String(n).padStart(6, '0')}`;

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
  if (!order) throw new Error('Pedido não encontrado.');
  fn(order);
  persist(companyId, store);
  return order;
}

export const purchaseOrdersService = {
  async listOrders(companyId: string) {
    return [...load(companyId).orders].sort((a, b) => b.number.localeCompare(a.number));
  },

  async getOrder(companyId: string, id: string) {
    const order = load(companyId).orders.find((o) => o.id === id);
    if (!order) throw new Error('Pedido não encontrado.');
    return order;
  },

  async getActiveByQuote(companyId: string, quoteId: string) {
    return activeFor(load(companyId), quoteId) ?? null;
  },

  async generateFromQuote(companyId: string, companyName: string, quoteId: string, userName: string) {
    const quote = await quotesService.getQuote(companyId, quoteId);
    if (quote.status !== 'approved') throw new Error('Só é possível gerar pedido de orçamento aprovado.');
    if (quote.items.length === 0) throw new Error('O orçamento não tem itens.');

    const store = load(companyId);
    const existing = activeFor(store, quoteId);
    if (existing) throw new Error(`Este orçamento já gerou o pedido ${existing.number}.`);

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
      event(userName, 'created', `Pedido gerado a partir do orçamento ${quote.number}`, [
        `${order.items.length} ${order.items.length === 1 ? 'item' : 'itens'} · Total: ${brl(order.total)}`,
      ]),
    );
    store.orders.push(order);
    persist(companyId, store);
    await quotesService.recordEvent(companyId, quote.id, userName, `Pedido de compra ${order.number} gerado`, [`Total: ${brl(order.total)}`]);
    return order;
  },

  async deleteOrder(companyId: string, id: string) {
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
    return mutate(companyId, id, (o) => {
      if (o.status !== 'in_progress') throw new Error('Só é possível finalizar um serviço em execução.');
      if (!canFinish(o)) throw new Error('Há adicionais aguardando a 2ª aprovação.');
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
    if (!order) throw new Error('Pedido não encontrado.');
    if (order.status === 'cancelled') throw new Error('O pedido já está cancelado.');
    if (order.status === 'finished') throw new Error('Serviço concluído não pode ser cancelado.');
    order.status = 'cancelled';
    order.cancelReason = reason.trim();
    order.history.push(event(userName, 'cancelled', 'Pedido cancelado', [reason.trim()]));
    persist(companyId, store);
    await quotesService.recordEvent(companyId, order.quoteId, userName, `Pedido de compra ${order.number} cancelado`, [reason.trim()]);
    return order;
  },
};
