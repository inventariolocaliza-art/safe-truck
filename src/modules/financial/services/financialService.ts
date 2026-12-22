import { DEMO_ENABLED } from '@/lib/demoAuth';
import { supabase } from '@/lib/supabase';
import { db, must, profileNames, type Row } from '@/lib/db';
import { localToday } from '@/modules/inventory/services/inventoryService';
import { quotesService } from '@/modules/quotes/services/quotesService';
import { settingsService } from '@/modules/settings/services/settingsService';
import { round2 } from '@/modules/financial/financeMath';
import {
  INVOICE_STATUS_LABEL,
  KIND_LABEL,
  type EntryDraft,
  type EntryKind,
  type FinanceEntry,
  type HistoryEntry,
  type Invoice,
  type InvoiceDraft,
  type Settlement,
} from '@/modules/financial/types';

/**
 * Modo demonstração: títulos e notas no localStorage. Conectado: tabelas da migração 0007_financial.sql
 * (baixa, estorno, cancelamento e nota → conta a receber validados por trigger no banco).
 */

interface Store {
  entries: FinanceEntry[];
  invoices: Invoice[];
}

const storageKey = (companyId: string) => `elevatruck-demo-financial:${companyId}`;
const uid = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dateBR = (d: string) => d.split('-').reverse().join('/');
const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString('sv-SE');
};

async function load(companyId: string): Promise<Store> {
  const raw = localStorage.getItem(storageKey(companyId));
  if (raw) return JSON.parse(raw) as Store;
  // Dados de exemplo só no modo demonstração; conectado ao banco começa vazio.
  const seeded = DEMO_ENABLED ? await seed(companyId) : { entries: [], invoices: [] };
  persist(companyId, seeded);
  return seeded;
}

function persist(companyId: string, store: Store) {
  localStorage.setItem(storageKey(companyId), JSON.stringify(store));
}

const entry = (userName: string, summary: string, details: string[] = []): HistoryEntry => ({
  id: uid(),
  at: nowIso(),
  userName,
  summary,
  details,
});

function findEntry(store: Store, id: string) {
  const e = store.entries.find((x) => x.id === id);
  if (!e) throw new Error('Lançamento não encontrado.');
  return e;
}

/* ---------- Validação (o banco repete estas regras via CHECK/trigger) ---------- */

function validateEntry(d: EntryDraft) {
  if (!d.description) throw new Error('Informe a descrição.');
  if (!d.partyId) throw new Error(`Selecione o ${KIND_LABEL[d.kind].party.toLowerCase()}.`);
  if (!d.categoryId) throw new Error('Selecione a categoria.');
  if (!(d.amount > 0)) throw new Error('O valor deve ser maior que zero.');
  if (!d.issueDate || !d.dueDate) throw new Error('Informe a emissão e o vencimento.');
  if (d.dueDate < d.issueDate) throw new Error('O vencimento não pode ser antes da emissão.');
}

const cleanEntry = (d: EntryDraft): EntryDraft => ({
  ...d,
  description: d.description.trim(),
  document: d.document.trim(),
  notes: d.notes.trim(),
  amount: round2(Number(d.amount)),
});

function describeChanges(a: EntryDraft, b: EntryDraft): string[] {
  const out: string[] = [];
  const field = (label: string, x: string, y: string) => {
    if (x !== y) out.push(`${label}: "${x || '—'}" → "${y || '—'}"`);
  };
  field('Descrição', a.description, b.description);
  field(KIND_LABEL[a.kind].party, a.partyName, b.partyName);
  field('Categoria', a.categoryName, b.categoryName);
  field('Documento', a.document, b.document);
  field('Emissão', dateBR(a.issueDate), dateBR(b.issueDate));
  field('Vencimento', dateBR(a.dueDate), dateBR(b.dueDate));
  field('Observações', a.notes, b.notes);
  if (a.amount !== b.amount) out.push(`Valor: ${brl(a.amount)} → ${brl(b.amount)}`);
  return out;
}

function newEntry(draft: EntryDraft, userName: string, invoiceId: string | null = null, extra: string[] = []): FinanceEntry {
  const now = nowIso();
  return {
    ...draft,
    id: uid(),
    status: 'open',
    settledAt: null,
    settledAmount: null,
    paymentMethod: null,
    invoiceId,
    createdAt: now,
    updatedAt: now,
    history: [entry(userName, 'Lançamento criado', [`${KIND_LABEL[draft.kind].party}: ${draft.partyName}`, `Valor: ${brl(draft.amount)}`, `Vencimento: ${dateBR(draft.dueDate)}`, ...extra])],
  };
}

