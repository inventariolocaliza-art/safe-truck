import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { uploadPhoto } from '@/lib/storageImage';
import { formatPlate, isValidChassis, isValidPlate, normalizeChassis, normalizePlate } from '@/modules/fleet/services/fleetService';
import { DEMO_ENABLED } from '@/lib/demoAuth';
import { quoteTotals, round2 } from '@/modules/quotes/quoteMath';
import { customersKey } from '@/modules/settings/services/settingsDemo';
import type { CustomerRow } from '@/modules/settings/services/settingsService';
import { CONSENT_TEXT, isLinkExpired, linkExpiresAt, maskCpf, onlyDigits, validateClientResponse, type ClientResponseInput } from '@/modules/quotes/approval';
import {
  STATUS_LABEL,
  STATUS_TRANSITIONS,
  type CatalogItem,
  type Quote,
  type QuoteCustomer,
  type QuoteDraft,
  type QuoteHistoryEntry,
  type QuoteItem,
  type QuoteStatus,
} from '@/modules/quotes/types';

/**
 * Dois armazenamentos com a mesma API: no modo demonstração (sem Supabase) tudo fica no localStorage
 * do navegador; conectado, nas tabelas do schema safetruck (migrações 0003, 0006, 0008 e 0013).
 */

export const QUOTE_SETTINGS = { minMarginPct: 20, validityDays: 15 };

interface Store {
  seq: number;
  quotes: Quote[];
  catalog: CatalogItem[];
  customers: QuoteCustomer[];
}

const storageKey = (companyId: string) => `elevatruck-demo-quotes:${companyId}`;
const uid = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dateBR = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR');
const formatNumber = (n: number) => `ORC-${String(n).padStart(6, '0')}`;

