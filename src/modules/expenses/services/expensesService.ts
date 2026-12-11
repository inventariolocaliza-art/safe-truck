import { DEMO_ENABLED } from '@/lib/demoAuth';
import { localToday } from '@/modules/inventory/services/inventoryService';
import { financialService } from '@/modules/financial/services/financialService';
import { settingsService } from '@/modules/settings/services/settingsService';
import { CATEGORY_LABEL, type Expense, type ExpenseDraft } from '@/modules/expenses/types';

/**
 * shortcut: despesas no localStorage do navegador (por empresa) enquanto o banco não está conectado,
 * como nos outros módulos; fotos em data URL (~80 KB cada), então o navegador comporta poucas centenas.
 * Ao conectar o Supabase, trocar o corpo destas funções pela tabela employee_expenses (0010) e as fotos
 * pelo bucket "receipts" — as assinaturas já são as que as telas usam.
 */

export interface Actor {
  id: string;
  name: string;
}

const storageKey = (companyId: string) => `elevatruck-demo-expenses:${companyId}`;
const nowIso = () => new Date().toISOString();
const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString('sv-SE');
};
/** Prazo para o Financeiro pagar o reembolso depois de aprovado. */
const REIMBURSEMENT_DAYS = 7;

function load(companyId: string): Expense[] {
  const raw = localStorage.getItem(storageKey(companyId));
  if (raw) return JSON.parse(raw) as Expense[];
  // Dados de exemplo só no modo demonstração; conectado ao banco começa vazio.
  const seeded = DEMO_ENABLED ? seed() : [];
  persist(companyId, seeded);
  return seeded;
}

function persist(companyId: string, rows: Expense[]) {
  try {
    localStorage.setItem(storageKey(companyId), JSON.stringify(rows));
  } catch {
    throw new Error('Sem espaço no navegador para mais fotos de comprovante. (No sistema com banco de dados isso não acontece.)');
  }
}

function find(rows: Expense[], id: string) {
  const e = rows.find((x) => x.id === id);
  if (!e) throw new Error('Despesa não encontrada.');
  return e;
}

/* ---------- Validação (o banco repete estas regras via CHECK/trigger) ---------- */

async function clean(companyId: string, d: ExpenseDraft): Promise<ExpenseDraft> {
  const draft = { ...d, description: d.description.trim(), trip: d.trip.trim(), amount: Math.round(Number(d.amount) * 100) / 100 };
  if (!draft.date) throw new Error('Informe a data da despesa.');
  if (draft.date > localToday()) throw new Error('A data não pode ser futura.');
  if (!(draft.category in CATEGORY_LABEL)) throw new Error('Selecione a categoria.');
  if (!(draft.amount > 0)) throw new Error('O valor deve ser maior que zero.');
  if (!draft.description) throw new Error('Descreva a despesa.');
  const settings = await settingsService.getCompanySettings(companyId);
  if ((settings?.require_expense_receipt ?? true) && !draft.receipt) throw new Error('Tire ou anexe a foto do comprovante.');
  return draft;
}

/* ---------- API ---------- */