function cleanInvoice(d: InvoiceDraft) {
  const draft = { ...d, description: d.description.trim(), number: d.number.trim(), series: d.series.trim(), accessKey: d.accessKey.replace(/\s/g, ''), protocol: d.protocol.trim(), amount: round2(Number(d.amount)) };
  if (!draft.customerId) throw new Error('Selecione o cliente.');
  if (!draft.description) throw new Error('Informe a descrição dos serviços/produtos.');
  if (!(draft.amount > 0)) throw new Error('O valor deve ser maior que zero.');
  if (!draft.issueDate || !draft.dueDate) throw new Error('Informe a emissão e o vencimento.');
  if (draft.dueDate < draft.issueDate) throw new Error('O vencimento não pode ser antes da emissão.');
  if (draft.source === 'external') {
    if (!draft.number) throw new Error('Informe o número da nota emitida.');
    if (draft.model === 'nfe' && !/^\d{44}$/.test(draft.accessKey)) throw new Error('A chave de acesso da NF-e tem 44 dígitos.');
  }
  return draft;
}

function checkSettlement(s: Settlement) {
  const amount = round2(Number(s.amount));
  if (!(amount > 0)) throw new Error('Informe o valor da baixa.');
  if (!s.date) throw new Error('Informe a data da baixa.');
  if (s.date > localToday()) throw new Error('A data da baixa não pode ser futura.');
  if (!s.method) throw new Error('Informe a forma de pagamento.');
  return amount;
}

function settlementDetails(s: Settlement, amount: number, original: number) {
  const diff = round2(amount - original);
  const details = [`Data: ${dateBR(s.date)}`, `Valor: ${brl(amount)}`, `Forma: ${s.method}`];
  if (diff) details.push(diff > 0 ? `Juros/multa: ${brl(diff)}` : `Desconto: ${brl(-diff)}`);
  if (s.note.trim()) details.push(`Obs.: ${s.note.trim()}`);
  return details;
}

/* ---------- Provedor fiscal ---------- */

interface ProviderResult {
  status: 'authorized' | 'rejected';
  number: string;
  series: string;
  accessKey: string;
  protocol: string;
  reason: string;
}

/**
 * Emissão via provedor de NF-e/NFS-e (Focus NFe, PlugNotas, eNotas…).
 * shortcut: simulado — autoriza na hora e gera número, chave e protocolo fictícios. A integração real
 * vai numa Supabase Edge Function (o token do provedor não pode ficar no navegador) que recebe a nota,
 * chama a API do provedor e devolve este mesmo ProviderResult; status 'processing' fica até o webhook.
 */
async function issueWithProvider(store: Store, inv: Invoice): Promise<ProviderResult> {
  const issued = store.invoices.filter((i) => i.source === 'api' && i.model === inv.model && i.number).length;
  const digits = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');
  return {
    status: 'authorized',
    number: String(issued + 1).padStart(6, '0'),
    series: '1',
    accessKey: inv.model === 'nfe' ? digits(44) : '',
    protocol: digits(15),
    reason: '',
  };
}

/* ---------- API ---------- */