export function addDays(days: number, from = new Date()) {
  const d = new Date(from);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function load(companyId: string): Store {
  const raw = localStorage.getItem(storageKey(companyId));
  if (raw) return JSON.parse(raw) as Store;
  // Dados de exemplo só no modo demonstração; conectado ao banco começa vazio.
  const seeded = DEMO_ENABLED ? seed(companyId) : { seq: 0, quotes: [], catalog: [], customers: [] };
  persist(companyId, seeded);
  return seeded;
}

function persist(companyId: string, store: Store) {
  try {
    localStorage.setItem(storageKey(companyId), JSON.stringify(store));
  } catch (err) {
    if (err instanceof DOMException && err.name === 'QuotaExceededError') {
      throw new Error('Sem espaço para salvar no navegador. Remova algumas fotos e tente de novo.');
    }
    throw err;
  }
}

function entry(userName: string, action: QuoteHistoryEntry['action'], summary: string, details: string[] = []): QuoteHistoryEntry {
  return { id: uid(), at: nowIso(), userName, action, summary, details };
}

/* ---------- Histórico: descreve o que mudou entre duas versões ---------- */

function describeChanges(before: QuoteDraft, after: QuoteDraft): string[] {
  const out: string[] = [];
  const field = (label: string, a: string, b: string) => {
    if (a.trim() !== b.trim()) out.push(`${label}: "${a.trim() || '—'}" → "${b.trim() || '—'}"`);
  };
  field('Cliente', before.customerName, after.customerName);
  field('E-mail do cliente', before.customerEmail, after.customerEmail);
  field('Título', before.title, after.title);
  field('Placa', formatPlate(before.plate ?? ''), formatPlate(after.plate ?? ''));
  field('Chassi', before.chassis ?? '', after.chassis ?? '');
  field('Pedido do cliente', before.clientOrder ?? '', after.clientOrder ?? '');
  if (before.validUntil !== after.validUntil) out.push(`Validade: ${dateBR(before.validUntil)} → ${dateBR(after.validUntil)}`);
  field('Condições de pagamento', before.paymentTerms, after.paymentTerms);
  field('Prazo de entrega', before.deliveryTerms, after.deliveryTerms);
  field('Observações', before.notes, after.notes);
  if (before.globalDiscountPct !== after.globalDiscountPct) {
    out.push(`Desconto geral: ${before.globalDiscountPct}% → ${after.globalDiscountPct}%`);
  }

  const oldById = new Map(before.items.map((i) => [i.id, i]));
  const newIds = new Set(after.items.map((i) => i.id));
  for (const item of after.items) {
    const old = oldById.get(item.id);
    if (!old) {
      out.push(`Item incluído: ${item.description} (${item.quantity} ${item.unit} × ${brl(item.unitPrice)})`);
      continue;
    }
    const diffs: string[] = [];
    if (old.description !== item.description) diffs.push(`descrição "${old.description}" → "${item.description}"`);
    if (old.quantity !== item.quantity) diffs.push(`qtd ${old.quantity} → ${item.quantity}`);
    if (old.unitPrice !== item.unitPrice) diffs.push(`preço ${brl(old.unitPrice)} → ${brl(item.unitPrice)}`);
    if (old.unitCost !== item.unitCost) diffs.push(`custo ${brl(old.unitCost)} → ${brl(item.unitCost)}`);
    if (old.discountPct !== item.discountPct) diffs.push(`desconto ${old.discountPct}% → ${item.discountPct}%`);
    if (diffs.length) out.push(`Item alterado: ${item.description} (${diffs.join(', ')})`);
  }
  for (const old of before.items) {
    if (!newIds.has(old.id)) out.push(`Item removido: ${old.description}`);
  }

  const photosBefore = before.photos?.length ?? 0;
  const photosAfter = after.photos?.length ?? 0;
  if (photosBefore !== photosAfter || before.photos?.some((p, i) => p !== after.photos?.[i])) {
    out.push(`Fotos: ${photosBefore} → ${photosAfter}`);
  }

  const totalBefore = quoteTotals(before.items, before.globalDiscountPct).total;
  const totalAfter = quoteTotals(after.items, after.globalDiscountPct).total;
  if (totalBefore !== totalAfter) out.push(`Total: ${brl(totalBefore)} → ${brl(totalAfter)}`);
  return out;
}

/* ---------- Validação (o banco repete estas regras via CHECK/trigger) ---------- */

function validateDraft(draft: QuoteDraft) {
  if (!draft.customerName.trim()) throw new Error('Informe o cliente.');
  if (!draft.title.trim()) throw new Error('Informe o título do orçamento.');
  if (draft.plate && !isValidPlate(draft.plate)) throw new Error('Placa inválida. Use ABC-1234 ou ABC1D23.');
  if (draft.chassis && !isValidChassis(draft.chassis)) throw new Error('O chassi tem 17 letras e números.');
  if (!draft.validUntil) throw new Error('Informe a data de validade.');
  if (draft.items.length === 0) throw new Error('Inclua pelo menos um item.');
  if (draft.globalDiscountPct < 0 || draft.globalDiscountPct > 100) throw new Error('O desconto geral deve ficar entre 0% e 100%.');
  draft.items.forEach((item, i) => {
    const n = `Item ${i + 1}`;
    if (!item.description.trim()) throw new Error(`${n}: informe a descrição.`);
    if (!(item.quantity > 0)) throw new Error(`${n}: a quantidade deve ser maior que zero.`);
    if (item.unitPrice < 0 || item.unitCost < 0) throw new Error(`${n}: preço e custo não podem ser negativos.`);
    if (item.discountPct < 0 || item.discountPct > 100) throw new Error(`${n}: o desconto deve ficar entre 0% e 100%.`);
  });
}

const cleanDraft = (d: QuoteDraft): QuoteDraft => ({
  ...d,
  customerName: d.customerName.trim(),
  customerEmail: d.customerEmail.trim(),
  title: d.title.trim(),
  plate: normalizePlate(d.plate ?? ''),
  chassis: normalizeChassis(d.chassis ?? ''),
  clientOrder: (d.clientOrder ?? '').trim(),
  globalDiscountPct: round2(d.globalDiscountPct),
  items: d.items.map((i) => ({
    ...i,
    description: i.description.trim(),
    quantity: Number(i.quantity),
    unitCost: round2(i.unitCost),
    unitPrice: round2(i.unitPrice),
    discountPct: round2(i.discountPct),
  })),
});

function statusSummary(from: QuoteStatus, to: QuoteStatus) {
  if (to === 'sent') return 'Enviado ao cliente para aprovação';
  if (to === 'draft') return 'Reaberto para revisão';
  return `Status: ${STATUS_LABEL[from]} → ${STATUS_LABEL[to]}`;
}

function checkTransition(from: QuoteStatus, to: QuoteStatus, note?: string) {
  if (!STATUS_TRANSITIONS[from].includes(to)) {
    throw new Error(`Não é possível passar de "${STATUS_LABEL[from]}" para "${STATUS_LABEL[to]}".`);
  }
  if (to === 'rejected' && !note?.trim()) throw new Error('Informe o motivo da reprovação.');
}

type ApprovalView = { companyId: string; quote: Quote; company?: { trade_name: string; legal_name: string; logo_url: string | null } };

/* ---------- API local (modo demonstração) ---------- */

const localQuotes = {
  async listQuotes(companyId: string): Promise<Quote[]> {
    return [...load(companyId).quotes].sort((a, b) => b.number.localeCompare(a.number));
  },

  async getQuote(companyId: string, id: string): Promise<Quote> {
    const quote = load(companyId).quotes.find((q) => q.id === id);
    if (!quote) throw new Error('Orçamento não encontrado.');
    return quote;
  },

  /** Cria (sem id) ou atualiza um orçamento em rascunho, registrando o histórico. */
  async saveQuote(companyId: string, rawDraft: QuoteDraft, userName: string, id?: string): Promise<Quote> {
    const draft = cleanDraft(rawDraft);
    validateDraft(draft);
    const store = load(companyId);
    const now = nowIso();

    if (!id) {
      store.seq += 1;
      const quote: Quote = {
        ...draft,
        id: uid(),
        number: formatNumber(store.seq),
        status: 'draft',
        rejectionReason: null,
        sentAt: null,
        decidedAt: null,
        createdAt: now,
        updatedAt: now,
        createdBy: userName,
        history: [entry(userName, 'created', 'Orçamento criado', [`Total: ${brl(quoteTotals(draft.items, draft.globalDiscountPct).total)}`])],
      };
      store.quotes.push(quote);
      persist(companyId, store);
      return quote;
    }

    const quote = store.quotes.find((q) => q.id === id);
    if (!quote) throw new Error('Orçamento não encontrado.');
    if (quote.status !== 'draft') throw new Error('Só é possível editar orçamentos em rascunho. Reabra para revisão.');
    const changes = describeChanges(quote, draft);
    if (changes.length === 0) return quote;
    Object.assign(quote, draft, { updatedAt: now });
    quote.history.push(entry(userName, 'updated', 'Orçamento alterado', changes));
    persist(companyId, store);
    return quote;
  },

  async deleteQuote(companyId: string, id: string): Promise<void> {
    const store = load(companyId);
    store.quotes = store.quotes.filter((q) => q.id !== id);
    persist(companyId, store);
  },

  async changeStatus(
    companyId: string,
    id: string,
    to: QuoteStatus,
    userName: string,
    note?: string,
  ): Promise<Quote> {
    const store = load(companyId);
    const quote = store.quotes.find((q) => q.id === id);
    if (!quote) throw new Error('Orçamento não encontrado.');
    checkTransition(quote.status, to, note);

    const from = quote.status;
    const now = nowIso();
    quote.status = to;
    quote.updatedAt = now;
    if (to === 'sent') quote.sentAt = now;
    if (to === 'approved' || to === 'rejected') quote.decidedAt = now;
    if (to === 'rejected') quote.rejectionReason = note!.trim();
    if (to === 'draft') {
      quote.decidedAt = null;
      quote.rejectionReason = null;
      quote.clientResponse = null;
    }
    // Decisão manual ou cancelamento invalida o link; reabrir apaga link e resposta anteriores.
    if (to === 'draft') quote.approvalLink = null;
    else if (to !== 'sent' && quote.approvalLink && !quote.approvalLink.usedAt) quote.approvalLink = { ...quote.approvalLink, usedAt: now };
    const summary = statusSummary(from, to);
    quote.history.push(entry(userName, to === 'sent' ? 'sent' : 'status', summary, note?.trim() ? [note.trim()] : []));
    persist(companyId, store);
    return quote;
  },

  /** Gera (ou reaproveita) o link público de aprovação de um orçamento enviado. */
  async createApprovalLink(companyId: string, id: string, userName: string): Promise<Quote> {
    const store = load(companyId);
    const quote = store.quotes.find((q) => q.id === id);
    if (!quote) throw new Error('Orçamento não encontrado.');
    if (quote.status !== 'sent') throw new Error('O link só pode ser gerado para orçamento aguardando o cliente.');
    if (quote.approvalLink && !quote.approvalLink.usedAt && !isLinkExpired(quote.approvalLink.expiresAt)) return quote;
    const expiresAt = linkExpiresAt(quote.validUntil);
    if (isLinkExpired(expiresAt)) throw new Error('A validade do orçamento já passou. Reabra e ajuste a validade.');
    quote.approvalLink = { token: crypto.randomUUID(), createdAt: nowIso(), expiresAt };
    quote.history.push(entry(userName, 'sent', 'Link de aprovação gerado', [`Válido até ${dateBR(quote.validUntil)}`]));
    persist(companyId, store);
    return quote;
  },

  /** Página pública: encontra o orçamento pelo token (sem login). */
  async getByApprovalToken(token: string): Promise<ApprovalView> {
    // shortcut: no modo demonstração procura nos dados deste navegador; com o Supabase vira a função get_quote_for_approval.
    for (const key of Object.keys(localStorage).filter((k) => k.startsWith('elevatruck-demo-quotes:'))) {
      const companyId = key.slice('elevatruck-demo-quotes:'.length);
      const quote = load(companyId).quotes.find((q) => q.approvalLink?.token === token);
      if (quote) return { companyId, quote };
    }
    throw new Error('Link inválido.');
  },

  /** Resposta do cliente pelo link: aprova (com foto, nome e CPF) ou recusa (com motivo). */
  async respondByToken(token: string, input: ClientResponseInput, userAgent: string): Promise<Quote> {
    const { companyId } = await this.getByApprovalToken(token);
    const store = load(companyId);
    const quote = store.quotes.find((q) => q.approvalLink?.token === token);
    if (!quote || quote.status !== 'sent' || quote.approvalLink!.usedAt) throw new Error('Esta proposta já foi respondida ou não está mais disponível.');
    if (isLinkExpired(quote.approvalLink!.expiresAt)) throw new Error('O prazo para responder esta proposta terminou.');
    const error = validateClientResponse(input);
    if (error) throw new Error(error);

    const now = nowIso();
    const approved = input.decision === 'approved';
    const signer = input.signerName.trim().replace(/\s+/g, ' ');
    quote.status = input.decision;
    quote.decidedAt = now;
    quote.updatedAt = now;
    quote.rejectionReason = approved ? null : input.note.trim();
    quote.clientResponse = {
      decision: input.decision,
      signerName: signer,
      signerCpf: approved ? onlyDigits(input.signerCpf) : '',
      selfie: approved ? input.selfie : null,
      signature: approved ? input.signature : null,
      note: input.note.trim(),
      consentText: approved ? CONSENT_TEXT : '',
      at: now,
      userAgent,
    };
    // Link de uso único: fica marcado como usado para mostrar "já respondida" a quem abrir de novo.
    quote.approvalLink = { ...quote.approvalLink!, usedAt: now };
    quote.history.push(
      entry(
        signer,
        'status',
        approved ? 'Aprovado pelo cliente pelo link' : 'Recusado pelo cliente pelo link',
        approved ? [`Assinado por ${signer} · CPF ${maskCpf(input.signerCpf)}`, 'Assinatura registrada'] : [input.note.trim()],
      ),
    );
    persist(companyId, store);
    return quote;
  },

  /** Registra no histórico do orçamento um evento de outro módulo (ex.: pedido gerado). */
  async recordEvent(companyId: string, id: string, userName: string, summary: string, details: string[] = []) {
    const store = load(companyId);
    const quote = store.quotes.find((q) => q.id === id);
    if (!quote) throw new Error('Orçamento não encontrado.');
    quote.history.push(entry(userName, 'order', summary, details));
    persist(companyId, store);
  },

  async listCatalog(companyId: string): Promise<CatalogItem[]> {
    return [...load(companyId).catalog].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  },

  async saveCatalogItem(companyId: string, item: Omit<CatalogItem, 'id' | 'updatedAt'> & { id?: string }): Promise<CatalogItem> {
    const store = load(companyId);
    const code = item.code.trim().toUpperCase();
    if (store.catalog.some((c) => c.code === code && c.id !== item.id)) {
      throw new Error(`Já existe um item com o código ${code}.`);
    }
    const saved: CatalogItem = {
      ...item,
      id: item.id ?? uid(),
      code,
      name: item.name.trim(),
      unit: item.unit.trim(),
      unitCost: round2(item.unitCost),
      unitPrice: round2(item.unitPrice),
      updatedAt: nowIso(),
    };
    const index = store.catalog.findIndex((c) => c.id === saved.id);
    if (index >= 0) store.catalog[index] = saved;
    else store.catalog.push(saved);
    persist(companyId, store);
    return saved;
  },

  async listCustomers(companyId: string): Promise<QuoteCustomer[]> {
    if (!DEMO_ENABLED) {
      // Conectado: clientes vêm do cadastro em Configurações > Clientes (tabela customers).
      const { data, error } = await supabase
        .from('customers').select('id, name, email, document').eq('company_id', companyId).eq('is_active', true).order('name');
      if (error) throw new Error(error.message);
      return (data ?? []).map((c) => ({ id: c.id, name: c.name, email: c.email ?? '', document: c.document }));
    }
    const own = load(companyId).customers;
    // Depois que Configurações > Clientes é aberto, o cadastro de lá passa a valer (só os ativos).
    const raw = localStorage.getItem(customersKey(companyId));
    if (!raw) return own;
    return (JSON.parse(raw) as CustomerRow[]).filter((c) => c.is_active).map((c) => ({ id: c.id, name: c.name, email: c.email ?? '', document: c.document }));
  },

  /** Orçamentos guardados só neste aparelho (antes de irem para o banco). */
  localCount(companyId: string): number {
    const raw = localStorage.getItem(storageKey(companyId));
    return raw ? (JSON.parse(raw) as Store).quotes.length : 0;
  },

  async importLocal(_companyId: string): Promise<number> {
    return 0;
  },
};

/* ---------- API no banco (Supabase) ---------- */

// As tabelas de orçamento não estão nos tipos gerados (database.types.ts): cliente sem tipos aqui.
const db = supabase as unknown as SupabaseClient;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
const fail = (error: { message: string } | null) => {
  if (error) throw new Error(error.message);
};
const isUuid = (v: string | null) => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** bytea chega do PostgREST como "\\x89504e…". */
function hexToDataUrl(hex: string | null, mime: string) {
  if (!hex) return null;
  const h = hex.startsWith('\\x') ? hex.slice(2) : hex;
  let bin = '';
  for (let i = 0; i < h.length; i += 2) bin += String.fromCharCode(parseInt(h.slice(i, i + 2), 16));
  return `data:${mime};base64,${btoa(bin)}`;
}

const itemFromRow = (r: Row): QuoteItem => ({
  id: r.id,
  catalogItemId: r.catalog_item_id,
  kind: r.kind,
  description: r.description,
  unit: r.unit,
  quantity: Number(r.quantity),
  unitCost: Number(r.unit_cost),
  unitPrice: Number(r.unit_price),
  discountPct: Number(r.discount_pct),
});

const digitsOrNull = (s?: string) => (s ?? '').replace(/\D/g, '') || null;

const catalogFromRow = (r: Row): CatalogItem => ({
  id: r.id,
  code: r.code,
  name: r.name,
  kind: r.kind,
  unit: r.unit,
  unitCost: Number(r.unit_cost),
  unitPrice: Number(r.unit_price),
  isActive: r.is_active,
  updatedAt: r.updated_at,
  ncm: r.ncm ?? '',
  cfop: r.cfop ?? '',
  origin: r.origin ?? '0',
  icmsCode: r.icms_code ?? '',
  cest: r.cest ?? '',
});

function quoteFromRow(r: Row, names: Map<string, string>): Quote {
  return {
    id: r.id,
    number: r.number,
    customerId: r.customer_id,
    customerName: r.customer_name,
    customerEmail: r.customer_email ?? '',
    title: r.title,
    plate: r.plate || undefined,
    chassis: r.chassis || undefined,
    clientOrder: r.client_order || undefined,
    validUntil: r.valid_until,
    paymentTerms: r.payment_terms,
    deliveryTerms: r.delivery_terms,
    notes: r.notes,
    globalDiscountPct: Number(r.global_discount_pct),
    items: ((r.quote_items ?? []) as Row[]).sort((a, b) => a.position - b.position).map(itemFromRow),
    photos: r.photo_paths ?? [],
    status: r.status,
    rejectionReason: r.rejection_reason,
    sentAt: r.sent_at,
    decidedAt: r.decided_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    createdBy: names.get(r.created_by) ?? '—',
    history: ((r.quote_events ?? []) as Row[])
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((e) => ({
        id: e.id,
        at: e.created_at,
        // Sem usuário: gravado pela resposta do cliente no link público.
        userName: e.user_id ? (names.get(e.user_id) ?? 'Usuário') : 'Cliente',
        action: e.action,
        summary: e.summary,
        details: e.details ?? [],
      })),
    approvalLink: r.approval_token
      ? { token: r.approval_token, createdAt: r.updated_at, expiresAt: r.approval_expires_at, usedAt: r.approval_used_at }
      : null,
    clientResponse: null,
  };
}

async function profileNames(ids: Array<string | null>) {
  const unique = [...new Set(ids.filter(Boolean))] as string[];
  if (!unique.length) return new Map<string, string>();
  // Sem permissão para ver algum perfil: fica "Usuário" no histórico, sem quebrar a tela.
  const { data } = await db.from('profiles').select('id, full_name').in('id', unique);
  return new Map(((data ?? []) as Row[]).map((p) => [p.id as string, p.full_name as string]));
}

async function addEvent(companyId: string, quoteId: string, action: QuoteHistoryEntry['action'], summary: string, details: string[] = []) {
  fail((await db.from('quote_events').insert({ quote_id: quoteId, company_id: companyId, action, summary, details })).error);
}

const itemRows = (companyId: string, quoteId: string, items: QuoteItem[]) =>
  items.map((i, position) => ({
    id: i.id,
    quote_id: quoteId,
    company_id: companyId,
    catalog_item_id: i.catalogItemId,
    position,
    kind: i.kind,
    description: i.description,
    unit: i.unit,
    quantity: i.quantity,
    unit_cost: i.unitCost,
    unit_price: i.unitPrice,
    discount_pct: i.discountPct,
  }));

const dbQuotes: typeof localQuotes = {
  async listQuotes(companyId) {
    const { data, error } = await db.from('quotes').select('*, quote_items(*)').eq('company_id', companyId).order('number', { ascending: false });
    fail(error);
    const rows = (data ?? []) as Row[];
    const names = await profileNames(rows.map((r) => r.created_by));
    return rows.map((r) => quoteFromRow(r, names));
  },

  async getQuote(companyId, id) {
    const { data: r, error } = await db.from('quotes').select('*, quote_items(*), quote_events(*)').eq('company_id', companyId).eq('id', id).maybeSingle();
    fail(error);
    if (!r) throw new Error('Orçamento não encontrado.');
    const names = await profileNames([r.created_by, ...((r.quote_events ?? []) as Row[]).map((e) => e.user_id)]);
    const quote = quoteFromRow(r, names);
    const { data: resp } = await db
      .from('quote_client_responses').select('*').eq('quote_id', id).order('created_at', { ascending: false }).limit(1).maybeSingle();
    // Resposta de um envio anterior (antes de reabrir) não vale para o envio atual.
    if (resp && quote.sentAt && resp.created_at >= quote.sentAt) {
      quote.clientResponse = {
        decision: resp.decision,
        signerName: resp.signer_name,
        signerCpf: resp.signer_cpf ?? '',
        selfie: hexToDataUrl(resp.selfie_jpeg, 'image/jpeg'),
        signature: hexToDataUrl(resp.signature_png, 'image/png'),
        note: resp.note,
        consentText: resp.consent_text ?? '',
        at: resp.created_at,
        userAgent: resp.user_agent,
      };
    }
    return quote;
  },

  async saveQuote(companyId, rawDraft, _userName, id) {
    const draft = cleanDraft(rawDraft);
    validateDraft(draft);
    const before = id ? await dbQuotes.getQuote(companyId, id) : null;
    if (before && before.status !== 'draft') throw new Error('Só é possível editar orçamentos em rascunho. Reabra para revisão.');
    const quoteId = id ?? uid();
    // shortcut: fotos removidas continuam no bucket (apagar exige settings:delete); limpar com rotina no servidor se o espaço pesar.
    const photos = await Promise.all((draft.photos ?? []).map((p) => uploadPhoto(p, `${companyId}/quotes/${quoteId}`)));
    const saved = { ...draft, photos };
    const fields = {
      customer_id: saved.customerId,
      customer_name: saved.customerName,
      customer_email: saved.customerEmail || null,
      title: saved.title,
      plate: saved.plate ?? '',
      chassis: saved.chassis ?? '',
      client_order: saved.clientOrder ?? '',
      valid_until: saved.validUntil,
      payment_terms: saved.paymentTerms,
      delivery_terms: saved.deliveryTerms,
      notes: saved.notes,
      global_discount_pct: saved.globalDiscountPct,
      photo_paths: photos,
    };

    if (!before) {
      // number vazio: o trigger quotes_assign_number gera o ORC- da empresa.
      fail((await db.from('quotes').insert({ id: quoteId, company_id: companyId, number: '', ...fields })).error);
      const { error } = await db.from('quote_items').insert(itemRows(companyId, quoteId, saved.items));
      if (error) {
        await db.from('quotes').delete().eq('id', quoteId);
        throw new Error(error.message);
      }
      await addEvent(companyId, quoteId, 'created', 'Orçamento criado', [`Total: ${brl(quoteTotals(saved.items, saved.globalDiscountPct).total)}`]);
      return dbQuotes.getQuote(companyId, quoteId);
    }

    const changes = describeChanges(before, saved);
    if (changes.length === 0) return before;
    fail((await db.from('quotes').update(fields).eq('id', quoteId)).error);
    fail((await db.from('quote_items').upsert(itemRows(companyId, quoteId, saved.items))).error);
    const keep = new Set(saved.items.map((i) => i.id));
    const removed = before.items.filter((i) => !keep.has(i.id)).map((i) => i.id);
    if (removed.length) fail((await db.from('quote_items').delete().in('id', removed)).error);
    await addEvent(companyId, quoteId, 'updated', 'Orçamento alterado', changes);
    return dbQuotes.getQuote(companyId, quoteId);
  },

  async deleteQuote(_companyId, id) {
    // A função do banco confere o usuário autorizado e se há pedido gerado.
    fail((await db.rpc('delete_quote', { p_quote_id: id })).error);
  },

  async changeStatus(companyId, id, to, _userName, note) {
    const quote = await dbQuotes.getQuote(companyId, id);
    checkTransition(quote.status, to, note);
    // Datas de envio/decisão e o link de aprovação são acertados pelo trigger quotes_guard_update.
    const patch: Row = { status: to };
    if (to === 'rejected') patch.rejection_reason = note!.trim();
    fail((await db.from('quotes').update(patch).eq('id', id)).error);
    await addEvent(companyId, id, to === 'sent' ? 'sent' : 'status', statusSummary(quote.status, to), note?.trim() ? [note.trim()] : []);
    return dbQuotes.getQuote(companyId, id);
  },

  async createApprovalLink(companyId, id) {
    fail((await db.rpc('create_quote_approval_link', { p_quote_id: id })).error);
    return dbQuotes.getQuote(companyId, id);
  },

  /** Página pública: a função get_quote_for_approval só devolve o que o cliente pode ver. */
  async getByApprovalToken(token) {
    const { data, error } = await db.rpc('get_quote_for_approval', { p_token: token });
    if (error || !data) throw new Error('Link inválido.');
    const d = data as Row;
    const q = (d.quote ?? {}) as Row;
    const resp = d.response as Row | null;
    const quote: Quote = {
      id: '',
      number: q.number ?? '',
      customerId: null,
      customerName: q.customer_name ?? '',
      customerEmail: '',
      title: q.title ?? '',
      validUntil: q.valid_until ?? '',
      paymentTerms: q.payment_terms ?? '',
      deliveryTerms: q.delivery_terms ?? '',
      notes: q.notes ?? '',
      globalDiscountPct: Number(q.global_discount_pct ?? 0),
      photos: q.photos ?? [],
      items: ((q.items ?? []) as Row[]).map((i, n) => ({
        id: String(n),
        catalogItemId: null,
        kind: 'service',
        description: i.description,
        unit: i.unit,
        quantity: Number(i.quantity),
        unitCost: 0,
        unitPrice: Number(i.unit_price),
        discountPct: Number(i.discount_pct),
      })),
      status: d.state === 'closed' ? (resp?.decision ?? 'cancelled') : 'sent',
      rejectionReason: null,
      sentAt: null,
      decidedAt: null,
      createdAt: '',
      updatedAt: '',
      createdBy: '',
      history: [],
      approvalLink: {
        token,
        createdAt: '',
        expiresAt: d.state === 'expired' ? new Date(0).toISOString() : '9999-12-31T00:00:00.000Z',
        usedAt: d.state === 'closed' ? (resp?.created_at ?? nowIso()) : null,
      },
      clientResponse: resp
        ? { decision: resp.decision, signerName: resp.signer_name, signerCpf: '', selfie: null, note: '', consentText: '', at: resp.created_at, userAgent: '' }
        : null,
    };
    return { companyId: '', quote, company: d.company ? { legal_name: '', ...d.company } : undefined };
  },

  async respondByToken(token, input, userAgent) {
    const problem = validateClientResponse(input);
    if (problem) throw new Error(problem);
    const { error } = await db.rpc('respond_quote_approval', {
      p_token: token,
      p_decision: input.decision,
      p_signer_name: input.signerName,
      p_signer_cpf: input.signerCpf,
      p_note: input.note,
      p_selfie_base64: input.selfie,
      p_signature_base64: input.signature,
      p_consent: input.consent,
      p_user_agent: userAgent,
    });
    fail(error);
    return (await dbQuotes.getByApprovalToken(token)).quote;
  },

  async recordEvent(companyId, id, _userName, summary, details = []) {
    await addEvent(companyId, id, 'order', summary, details);
  },

  async listCatalog(companyId) {
    const { data, error } = await db.from('catalog_items').select('*').eq('company_id', companyId).order('name');
    fail(error);
    return ((data ?? []) as Row[]).map(catalogFromRow);
  },

  async saveCatalogItem(companyId, item) {
    const row: Row = {
      company_id: companyId,
      code: item.code.trim().toUpperCase(),
      name: item.name.trim(),
      kind: item.kind,
      unit: item.unit.trim(),
      unit_cost: round2(item.unitCost),
      unit_price: round2(item.unitPrice),
      is_active: item.isActive,
      // só peça leva dados fiscais de NF-e
      ...(item.kind === 'product'
        ? { ncm: digitsOrNull(item.ncm), cfop: digitsOrNull(item.cfop), origin: digitsOrNull(item.origin) ?? '0', icms_code: digitsOrNull(item.icmsCode), cest: digitsOrNull(item.cest) }
        : { ncm: null, cfop: null, origin: null, icms_code: null, cest: null }),
    };
    const query = item.id ? db.from('catalog_items').update(row).eq('id', item.id) : db.from('catalog_items').insert(row);
    const { data, error } = await query.select().single();
    if (error) throw new Error(error.code === '23505' ? `Já existe um item com o código ${row.code}.` : error.message);
    return catalogFromRow(data);
  },

  listCustomers: localQuotes.listCustomers,
  localCount: localQuotes.localCount,

  /** Envia ao banco os orçamentos que ficaram salvos só neste aparelho e os tira daqui. */
  async importLocal(companyId) {
    const raw = localStorage.getItem(storageKey(companyId));
    if (!raw) return 0;
    const store = JSON.parse(raw) as Store;
    let done = 0;
    for (const local of [...store.quotes]) {
      const { data: exists } = await db.from('quotes').select('id').eq('company_id', companyId).eq('imported_from', local.id).maybeSingle();
      if (!exists) {
        const saved = await dbQuotes.saveQuote(companyId, {
          customerId: isUuid(local.customerId) ? local.customerId : null,
          customerName: local.customerName,
          customerEmail: local.customerEmail,
          title: local.title,
          plate: local.plate,
          clientOrder: local.clientOrder,
          validUntil: local.validUntil,
          paymentTerms: local.paymentTerms,
          deliveryTerms: local.deliveryTerms,
          notes: local.notes,
          globalDiscountPct: local.globalDiscountPct,
          // Catálogo do aparelho não existe no banco: itens entram sem vínculo, com os mesmos valores.
          items: local.items.map((i) => ({ ...i, id: uid(), catalogItemId: null })),
          photos: local.photos ?? [],
        }, '');
        fail((await db.from('quotes').update({ imported_from: local.id }).eq('id', saved.id)).error);
        const details = local.history.map((h) => `${new Date(h.at).toLocaleString('pt-BR')} · ${h.userName}: ${h.summary}`);
        if (local.clientResponse) details.push(`Resposta do cliente no aparelho: ${local.clientResponse.signerName} em ${new Date(local.clientResponse.at).toLocaleString('pt-BR')}`);
        await addEvent(companyId, saved.id, 'updated', `Enviado do aparelho para o banco (era ${local.number})`, details);
        // Leva ao mesmo status que tinha no aparelho, passando pelas transições permitidas.
        const path: Record<QuoteStatus, QuoteStatus[]> = { draft: [], sent: ['sent'], approved: ['sent', 'approved'], rejected: ['sent', 'rejected'], cancelled: ['cancelled'] };
        for (const to of path[local.status]) {
          await dbQuotes.changeStatus(companyId, saved.id, to, '', to === 'rejected' ? local.rejectionReason || 'Reprovado' : undefined);
        }
      }
      store.quotes = store.quotes.filter((x) => x.id !== local.id);
      persist(companyId, store);
      done += 1;
    }
    return done;
  },
};

export const quotesService: typeof localQuotes = DEMO_ENABLED ? localQuotes : dbQuotes;

/** Item de orçamento a partir de um item do catálogo (preço e custo copiados na hora). */
export const itemFromCatalog = (c: CatalogItem): QuoteItem => ({
  id: uid(),
  catalogItemId: c.id,
  kind: c.kind,
  description: c.name,
  unit: c.unit,
  quantity: 1,
  unitCost: c.unitCost,
  unitPrice: c.unitPrice,
  discountPct: 0,
});

export const blankItem = (): QuoteItem => ({
  id: uid(),
  catalogItemId: null,
  kind: 'service',
  description: '',
  unit: 'un',
  quantity: 1,
  unitCost: 0,
  unitPrice: 0,
  discountPct: 0,
});

/* ---------- Dados iniciais de demonstração ---------- */

function seed(companyId: string): Store {
  const safe = companyId === 'demo-safe';
  const now = nowIso();
  const cat = (code: string, name: string, kind: CatalogItem['kind'], unit: string, unitCost: number, unitPrice: number): CatalogItem => ({
    id: uid(),
    code,
    name,
    kind,
    unit,
    unitCost,
    unitPrice,
    isActive: true,
    updatedAt: now,
  });
  const catalog = safe
    ? [
        cat('SRV-001', 'Transporte de carga (km rodado)', 'service', 'km', 4.2, 7.5),
        cat('SRV-002', 'Escolta de carga (diária)', 'service', 'diária', 650, 1100),
        cat('SRV-003', 'Seguro de carga por viagem', 'service', 'un', 180, 320),
        cat('PRD-001', 'Lona de cobertura 10x6m', 'product', 'un', 290, 480),
        cat('PRD-002', 'Cinta de amarração 10t', 'product', 'un', 85, 149),
      ]
    : [
        cat('SRV-001', 'Locação de guindaste 30t (diária)', 'service', 'diária', 2100, 3800),
        cat('SRV-002', 'Operador de guindaste (hora)', 'service', 'h', 75, 140),
        cat('SRV-003', 'Mobilização e desmobilização', 'service', 'un', 900, 1600),
        cat('SRV-004', 'Manutenção preventiva de munck', 'service', 'un', 1200, 2300),
        cat('PRD-001', 'Cabo de aço 12mm', 'product', 'm', 18.5, 32),
        cat('PRD-002', 'Mangueira hidráulica 1/2"', 'product', 'un', 140, 245),
        cat('PRD-003', 'Filtro de óleo hidráulico', 'product', 'un', 95, 168),
      ];
  const customers: QuoteCustomer[] = [
    { id: uid(), name: 'Construtora Horizonte LTDA', email: 'compras@horizonte.example' },
    { id: uid(), name: 'Metalúrgica Vale Forte S.A.', email: 'suprimentos@valeforte.example' },
    { id: uid(), name: 'Agro Campos Verdes', email: 'financeiro@camposverdes.example' },
    { id: uid(), name: 'Logística Rota Sul', email: 'contato@rotasul.example' },
  ];

  const item = (c: CatalogItem, quantity: number, discountPct = 0): QuoteItem => ({ ...itemFromCatalog(c), quantity, discountPct });
  const make = (
    n: number,
    customer: QuoteCustomer,
    title: string,
    items: QuoteItem[],
    status: QuoteStatus,
    daysAgo: number,
    extra: Partial<Quote> = {},
  ): Quote => {
    const created = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
    const history: QuoteHistoryEntry[] = [
      { id: uid(), at: created, userName: 'Administrador (demo)', action: 'created', summary: 'Orçamento criado', details: [] },
    ];
    if (status !== 'draft') {
      history.push({ id: uid(), at: created, userName: 'Administrador (demo)', action: 'sent', summary: 'Enviado ao cliente para aprovação', details: [] });
    }
    if (status === 'approved' || status === 'rejected') {
      history.push({
        id: uid(),
        at: now,
        userName: 'Administrador (demo)',
        action: 'status',
        summary: `Status: ${STATUS_LABEL.sent} → ${STATUS_LABEL[status]}`,
        details: extra.rejectionReason ? [extra.rejectionReason] : [],
      });
    }
    return {
      id: uid(),
      number: formatNumber(n),
      customerId: customer.id,
      customerName: customer.name,
      customerEmail: customer.email,
      title,
      validUntil: addDays(QUOTE_SETTINGS.validityDays - daysAgo),
      paymentTerms: '28 dias após emissão da nota',
      deliveryTerms: 'Conforme agenda acordada',
      notes: '',
      globalDiscountPct: 0,
      items,
      status,
      rejectionReason: null,
      sentAt: status === 'draft' ? null : created,
      decidedAt: status === 'approved' || status === 'rejected' ? now : null,
      createdAt: created,
      updatedAt: now,
      createdBy: 'Administrador (demo)',
      history,
      ...extra,
    };
  };

  const [c0, c1, c2, c3] = customers;
  const quotes = safe
    ? [
        make(1, c3, 'Transporte de máquinas — Curitiba/Joinville', [item(catalog[0], 420), item(catalog[2], 1)], 'approved', 20),
        make(2, c1, 'Transferência de bobinas com escolta', [item(catalog[0], 680), item(catalog[1], 2), item(catalog[4], 12)], 'sent', 4),
        make(3, c2, 'Frete de implementos agrícolas', [item(catalog[0], 260, 8), item(catalog[3], 2)], 'draft', 1),
      ]
    : [
        make(1, c0, 'Içamento de estrutura metálica — galpão 3', [item(catalog[0], 3), item(catalog[1], 24), item(catalog[2], 1)], 'approved', 25),
        make(2, c1, 'Manutenção preventiva da frota de munck', [item(catalog[3], 4), item(catalog[5], 6), item(catalog[6], 8)], 'rejected', 18, {
          rejectionReason: 'Cliente fechou com fornecedor local por prazo menor.',
        }),
        make(3, c2, 'Montagem de silo — locação com operador', [item(catalog[0], 5, 5), item(catalog[1], 40), item(catalog[2], 1)], 'sent', 3),
        make(4, c3, 'Troca de cabos e mangueiras — 2 guindastes', [item(catalog[4], 120, 10), item(catalog[5], 4)], 'draft', 0),
      ];
  return { seq: quotes.length, quotes, catalog, customers };
}
