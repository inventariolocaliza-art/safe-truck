import { DEMO_ENABLED } from '@/lib/demoAuth';
import { db, must, profileNames, type Row } from '@/lib/db';
import { round2 } from '@/modules/quotes/quoteMath';
import { quotesService } from '@/modules/quotes/services/quotesService';
import { inventoryService, localToday } from '@/modules/inventory/services/inventoryService';
import { purchaseTotal, statusAfterReceipt, stockCheck } from '@/modules/purchases/purchaseMath';
import {
  PURCHASE_STATUS_LABEL,
  PURCHASE_TRANSITIONS,
  type Purchase,
  type PurchaseDraft,
  type PurchaseHistoryEntry,
  type PurchaseOrderRef,
  type PurchaseStatus,
  type StockBalance,
} from '@/modules/purchases/types';

/**
 * Modo demonstração: compras no localStorage. Conectado: tabelas da migração 0011_purchases.sql, com
 * numeração, transições e recebimento (RPC receive_purchase, atômica) validados no banco.
 */

interface Store {
  seq: number;
  purchases: Purchase[];
}

const storageKey = (companyId: string) => `elevatruck-demo-purchases:${companyId}`;
const uid = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const qty = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const formatNumber = (n: number) => `CMP-${String(n).padStart(6, '0')}`;
const EMPTY_STOCK: StockBalance = { onHand: 0, reserved: 0, minStock: 0 };

async function load(companyId: string): Promise<Store> {
  const raw = localStorage.getItem(storageKey(companyId));
  return raw ? (JSON.parse(raw) as Store) : { seq: 0, purchases: [] };
}

/** Produtos de cada orçamento aprovado (pedido), somados por código; serviços não entram. */
async function approvedOrders(companyId: string) {
  const [quotes, catalog, products] = await Promise.all([
    quotesService.listQuotes(companyId),
    quotesService.listCatalog(companyId),
    inventoryService.listProducts(companyId),
  ]);
  const codeOf = new Map(catalog.map((c) => [c.id, c.code]));
  const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  // Itens avulsos (ex.: importados do PDF da Localiza) não têm vínculo com o catálogo: casa pelo nome no Estoque.
  const codeByName = new Map(products.filter((p) => p.isActive).map((p) => [norm(p.name), p.code]));
  return quotes
    .filter((q) => q.status === 'approved')
    .map((q) => {
      const byKey = new Map<string, { code: string; description: string; quantity: number }>();
      for (const i of q.items) {
        if (i.kind !== 'product') continue;
        // code '' = produto sem correspondente no Estoque; a tela avisa pelo nome.
        const code = (i.catalogItemId && codeOf.get(i.catalogItemId)) || codeByName.get(norm(i.description)) || '';
        const key = code || `?${norm(i.description)}`;
        const cur = byKey.get(key) ?? { code, description: i.description, quantity: 0 };
        cur.quantity += i.quantity;
        byKey.set(key, cur);
      }
      return { quote: q, items: [...byKey.values()] };
    });
}

function persist(companyId: string, store: Store) {
  localStorage.setItem(storageKey(companyId), JSON.stringify(store));
}

function entry(userName: string, action: PurchaseHistoryEntry['action'], summary: string, details: string[] = []): PurchaseHistoryEntry {
  return { id: uid(), at: nowIso(), userName, action, summary, details };
}

/* ---------- Histórico: o que mudou entre duas versões ---------- */