export const expensesService = {
  /** Todas as despesas da empresa, mais recentes primeiro, com a data do reembolso vinda do Financeiro. */
  async list(companyId: string): Promise<Expense[]> {
    const rows = load(companyId);
    const entries = await financialService.listEntries(companyId, 'payable');
    const paid = new Map(entries.filter((e) => e.status === 'paid').map((e) => [e.id, e.settledAt]));
    return rows
      .map((e) => ({ ...e, paidAt: (e.financeEntryId && paid.get(e.financeEntryId)) || null }))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  },

  /** Lança (sem id) ou corrige uma despesa própria ainda aguardando aprovação. */
  async save(companyId: string, raw: ExpenseDraft, user: Actor, id?: string): Promise<Expense> {
    const draft = await clean(companyId, raw);
    const rows = load(companyId);
    if (id) {
      const e = find(rows, id);
      if (e.userId !== user.id) throw new Error('Só quem lançou a despesa pode corrigi-la.');
      if (e.status !== 'pending') throw new Error('Só é possível corrigir despesas aguardando aprovação.');
      Object.assign(e, draft);
      persist(companyId, rows);
      return e;
    }
    const e: Expense = {
      ...draft,
      id: crypto.randomUUID(),
      userId: user.id,
      userName: user.name,
      status: 'pending',
      decidedBy: null,
      decidedAt: null,
      rejectReason: '',
      financeEntryId: null,
      paidAt: null,
      createdAt: nowIso(),
    };
    persist(companyId, [e, ...rows]);
    return e;
  },

  /** Exclui uma despesa própria ainda aguardando aprovação. */
  async remove(companyId: string, id: string, user: Actor) {
    const rows = load(companyId);
    const e = find(rows, id);
    if (e.userId !== user.id) throw new Error('Só quem lançou a despesa pode excluí-la.');
    if (e.status !== 'pending') throw new Error('Despesa já analisada não pode ser excluída.');
    persist(companyId, rows.filter((x) => x.id !== id));
  },

  /** Aprova e gera o título a pagar (reembolso ao funcionário) no Financeiro. */
  async approve(companyId: string, id: string, approver: Actor): Promise<Expense> {
    const rows = load(companyId);
    const e = find(rows, id);
    if (e.status !== 'pending') throw new Error('Esta despesa já foi analisada.');
    if (e.userId === approver.id) throw new Error('Você não pode aprovar a própria despesa.');

    const categories = await settingsService.listFinancialCategories(companyId);
    const category =
      categories.find((c) => c.is_active && c.code === '2.03') ??
      categories.find((c) => c.is_active && c.type !== 'receivable' && /funcion/i.test(c.name));
    if (!category) throw new Error('Cadastre a categoria financeira "Despesas de Funcionários" em Configurações.');

    const today = localToday();
    const entry = await financialService.addReimbursement(
      companyId,
      {
        kind: 'payable',
        description: `Reembolso: ${CATEGORY_LABEL[e.category]} — ${e.description}`,
        partyId: e.userId,
        partyName: e.userName,
        categoryId: category.id,
        categoryName: category.name,
        document: `DESP-${e.id.slice(0, 8).toUpperCase()}`,
        amount: e.amount,
        issueDate: today,
        dueDate: addDays(today, REIMBURSEMENT_DAYS),
        notes: [e.trip && `Viagem/cliente: ${e.trip}`, `Data da despesa: ${e.date.split('-').reverse().join('/')}`].filter(Boolean).join(' · '),
      },
      approver.name,
      e.id,
    );
    Object.assign(e, { status: 'approved', decidedBy: approver.name, decidedAt: nowIso(), financeEntryId: entry.id });
    persist(companyId, rows);
    return e;
  },

  async reject(companyId: string, id: string, approver: Actor, reason: string): Promise<Expense> {
    const rows = load(companyId);
    const e = find(rows, id);
    if (e.status !== 'pending') throw new Error('Esta despesa já foi analisada.');
    if (e.userId === approver.id) throw new Error('Você não pode reprovar a própria despesa.');
    if (!reason.trim()) throw new Error('Informe o motivo da reprovação.');
    Object.assign(e, { status: 'rejected', decidedBy: approver.name, decidedAt: nowIso(), rejectReason: reason.trim() });
    persist(companyId, rows);
    return e;
  },
};

/* ---------- Dados de exemplo (mesmos usuários de Configurações > Usuários no modo demo) ---------- */

function seed(): Expense[] {
  const today = localToday();
  const people = [
    ['demo-user-jose', 'José Ribeiro'],
    ['demo-user-ana', 'Ana Costa'],
    ['demo-user-carla', 'Carla Mendes'],
    ['demo-admin', 'Administrador (demo)'],
  ] as const;
  const rows: Array<[person: number, daysAgo: number, cat: Expense['category'], amount: number, desc: string, trip: string, status: Expense['status'], reason?: string]> = [
    [0, 1, 'food', 68.9, 'Almoço na estrada', 'Entrega Construtora Horizonte — Campinas', 'pending'],
    [0, 1, 'toll', 42.3, 'Pedágios ida e volta', 'Entrega Construtora Horizonte — Campinas', 'pending'],
    [1, 2, 'lodging', 289, 'Hotel 1 diária', 'Manutenção munck — Metalúrgica Vale Forte', 'pending'],
    [1, 3, 'food', 54.5, 'Jantar', 'Manutenção munck — Metalúrgica Vale Forte', 'pending'],
    [2, 4, 'transport', 37.8, 'Uber até o cliente', 'Visita comercial Agro Campos Verdes', 'pending'],
    [0, 9, 'fuel', 350, 'Abastecimento caminhão de apoio', 'Atendimento Logística Rota Sul', 'approved'],
    [2, 12, 'parking', 25, 'Estacionamento centro', 'Reunião Construtora Horizonte', 'approved'],
    [1, 15, 'food', 180, 'Refeição da equipe (4 pessoas)', 'Montagem — Agro Campos Verdes', 'rejected', 'Sem nota fiscal legível; reenvie com o comprovante correto.'],
    [3, 3, 'food', 45, 'Almoço com cliente', 'Visita Metalúrgica Vale Forte', 'pending'],
  ];
  return rows.map(([p, daysAgo, category, amount, description, trip, status, reason]) => ({
    id: crypto.randomUUID(),
    userId: people[p][0],
    userName: people[p][1],
    date: addDays(today, -daysAgo),
    category,
    amount,
    description,
    trip,
    receipt: null, // exemplos sem foto (o localStorage tem pouco espaço)
    status,
    decidedBy: status === 'pending' ? null : 'Rafael Souza',
    decidedAt: status === 'pending' ? null : `${addDays(today, -daysAgo + 1)}T14:00:00.000Z`,
    rejectReason: reason ?? '',
    financeEntryId: null, // aprovadas de exemplo não têm título no Financeiro
    paidAt: null,
    createdAt: `${addDays(today, -daysAgo)}T20:00:00.000Z`,
  }));
}
