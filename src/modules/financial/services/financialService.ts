import { DEMO_ENABLED } from '@/lib/demoAuth';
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
 * shortcut: títulos e notas no localStorage do navegador (por empresa) enquanto o banco não está
 * conectado, como em purchasesService. Ao conectar o Supabase, trocar o corpo destas funções pelas
 * tabelas da migração 0007_financial.sql — as assinaturas já são as que as telas usam.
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

export const financialService = {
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
    const amount = round2(Number(s.amount));
    if (!(amount > 0)) throw new Error('Informe o valor da baixa.');
    if (!s.date) throw new Error('Informe a data da baixa.');
    if (s.date > localToday()) throw new Error('A data da baixa não pode ser futura.');
    if (!s.method) throw new Error('Informe a forma de pagamento.');

    const diff = round2(amount - e.amount);
    const details = [`Data: ${dateBR(s.date)}`, `Valor: ${brl(amount)}`, `Forma: ${s.method}`];
    if (diff) details.push(diff > 0 ? `Juros/multa: ${brl(diff)}` : `Desconto: ${brl(-diff)}`);
    if (s.note.trim()) details.push(`Obs.: ${s.note.trim()}`);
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