function describeChanges(before: PurchaseDraft, after: PurchaseDraft): string[] {
  const out: string[] = [];
  const field = (label: string, a: string, b: string) => {
    if (a.trim() !== b.trim()) out.push(`${label}: "${a.trim() || '—'}" → "${b.trim() || '—'}"`);
  };
  field('Fornecedor', before.supplierName, after.supplierName);
  field('Pedido vinculado', before.orderNumber ?? '', after.orderNumber ?? '');
  field('Condições de pagamento', before.paymentTerms, after.paymentTerms);
  field('Previsão de entrega', before.expectedDelivery, after.expectedDelivery);
  field('Observações', before.notes, after.notes);

  const oldById = new Map(before.items.map((i) => [i.id, i]));
  const newIds = new Set(after.items.map((i) => i.id));
  for (const item of after.items) {
    const old = oldById.get(item.id);
    if (!old) {
      out.push(`Item incluído: ${item.description} (${qty(item.quantity)} ${item.unit} × ${brl(item.unitCost)})`);
      continue;
    }
    const diffs: string[] = [];
    if (old.quantity !== item.quantity) diffs.push(`qtd ${qty(old.quantity)} → ${qty(item.quantity)}`);
    if (old.neededQty !== item.neededQty) diffs.push(`necessário ${qty(old.neededQty)} → ${qty(item.neededQty)}`);
    if (old.unitCost !== item.unitCost) diffs.push(`custo ${brl(old.unitCost)} → ${brl(item.unitCost)}`);
    if (diffs.length) out.push(`Item alterado: ${item.description} (${diffs.join(', ')})`);
  }
  for (const old of before.items) {
    if (!newIds.has(old.id)) out.push(`Item removido: ${old.description}`);
  }
  const a = purchaseTotal(before.items);
  const b = purchaseTotal(after.items);
  if (a !== b) out.push(`Total: ${brl(a)} → ${brl(b)}`);
  return out;
}

/* ---------- Validação (o banco repete estas regras via CHECK/trigger) ---------- */

function validateDraft(draft: PurchaseDraft) {
  if (!draft.supplierId) throw new Error('Selecione o fornecedor.');
  if (!draft.expectedDelivery) throw new Error('Informe a previsão de entrega.');
  if (draft.items.length === 0) throw new Error('Inclua pelo menos um produto.');
  const seen = new Set<string>();
  draft.items.forEach((item, i) => {
    const n = `Item ${i + 1}`;
    if (!item.productId) throw new Error(`${n}: selecione o produto.`);
    if (seen.has(item.productId)) throw new Error(`${n}: ${item.description} está repetido. Some as quantidades em uma linha.`);
    seen.add(item.productId);
    if (!(item.quantity > 0)) throw new Error(`${n}: a quantidade comprada deve ser maior que zero.`);
    if (item.neededQty < 0) throw new Error(`${n}: a quantidade necessária não pode ser negativa.`);
    if (item.unitCost < 0) throw new Error(`${n}: o custo não pode ser negativo.`);
  });
}

const cleanDraft = (d: PurchaseDraft): PurchaseDraft => ({
  ...d,
  paymentTerms: d.paymentTerms.trim(),
  notes: d.notes.trim(),
  items: d.items.map((i) => ({
    ...i,
    quantity: Number(i.quantity),
    neededQty: Number(i.neededQty),
    unitCost: round2(i.unitCost),
    receivedQty: 0,
  })),
});

/** Registro da consulta automática de estoque, gravado no histórico ao aprovar. */
function stockSnapshot(stock: Record<string, StockBalance>, p: Purchase): string[] {
  return p.items.map((i) => {
    const c = stockCheck(stock[i.productId] ?? EMPTY_STOCK, i.neededQty);
    const flag = i.quantity < c.suggested ? ' ⚠ abaixo do sugerido' : c.suggested === 0 ? ' ⚠ estoque já atende' : '';
    return `${i.description}: disponível ${qty(c.available)}, reservado ${qty(c.reserved)}, necessário ${qty(c.needed)}, sugerido ${qty(c.suggested)}, comprado ${qty(i.quantity)}${flag}`;
  });
}

/* ---------- API ---------- */