const localFinancial = {
  async listEntries(companyId: string, kind?: EntryKind): Promise<FinanceEntry[]> {
    const { entries } = await load(companyId);
    return entries.filter((e) => !kind || e.kind === kind).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  },

  /** Cria (sem id) ou edita um título em aberto. */
  async saveEntry(companyId: string, raw: EntryDraft, userName: string, id?: string): Promise<FinanceEntry> {
    const draft = cleanEntry(raw);
    validateEntry(draft);
    const store = await load(companyId);
    if (!id) {
      const e = newEntry(draft, userName);
      store.entries.push(e);
      persist(companyId, store);
      return e;
    }
    const e = findEntry(store, id);
    if (e.status !== 'open') throw new Error('Só é possível editar lançamentos em aberto.');
    if (e.invoiceId && (draft.amount !== e.amount || draft.partyId !== e.partyId)) {
      throw new Error('Valor e cliente vêm da nota fiscal; cancele a nota para alterar.');
    }
    if (e.expenseId && (draft.amount !== e.amount || draft.partyId !== e.partyId)) {
      throw new Error('Valor e funcionário vêm da despesa aprovada e não podem ser alterados aqui.');
    }
    const changes = describeChanges(e, draft);
    if (changes.length === 0) return e;
    Object.assign(e, draft, { updatedAt: nowIso() });
    e.history.push(entry(userName, 'Lançamento alterado', changes));
    persist(companyId, store);
    return e;
  },

  /** Reembolso de despesa de funcionário aprovada: título a pagar ao funcionário (módulo Despesas). */
  async addReimbursement(companyId: string, raw: EntryDraft, userName: string, expenseId: string): Promise<FinanceEntry> {
    const draft = cleanEntry(raw);
    validateEntry(draft);
    const store = await load(companyId);
    if (store.entries.some((x) => x.expenseId === expenseId)) throw new Error('Esta despesa já foi lançada no Financeiro.');
    const e: FinanceEntry = { ...newEntry(draft, userName, null, ['Origem: despesa de funcionário aprovada']), expenseId };
    store.entries.push(e);
    persist(companyId, store);
    return e;
  },

  /** Baixa de pagamento/recebimento. O valor pode diferir do título (juros, multa, desconto). */
  async settle(companyId: string, id: string, s: Settlement, userName: string): Promise<FinanceEntry> {
    const store = await load(companyId);
    const e = findEntry(store, id);
    if (e.status !== 'open') throw new Error('Este lançamento não está em aberto.');
    const amount = checkSettlement(s);
    const details = settlementDetails(s, amount, e.amount);
    Object.assign(e, { status: 'paid', settledAt: s.date, settledAmount: amount, paymentMethod: s.method, updatedAt: nowIso() });
    e.history.push(entry(userName, e.kind === 'payable' ? 'Pagamento baixado' : 'Recebimento baixado', details));
    persist(companyId, store);
    return e;
  },

  /** Desfaz uma baixa lançada por engano: o título volta a ficar em aberto. */
  async reverseSettlement(companyId: string, id: string, userName: string, note: string): Promise<FinanceEntry> {
    const store = await load(companyId);
    const e = findEntry(store, id);
    if (e.status !== 'paid') throw new Error('Este lançamento não está baixado.');
    if (!note.trim()) throw new Error('Informe o motivo do estorno.');
    const details = [`Baixa desfeita: ${dateBR(e.settledAt!)} · ${brl(e.settledAmount!)} · ${e.paymentMethod}`, `Motivo: ${note.trim()}`];
    Object.assign(e, { status: 'open', settledAt: null, settledAmount: null, paymentMethod: null, updatedAt: nowIso() });
    e.history.push(entry(userName, 'Baixa estornada', details));
    persist(companyId, store);
    return e;
  },

  async cancelEntry(companyId: string, id: string, userName: string, note: string): Promise<FinanceEntry> {
    const store = await load(companyId);
    const e = findEntry(store, id);
    if (e.status !== 'open') throw new Error('Só é possível cancelar lançamentos em aberto (estorne a baixa antes).');
    if (!note.trim()) throw new Error('Informe o motivo do cancelamento.');
    Object.assign(e, { status: 'cancelled', updatedAt: nowIso() });
    e.history.push(entry(userName, 'Lançamento cancelado', [`Motivo: ${note.trim()}`]));
    persist(companyId, store);
    return e;
  },

  /* ---------- Faturamento ---------- */

  async listInvoices(companyId: string): Promise<Invoice[]> {
    return [...(await load(companyId)).invoices].sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.createdAt.localeCompare(a.createdAt));
  },

  /**
   * Emite pelo provedor (source 'api') ou registra uma nota emitida fora do sistema ('external').
   * Autorizada, gera a conta a receber (se pedido) na categoria de receita.
   */
  async saveInvoice(companyId: string, d: InvoiceDraft, userName: string): Promise<Invoice> {
    const draft = cleanInvoice(d);

    const store = await load(companyId);
    if (draft.source === 'external' && store.invoices.some((i) => i.model === draft.model && i.number === draft.number && i.series === draft.series && i.status !== 'cancelled')) {
      throw new Error(`Já existe a nota ${draft.number} série ${draft.series || '—'} registrada.`);
    }
    const now = nowIso();
    const { createReceivable, ...fields } = draft;
    const inv: Invoice = { ...fields, status: 'processing', statusReason: '', receivableId: null, createdAt: now, updatedAt: now, id: uid(), history: [] };

    if (draft.source === 'api') {
      inv.history.push(entry(userName, 'Enviada ao provedor fiscal', [`Valor: ${brl(inv.amount)}`]));
      const r = await issueWithProvider(store, inv);
      Object.assign(inv, { status: r.status, number: r.number, series: r.series, accessKey: r.accessKey, protocol: r.protocol, statusReason: r.reason });
      inv.history.push(
        entry('Provedor fiscal', r.status === 'authorized' ? `Nota ${r.number} autorizada` : 'Nota rejeitada', r.status === 'authorized' ? [`Protocolo: ${r.protocol}`] : [r.reason]),
      );
    } else {
      inv.status = 'authorized';
      inv.history.push(entry(userName, `Nota ${inv.number} registrada (emitida externamente)`, [`Valor: ${brl(inv.amount)}`]));
    }

    if (inv.status === 'authorized' && createReceivable) {
      const categories = await settingsService.listFinancialCategories(companyId);
      const cat = categories.find((c) => c.is_active && c.type !== 'payable');
      if (!cat) throw new Error('Cadastre uma categoria de receita em Configurações para gerar a conta a receber.');
      const label = `${inv.model === 'nfe' ? 'NF-e' : 'NFS-e'} ${inv.number}`;
      const rec = newEntry(
        { kind: 'receivable', description: `${label} — ${inv.description}`, partyId: inv.customerId, partyName: inv.customerName, categoryId: cat.id, categoryName: cat.name, document: label, amount: inv.amount, issueDate: inv.issueDate, dueDate: inv.dueDate, notes: '' },
        userName,
        inv.id,
        [`Gerado pelo faturamento (${label})`],
      );
      store.entries.push(rec);
      inv.receivableId = rec.id;
      inv.history.push(entry(userName, 'Conta a receber gerada', [`Vencimento: ${dateBR(rec.dueDate)}`]));
    }
    store.invoices.push(inv);
    persist(companyId, store);
    return inv;
  },

  /** Cancela a nota e a conta a receber que ela gerou (se ainda em aberto). */
  async cancelInvoice(companyId: string, id: string, userName: string, reason: string): Promise<Invoice> {
    const store = await load(companyId);
    const inv = store.invoices.find((x) => x.id === id);
    if (!inv) throw new Error('Nota não encontrada.');
    if (inv.status === 'cancelled') throw new Error('A nota já está cancelada.');
    if (reason.trim().length < 15) throw new Error('A justificativa do cancelamento precisa de pelo menos 15 caracteres (exigência da SEFAZ).');
    const rec = inv.receivableId ? store.entries.find((e) => e.id === inv.receivableId) : undefined;
    if (rec?.status === 'paid') throw new Error('A conta a receber desta nota já foi baixada; estorne o recebimento antes.');

    // shortcut: notas por API são canceladas também no provedor pela Edge Function; aqui só o registro.
    const now = nowIso();
    const from = INVOICE_STATUS_LABEL[inv.status];
    Object.assign(inv, { status: 'cancelled', statusReason: reason.trim(), updatedAt: now });
    inv.history.push(entry(userName, 'Nota cancelada', [`Situação anterior: ${from}`, `Justificativa: ${reason.trim()}`]));
    if (rec?.status === 'open') {
      Object.assign(rec, { status: 'cancelled', updatedAt: now });
      rec.history.push(entry(userName, 'Lançamento cancelado', [`Nota ${inv.number} cancelada: ${reason.trim()}`]));
    }
    persist(companyId, store);
    return inv;
  },
};

