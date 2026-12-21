import { supabase } from '@/lib/supabase';
import { formatPlate, isValidPlate, normalizePlate } from '@/modules/fleet/services/fleetService';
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
 * shortcut: dados guardados no localStorage do navegador (por empresa) enquanto o banco não está
 * conectado. Ao conectar o Supabase, trocar o corpo destas funções por consultas às tabelas da
 * migração 0003_quotes.sql — a assinatura (async, mesmos tipos) já é a que as telas usam.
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

/* ---------- API ---------- */

export const quotesService = {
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
    if (!STATUS_TRANSITIONS[quote.status].includes(to)) {
      throw new Error(`Não é possível passar de "${STATUS_LABEL[quote.status]}" para "${STATUS_LABEL[to]}".`);
    }
    if (to === 'rejected' && !note?.trim()) throw new Error('Informe o motivo da reprovação.');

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
    const summary =
      to === 'sent'
        ? 'Enviado ao cliente para aprovação'
        : to === 'draft'
          ? 'Reaberto para revisão'
          : `Status: ${STATUS_LABEL[from]} → ${STATUS_LABEL[to]}`;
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
  async getByApprovalToken(token: string): Promise<{ companyId: string; quote: Quote }> {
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
        approved ? [`Assinado por ${signer} · CPF ${maskCpf(input.signerCpf)}`, 'Foto do rosto e assinatura registradas'] : [input.note.trim()],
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
};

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