const localPurchases = {
  async listPurchases(companyId: string): Promise<Purchase[]> {
    return [...(await load(companyId)).purchases].sort((a, b) => b.number.localeCompare(a.number));
  },

  async getPurchase(companyId: string, id: string): Promise<Purchase> {
    const p = (await load(companyId)).purchases.find((x) => x.id === id);
    if (!p) throw new Error('Compra não encontrada.');
    return p;
  },

  /**
   * Consulta de estoque por produto (id do Estoque): saldo e mínimo do módulo de Estoque; reservado =
   * produtos dos outros pedidos aprovados (o pedido vinculado já entra como "necessário").
   * shortcut: a reserva não baixa enquanto o módulo de Pedidos não registrar a entrega ao cliente.
   */
  async getStock(companyId: string, linkedOrderId: string | null = null): Promise<Record<string, StockBalance>> {
    const [products, orders] = await Promise.all([inventoryService.listProducts(companyId), approvedOrders(companyId)]);
    const reservedByCode = new Map<string, number>();
    for (const o of orders) {
      if (o.quote.id === linkedOrderId) continue;
      for (const i of o.items) reservedByCode.set(i.code, (reservedByCode.get(i.code) ?? 0) + i.quantity);
    }
    return Object.fromEntries(
      products.map((p) => [p.id, { onHand: p.balance, reserved: round2(reservedByCode.get(p.code) ?? 0), minStock: p.minStock }]),
    );
  },

  /** Pedidos vinculáveis: orçamentos aprovados, com os produtos e quantidades de que precisam. */
  async listOrders(companyId: string): Promise<PurchaseOrderRef[]> {
    return (await approvedOrders(companyId)).map(({ quote: q, items }) => ({
      id: q.id,
      number: q.number,
      label: `${q.number} — ${q.customerName} · ${q.title}`,
      items,
    }));
  },

  /** Cria (sem id) ou atualiza uma compra em rascunho, registrando o histórico. */
  async savePurchase(companyId: string, rawDraft: PurchaseDraft, userName: string, id?: string): Promise<Purchase> {
    const draft = cleanDraft(rawDraft);
    validateDraft(draft);
    const store = await load(companyId);
    const now = nowIso();

    if (!id) {
      store.seq += 1;
      const p: Purchase = {
        ...draft,
        id: uid(),
        number: formatNumber(store.seq),
        status: 'draft',
        approvedAt: null,
        createdAt: now,
        updatedAt: now,
        createdBy: userName,
        history: [entry(userName, 'created', 'Compra criada', [`Fornecedor: ${draft.supplierName}`, `Total: ${brl(purchaseTotal(draft.items))}`])],
      };
      store.purchases.push(p);
      persist(companyId, store);
      return p;
    }

    const p = store.purchases.find((x) => x.id === id);
    if (!p) throw new Error('Compra não encontrada.');
    if (p.status !== 'draft') throw new Error('Só é possível editar compras em rascunho.');
    const changes = describeChanges(p, draft);
    if (changes.length === 0) return p;
    Object.assign(p, draft, { updatedAt: now });
    p.history.push(entry(userName, 'updated', 'Compra alterada', changes));
    persist(companyId, store);
    return p;
  },

  async changeStatus(companyId: string, id: string, to: PurchaseStatus, userName: string, note?: string): Promise<Purchase> {
    const store = await load(companyId);
    const p = store.purchases.find((x) => x.id === id);
    if (!p) throw new Error('Compra não encontrada.');
    if (!PURCHASE_TRANSITIONS[p.status].includes(to)) {
      throw new Error(`Não é possível passar de "${PURCHASE_STATUS_LABEL[p.status]}" para "${PURCHASE_STATUS_LABEL[to]}".`);
    }
    if (to === 'cancelled' && !note?.trim()) throw new Error('Informe o motivo do cancelamento.');

    const now = nowIso();
    const details = note?.trim() ? [note.trim()] : [];
    if (to === 'approved') {
      p.approvedAt = now;
      details.push('Estoque consultado na aprovação:', ...stockSnapshot(await this.getStock(companyId, p.orderId), p));
    }
    if (to === 'draft') p.approvedAt = null;
    const summary =
      to === 'approved' ? 'Compra aprovada — aguardando entrega' : to === 'draft' ? 'Reaberta para revisão' : 'Compra cancelada';
    p.status = to;
    p.updatedAt = now;
    p.history.push(entry(userName, 'status', summary, details));
    persist(companyId, store);
    return p;
  },

  /**
   * Conferência do recebimento: soma o que chegou em cada item, gera a entrada no estoque e
   * marca a compra como recebida (tudo chegou) ou parcial.
   */
  async receive(
    companyId: string,
    id: string,
    lines: { itemId: string; quantity: number }[],
    userName: string,
    note: string,
  ): Promise<Purchase> {
    const store = await load(companyId);
    const p = store.purchases.find((x) => x.id === id);
    if (!p) throw new Error('Compra não encontrada.');
    if (p.status !== 'approved' && p.status !== 'partial') throw new Error('Só é possível receber compras aprovadas.');

    const byId = new Map(lines.map((l) => [l.itemId, Number(l.quantity)]));
    let any = false;
    for (const item of p.items) {
      const q = byId.get(item.id) ?? 0;
      if (!Number.isFinite(q) || q < 0) throw new Error(`${item.description}: quantidade conferida inválida.`);
      if (q > round2(item.quantity - item.receivedQty) + 1e-9) {
        throw new Error(`${item.description}: conferido (${qty(q)}) maior que o pendente (${qty(item.quantity - item.receivedQty)}).`);
      }
      if (q > 0) any = true;
    }
    if (!any) throw new Error('Informe a quantidade conferida de pelo menos um item.');
    // Checa antes de lançar, para não deixar entrada pela metade (o banco faz tudo numa transação).
    const products = new Map((await inventoryService.listProducts(companyId)).map((x) => [x.id, x]));
    for (const item of p.items) {
      if ((byId.get(item.id) ?? 0) > 0 && !products.get(item.productId)?.isActive) {
        throw new Error(`${item.description}: produto inativo ou removido do Estoque; reative antes de receber.`);
      }
    }

    const now = nowIso();
    const details: string[] = [];
    for (const item of p.items) {
      const q = byId.get(item.id) ?? 0;
      const pending = round2(item.quantity - item.receivedQty);
      if (q === 0) {
        if (pending > 0) details.push(`${item.description}: não recebido (pendente ${qty(pending)} ${item.unit})`);
        continue;
      }
      const mv = await inventoryService.registerMovement(
        companyId,
        {
          productId: item.productId,
          type: 'in',
          origin: 'purchase',
          reference: p.number,
          quantity: q,
          date: localToday(),
          reason: [`Recebimento da compra ${p.number} — ${p.supplierName}`, note.trim()].filter(Boolean).join(' · '),
        },
        userName,
      );
      item.receivedQty = round2(item.receivedQty + q);
      const short = q < pending ? ` — divergência: faltaram ${qty(pending - q)}` : '';
      details.push(`${item.description}: entrada de ${qty(q)} ${item.unit} no estoque (saldo ${qty(mv.balanceAfter)})${short}`);
    }
    if (note.trim()) details.push(`Obs.: ${note.trim()}`);

    p.status = statusAfterReceipt(p.items);
    p.updatedAt = now;
    p.history.push(entry(userName, 'received', p.status === 'received' ? 'Recebimento conferido — compra concluída' : 'Recebimento parcial conferido', details));
    persist(companyId, store);
    return p;
  },
};