/** Demo: conta a receber da OS finalizada (no banco quem faz é os_bill, migração 0031). */
export async function billOrderDemo(companyId: string, o: { number: string; title: string; customerId: string | null; customerName: string; amount: number }, userName: string) {
  if (!(o.amount > 0)) return null;
  const cat = (await settingsService.listFinancialCategories(companyId)).find((c) => c.is_active && c.type !== 'payable');
  if (!cat) throw new Error('Cadastre uma categoria de receita em Configurações para gerar a conta a receber.');
  const store = await load(companyId);
  const today = localToday();
  const rec = newEntry(
    { kind: 'receivable', description: `${o.number} — ${o.title}`, partyId: o.customerId ?? '', partyName: o.customerName, categoryId: cat.id, categoryName: cat.name, document: o.number, amount: o.amount, issueDate: today, dueDate: addDays(today, 30), notes: '' },
    userName,
    null,
    [`Origem: ${o.number} finalizada`],
  );
  store.entries.push(rec);
  persist(companyId, store);
  return rec.id;
}

/* ---------- Banco (Supabase) ---------- */

async function withHistory(rows: Row[]) {
  return profileNames(rows.flatMap((r) => ((r.financial_events ?? []) as Row[]).map((e) => e.user_id)));
}
const historyOf = (r: Row, names: Map<string, string>): HistoryEntry[] =>
  ((r.financial_events ?? []) as Row[])
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map((e) => ({ id: e.id, at: e.created_at, userName: e.user_id ? names.get(e.user_id) ?? 'Usuário' : 'Sistema', summary: e.summary, details: e.details ?? [] }));