/* ---------- Banco (Supabase) ---------- */

const PURCHASE_SELECT =
  '*, supplier:suppliers(name, trade_name), order:quotes(number), purchase_items(*, product:stock_products(code, name, unit)), purchase_events(*)';

async function toPurchases(rows: Row[]): Promise<Purchase[]> {
  const names = await profileNames(rows.flatMap((r) => [r.created_by, ...((r.purchase_events ?? []) as Row[]).map((e) => e.user_id)]));
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    supplierId: r.supplier_id,
    supplierName: r.supplier?.trade_name || r.supplier?.name || '',
    orderId: r.order_quote_id,
    orderNumber: r.order?.number ?? null,
    paymentTerms: r.payment_terms,
    expectedDelivery: r.expected_delivery,
    notes: r.notes,
    items: ((r.purchase_items ?? []) as Row[])
      .sort((a, b) => a.position - b.position)
      .map((i) => ({
        id: i.id,
        productId: i.product_id,
        code: i.product?.code ?? '',
        description: i.product?.name ?? '',
        unit: i.product?.unit ?? 'un',
        neededQty: Number(i.needed_qty),
        quantity: Number(i.quantity),
        unitCost: Number(i.unit_cost),
        receivedQty: Number(i.received_qty),
      })),
    status: r.status,
    approvedAt: r.approved_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    createdBy: names.get(r.created_by) ?? 'Usuário',
    history: ((r.purchase_events ?? []) as Row[])
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((e) => ({ id: e.id, at: e.created_at, userName: names.get(e.user_id) ?? 'Usuário', action: e.action, summary: e.summary, details: e.details ?? [] })),
  }));
}

async function addPurchaseEvent(companyId: string, purchaseId: string, action: PurchaseHistoryEntry['action'], summary: string, details: string[] = []) {
  await must(db.from('purchase_events').insert({ purchase_id: purchaseId, company_id: companyId, action, summary, details }));
}

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

const dbPurchases: typeof localPurchases = {
  getStock: localPurchases.getStock,
  listOrders: localPurchases.listOrders,

  async listPurchases(companyId) {
    return toPurchases(await must(db.from('purchases').select(PURCHASE_SELECT).eq('company_id', companyId).order('number', { ascending: false })));
  },

  async getPurchase(companyId, id) {
    const row = await must<Row | null>(db.from('purchases').select(PURCHASE_SELECT).eq('company_id', companyId).eq('id', id).maybeSingle());
    if (!row) throw new Error('Compra não encontrada.');
    return (await toPurchases([row]))[0];
  },

  // Número, fornecedor/pedido da mesma empresa e edição só em rascunho: triggers da 0011.
  async savePurchase(companyId, rawDraft, _userName, id) {
    const draft = cleanDraft(rawDraft);
    validateDraft(draft);
    const fields = {
      supplier_id: draft.supplierId,
      order_quote_id: draft.orderId,
      payment_terms: draft.paymentTerms,
      expected_delivery: draft.expectedDelivery,
      notes: draft.notes,
    };
    const before = id ? await dbPurchases.getPurchase(companyId, id) : null;
    if (before && before.status !== 'draft') throw new Error('Só é possível editar compras em rascunho.');
    const changes = before ? describeChanges(before, draft) : [];
    if (before && changes.length === 0) return before;

    const purchaseId = before
      ? (await must(db.from('purchases').update(fields).eq('id', before.id)), before.id)
      : (await must<Row>(db.from('purchases').insert({ ...fields, company_id: companyId }).select('id').single())).id;

    const rows = draft.items.map((i, position) => ({
      id: isUuid(i.id) ? i.id : crypto.randomUUID(),
      purchase_id: purchaseId,
      company_id: companyId,
      product_id: i.productId,
      position,
      needed_qty: i.neededQty,
      quantity: i.quantity,
      unit_cost: i.unitCost,
    }));
    const keep = new Set(rows.map((r) => r.id));
    const removed = (before?.items ?? []).filter((i) => !keep.has(i.id)).map((i) => i.id);
    // Remove antes de gravar: o mesmo produto pode voltar numa linha nova (único por compra).
    if (removed.length) await must(db.from('purchase_items').delete().in('id', removed));
    await must(db.from('purchase_items').upsert(rows));

    await addPurchaseEvent(
      companyId,
      purchaseId,
      before ? 'updated' : 'created',
      before ? 'Compra alterada' : 'Compra criada',
      before ? changes : [`Fornecedor: ${draft.supplierName}`, `Total: ${brl(purchaseTotal(draft.items))}`],
    );
    return dbPurchases.getPurchase(companyId, purchaseId);
  },

  // Transições e permissões: trigger purchases_guard_update.
  async changeStatus(companyId, id, to, _userName, note) {
    const p = await dbPurchases.getPurchase(companyId, id);
    if (!PURCHASE_TRANSITIONS[p.status].includes(to)) {
      throw new Error(`Não é possível passar de "${PURCHASE_STATUS_LABEL[p.status]}" para "${PURCHASE_STATUS_LABEL[to]}".`);
    }
    if (to === 'cancelled' && !note?.trim()) throw new Error('Informe o motivo do cancelamento.');
    const details = note?.trim() ? [note.trim()] : [];
    if (to === 'approved') details.push('Estoque consultado na aprovação:', ...stockSnapshot(await dbPurchases.getStock(companyId, p.orderId), p));
    await must(db.from('purchases').update({ status: to }).eq('id', id));
    const summary = to === 'approved' ? 'Compra aprovada — aguardando entrega' : to === 'draft' ? 'Reaberta para revisão' : 'Compra cancelada';
    await addPurchaseEvent(companyId, id, 'status', summary, details);
    return dbPurchases.getPurchase(companyId, id);
  },

  // Itens, entrada no estoque, status e histórico numa transação só (RPC receive_purchase).
  async receive(companyId, id, lines, _userName, note) {
    const p_lines = lines.filter((l) => Number(l.quantity) > 0).map((l) => ({ item_id: l.itemId, quantity: Number(l.quantity) }));
    if (!p_lines.length) throw new Error('Informe a quantidade conferida de pelo menos um item.');
    await must(db.rpc('receive_purchase', { p_purchase_id: id, p_lines, p_note: note.trim() }));
    return dbPurchases.getPurchase(companyId, id);
  },
};

export const purchasesService: typeof localPurchases = DEMO_ENABLED ? localPurchases : dbPurchases;