const ENTRY_SELECT = '*, category:financial_categories(name), financial_events(*)';
const INVOICE_SELECT = '*, financial_entries(id), financial_events(*)';

const toEntry = (r: Row, names: Map<string, string>): FinanceEntry => ({
  id: r.id,
  kind: r.kind,
  description: r.description,
  partyId: r.supplier_id ?? r.customer_id ?? '',
  partyName: r.party_name,
  categoryId: r.category_id,
  categoryName: r.category?.name ?? '',
  document: r.document,
  amount: Number(r.amount),
  issueDate: r.issue_date,
  dueDate: r.due_date,
  notes: r.notes,
  status: r.status,
  settledAt: r.settled_at,
  settledAmount: r.settled_amount === null ? null : Number(r.settled_amount),
  paymentMethod: r.payment_method,
  invoiceId: r.invoice_id,
  expenseId: r.expense_id ?? null,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  history: historyOf(r, names),
});

/** Função da Vercel que fala com a Receita (Sefin Nacional) usando o certificado A1 da empresa. */
async function nfseApi(action: 'issue' | 'cancel' | 'pdf', invoiceId: string, reason?: string): Promise<Response> {
  const { data } = await supabase.auth.getSession();
  const res = await fetch('/api/nfse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token ?? ''}` },
    body: JSON.stringify({ action, invoiceId, reason }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'Não foi possível falar com a Receita.');
  return res;
}

/** Conta a receber ligada à nota (nota externa registrada ou NFS-e autorizada). */
async function createInvoiceReceivable(companyId: string, invoiceId: string, f: { model: string; number: string; description: string; customerId: string; customerName: string; amount: number; issueDate: string; dueDate: string }) {
  const categories = await settingsService.listFinancialCategories(companyId);
  const cat = categories.find((c) => c.is_active && c.type !== 'payable');
  if (!cat) throw new Error('Nota registrada, mas sem categoria de receita para a conta a receber. Cadastre uma em Configurações.');
  const label = `${f.model === 'nfe' ? 'NF-e' : 'NFS-e'} ${f.number}`;
  const rec: EntryDraft = {
    kind: 'receivable', description: `${label} — ${f.description}`, partyId: f.customerId, partyName: f.customerName, categoryId: cat.id,
    categoryName: cat.name, document: label, amount: f.amount, issueDate: f.issueDate, dueDate: f.dueDate, notes: '',
  };
  await insertEntry(companyId, { ...entryRow(rec), invoice_id: invoiceId }, createdDetails(rec, [`Gerado pelo faturamento (${label})`]));
  await addFinEvent(companyId, { invoice_id: invoiceId }, 'Conta a receber gerada', [`Vencimento: ${dateBR(f.dueDate)}`]);
}

const orderLink = (f: { purchaseOrderId?: string | null }) => (f.purchaseOrderId ? { purchase_order_id: f.purchaseOrderId } : {});

/** NFS-e pelo sistema: grava a nota "em processamento", a função envia à Receita e grava autorizada ou rejeitada. */
async function issueNfse(companyId: string, draft: ReturnType<typeof cleanInvoice>): Promise<Invoice> {
  if (draft.model !== 'nfse') throw new Error('Pelo sistema só sai NFS-e. NF-e de produto: emita na SEFAZ e use "Registrar nota externa".');
  const { createReceivable, ...f } = draft;
  const created = await must<Row>(
    db.from('invoices')
      .insert({ company_id: companyId, source: 'api', model: 'nfse', customer_id: f.customerId, customer_name: f.customerName, description: f.description, amount: f.amount, issue_date: f.issueDate, due_date: f.dueDate, ...orderLink(f) })
      .select('id')
      .single(),
  );
  try {
    await nfseApi('issue', created.id);
  } catch (err) {
    await addFinEvent(companyId, { invoice_id: created.id }, 'NFS-e recusada', [err instanceof Error ? err.message : String(err)]).catch(() => undefined);
    throw err;
  }
  const inv = await getInvoice(companyId, created.id);
  await addFinEvent(companyId, { invoice_id: inv.id }, `NFS-e ${inv.number} autorizada pela Receita`, [`Chave: ${inv.accessKey}`, `Valor: ${brl(inv.amount)}`]);
  if (createReceivable) await createInvoiceReceivable(companyId, inv.id, { ...f, number: inv.number });
  return getInvoice(companyId, inv.id);
}

/** PDF (DANFSe) de uma NFS-e emitida pelo sistema. */
export async function downloadNfsePdf(invoiceId: string): Promise<Blob> {
  return (await nfseApi('pdf', invoiceId)).blob();
}

const toInvoice = (r: Row, names: Map<string, string>): Invoice => ({
  id: r.id,
  source: r.source,
  number: r.number,
  series: r.series,
  model: r.model,
  customerId: r.customer_id,
  customerName: r.customer_name,
  description: r.description,
  amount: Number(r.amount),
  issueDate: r.issue_date,
  dueDate: r.due_date,
  accessKey: r.access_key,
  protocol: r.protocol,
  status: r.status,
  statusReason: r.status_reason,
  purchaseOrderId: r.purchase_order_id ?? null,
  receivableId: ((r.financial_entries ?? []) as Row[])[0]?.id ?? null,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  history: historyOf(r, names),
});

async function addFinEvent(companyId: string, target: { entry_id: string } | { invoice_id: string }, summary: string, details: string[] = []) {
  await must(db.from('financial_events').insert({ company_id: companyId, ...target, summary, details }));
}

async function getEntry(companyId: string, id: string) {
  const r = await must<Row | null>(db.from('financial_entries').select(ENTRY_SELECT).eq('company_id', companyId).eq('id', id).maybeSingle());
  if (!r) throw new Error('Lançamento não encontrado.');
  return toEntry(r, await withHistory([r]));
}

async function getInvoice(companyId: string, id: string) {
  const r = await must<Row | null>(db.from('invoices').select(INVOICE_SELECT).eq('company_id', companyId).eq('id', id).maybeSingle());
  if (!r) throw new Error('Nota não encontrada.');
  return toInvoice(r, await withHistory([r]));
}

const entryRow = (d: EntryDraft) => ({
  kind: d.kind,
  description: d.description,
  supplier_id: d.kind === 'payable' ? d.partyId : null,
  customer_id: d.kind === 'receivable' ? d.partyId : null,
  party_name: d.partyName,
  category_id: d.categoryId,
  document: d.document,
  amount: d.amount,
  issue_date: d.issueDate,
  due_date: d.dueDate,
  notes: d.notes,
});

async function insertEntry(companyId: string, row: Row, summaryDetails: string[]) {
  const created = await must<Row>(db.from('financial_entries').insert({ ...row, company_id: companyId }).select('id').single());
  await addFinEvent(companyId, { entry_id: created.id }, 'Lançamento criado', summaryDetails);
  return created.id as string;
}

const createdDetails = (d: EntryDraft, extra: string[] = []) => [
  `${KIND_LABEL[d.kind].party}: ${d.partyName}`,
  `Valor: ${brl(d.amount)}`,
  `Vencimento: ${dateBR(d.dueDate)}`,
  ...extra,
];

const dbFinancial: typeof localFinancial = {
  async listEntries(companyId, kind) {
    let q = db.from('financial_entries').select(ENTRY_SELECT).eq('company_id', companyId);
    if (kind) q = q.eq('kind', kind);
    const rows = await must(q.order('due_date'));
    const names = await withHistory(rows);
    return rows.map((r) => toEntry(r, names));
  },

  // Só edita em aberto e valor/cliente de nota travados: trigger financial_entries_guard_update.
  async saveEntry(companyId, raw, _userName, id) {
    const draft = cleanEntry(raw);
    validateEntry(draft);
    if (!id) return getEntry(companyId, await insertEntry(companyId, entryRow(draft), createdDetails(draft)));
    const before = await getEntry(companyId, id);
    if (before.expenseId && (draft.amount !== before.amount || draft.partyId !== before.partyId)) {
      throw new Error('Valor e funcionário vêm da despesa aprovada e não podem ser alterados aqui.');
    }
    const changes = describeChanges(before, draft);
    if (changes.length === 0) return before;
    const row = entryRow(draft);
    // Reembolso: o "favorecido" é o funcionário (expense_id), não um fornecedor.
    if (before.expenseId) row.supplier_id = null;
    await must(db.from('financial_entries').update(row).eq('id', id));
    await addFinEvent(companyId, { entry_id: id }, 'Lançamento alterado', changes);
    return getEntry(companyId, id);
  },

  async addReimbursement(companyId, raw, _userName, expenseId) {
    const draft = cleanEntry(raw);
    validateEntry(draft);
    const row = { ...entryRow(draft), supplier_id: null, expense_id: expenseId };
    return getEntry(companyId, await insertEntry(companyId, row, createdDetails(draft, ['Origem: despesa de funcionário aprovada'])));
  },

  async settle(companyId, id, s) {
    const e = await getEntry(companyId, id);
    if (e.status !== 'open') throw new Error('Este lançamento não está em aberto.');
    const amount = checkSettlement(s);
    await must(db.from('financial_entries').update({ status: 'paid', settled_at: s.date, settled_amount: amount, payment_method: s.method }).eq('id', id));
    await addFinEvent(companyId, { entry_id: id }, e.kind === 'payable' ? 'Pagamento baixado' : 'Recebimento baixado', settlementDetails(s, amount, e.amount));
    return getEntry(companyId, id);
  },

  async reverseSettlement(companyId, id, _userName, note) {
    const e = await getEntry(companyId, id);
    if (e.status !== 'paid') throw new Error('Este lançamento não está baixado.');
    if (!note.trim()) throw new Error('Informe o motivo do estorno.');
    await must(db.from('financial_entries').update({ status: 'open', settled_at: null, settled_amount: null, payment_method: null }).eq('id', id));
    await addFinEvent(companyId, { entry_id: id }, 'Baixa estornada', [`Baixa desfeita: ${dateBR(e.settledAt!)} · ${brl(e.settledAmount!)} · ${e.paymentMethod}`, `Motivo: ${note.trim()}`]);
    return getEntry(companyId, id);
  },

  async cancelEntry(companyId, id, _userName, note) {
    const e = await getEntry(companyId, id);
    if (e.status !== 'open') throw new Error('Só é possível cancelar lançamentos em aberto (estorne a baixa antes).');
    if (!note.trim()) throw new Error('Informe o motivo do cancelamento.');
    await must(db.from('financial_entries').update({ status: 'cancelled' }).eq('id', id));
    await addFinEvent(companyId, { entry_id: id }, 'Lançamento cancelado', [`Motivo: ${note.trim()}`]);
    return getEntry(companyId, id);
  },

  async listInvoices(companyId) {
    const rows = await must(db.from('invoices').select(INVOICE_SELECT).eq('company_id', companyId).order('issue_date', { ascending: false }).order('created_at', { ascending: false }));
    const names = await withHistory(rows);
    return rows.map((r) => toInvoice(r, names));
  },

  async saveInvoice(companyId, d) {
    const draft = cleanInvoice(d);
    if (draft.source === 'api') return issueNfse(companyId, draft);
    const { createReceivable, ...f } = draft;
    const created = await must<Row>(
      db
        .from('invoices')
        .insert({
          company_id: companyId, source: f.source, model: f.model, number: f.number, series: f.series, customer_id: f.customerId,
          customer_name: f.customerName, description: f.description, amount: f.amount, issue_date: f.issueDate, due_date: f.dueDate,
          access_key: f.accessKey, protocol: f.protocol, ...orderLink(f),
        })
        .select('id')
        .single(),
    );
    await addFinEvent(companyId, { invoice_id: created.id }, `Nota ${f.number} registrada (emitida externamente)`, [`Valor: ${brl(f.amount)}`]);
    if (createReceivable) await createInvoiceReceivable(companyId, created.id, { ...f, number: f.number });
    return getInvoice(companyId, created.id);
  },

  // Cancela também a conta a receber em aberto (trigger invoices_guard_update, na mesma transação).
  async cancelInvoice(companyId, id, _userName, reason) {
    const inv = await getInvoice(companyId, id);
    if (inv.status === 'cancelled') throw new Error('A nota já está cancelada.');
    if (reason.trim().length < 15) throw new Error('A justificativa do cancelamento precisa de pelo menos 15 caracteres (exigência da SEFAZ).');
    // NFS-e autorizada pelo sistema: cancela primeiro na Receita; a função grava o cancelamento depois
    if (inv.source === 'api' && inv.status === 'authorized' && inv.accessKey.length === 50) await nfseApi('cancel', id, reason.trim());
    else await must(db.from('invoices').update({ status: 'cancelled', status_reason: reason.trim() }).eq('id', id));
    await addFinEvent(companyId, { invoice_id: id }, 'Nota cancelada', [`Situação anterior: ${INVOICE_STATUS_LABEL[inv.status]}`, `Justificativa: ${reason.trim()}`]);
    return getInvoice(companyId, id);
  },
};

export const financialService: typeof localFinancial = DEMO_ENABLED ? localFinancial : dbFinancial;

/* ---------- Dados de exemplo (modo demo) ---------- */

async function seed(companyId: string): Promise<Store> {
  const [suppliers, customers, categories] = await Promise.all([
    settingsService.listSuppliers(companyId),
    quotesService.listCustomers(companyId),
    settingsService.listFinancialCategories(companyId),
  ]);
  const payCats = categories.filter((c) => c.type !== 'receivable');
  const recCat = categories.find((c) => c.type !== 'payable');
  if (!suppliers.length || !customers.length || !payCats.length || !recCat) return { entries: [], invoices: [] };

  const today = localToday();
  const user = 'Sistema (exemplo)';
  const make = (kind: EntryKind, i: number, description: string, amount: number, dueIn: number, paidIn?: number, extra = 0): FinanceEntry => {
    const party = kind === 'payable' ? suppliers[i % suppliers.length] : customers[i % customers.length];
    const cat = kind === 'payable' ? payCats[i % payCats.length] : recCat;
    const e = newEntry(
      { kind, description, partyId: party.id, partyName: party.name, categoryId: cat.id, categoryName: cat.name, document: '', amount, issueDate: addDays(today, dueIn - 30), dueDate: addDays(today, dueIn), notes: '' },
      user,
    );
    if (paidIn !== undefined) {
      Object.assign(e, { status: 'paid', settledAt: addDays(today, paidIn), settledAmount: round2(amount + extra), paymentMethod: 'PIX' });
      e.history.push(entry(user, kind === 'payable' ? 'Pagamento baixado' : 'Recebimento baixado'));
    }
    return e;
  };

  return {
    invoices: [],
    entries: [
      make('payable', 0, 'Peças hidráulicas — reposição', 4_380, -40, -40),
      make('payable', 1, 'Diesel S10 — frota novembro', 12_650.4, -20, -19),
      make('payable', 2, 'Manutenção preventiva cavalo 03', 2_900, -6),
      make('payable', 3, 'Aluguel do galpão', 7_500, -2),
      make('payable', 4, 'Seguro de carga — parcela 4/12', 1_840.9, 5),
      make('payable', 0, 'Filtros e lubrificantes', 1_215.3, 12),
      make('payable', 1, 'Pedágios — cartão TAG', 980, 18),
      make('receivable', 0, 'Frete Campinas → Uberlândia', 18_400, -45, -43, 0),
      make('receivable', 1, 'Frete de implementos agrícolas', 9_750, -35, -30, 48.75),
      make('receivable', 2, 'Transporte de carga fracionada', 6_200, -70),
      make('receivable', 3, 'Frete dedicado — contrato mensal', 22_000, -12),
      make('receivable', 0, 'Armazenagem — novembro', 3_400, -1),
      make('receivable', 1, 'Frete Rio Verde → Santos', 15_900, 8),
      make('receivable', 2, 'Frete refrigerado', 11_300, 21),
    ],
  };
}
