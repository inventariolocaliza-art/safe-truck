import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Image as ImageIcon, Loader2, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useCompany } from '@/contexts/CompanyContext';
import { useToast } from '@/contexts/ToastContext';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ActionModal } from '@/modules/quotes/components/QuoteModals';
import { ExportButton, StatCard, dateBR } from '@/modules/financial/components/FinanceParts';
import { localToday } from '@/modules/inventory/services/inventoryService';
import { settingsService } from '@/modules/settings/services/settingsService';
import { expensesService, type Actor } from '@/modules/expenses/services/expensesService';
import { displayStatus, exceedsLimit, monthUsage } from '@/modules/expenses/expenseMath';
import { ExpenseModal, ExpenseStatusBadge, ReceiptModal, blankExpense } from '@/modules/expenses/components/ExpenseParts';
import { CATEGORY_LABEL, STATUS_LABEL, type Expense, type ExpenseDraft } from '@/modules/expenses/types';
import { downloadExcel } from '@/utils/exportExcel';
import { formatCurrencyBRL } from '@/utils/formatters';

type Tab = 'mine' | 'approval';

export function ExpensesPage() {
  const { activeCompany, hasPermission } = useCompany();
  const companyId = activeCompany?.id ?? '';
  const { profile, user } = useAuth();
  const me: Actor = { id: user?.id ?? '', name: profile?.full_name || user?.email || 'Usuário' };
  const toast = useToast();
  const qc = useQueryClient();
  const can = {
    create: hasPermission('expenses', 'create'),
    approve: hasPermission('expenses', 'approve'),
    export: hasPermission('expenses', 'export'),
  };
  const [tab, setTab] = useState<Tab>(can.approve ? 'approval' : 'mine');

  const { data: expenses = [], isLoading } = useQuery({
    queryKey: ['expenses', companyId],
    queryFn: () => expensesService.list(companyId),
    enabled: Boolean(companyId),
  });
  // Limite mensal de cada usuário (Configurações > Usuários). Sem acesso à lista, segue sem limite.
  const { data: members = [] } = useQuery({
    queryKey: ['company-members', companyId],
    queryFn: () => settingsService.listMembers(companyId).catch(() => []),
    enabled: Boolean(companyId),
  });
  const { data: settings } = useQuery({
    queryKey: ['company-settings', companyId],
    queryFn: () => settingsService.getCompanySettings(companyId),
    enabled: Boolean(companyId),
  });
  const limitOf = (userId: string) => members.find((m) => m.user_id === userId)?.expense_monthly_limit ?? 0;

  const [draft, setDraft] = useState<ExpenseDraft | null>(null);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [viewing, setViewing] = useState<Expense | null>(null);
  const [deciding, setDeciding] = useState<{ expense: Expense; action: 'approve' | 'reject' | 'delete' } | null>(null);

  const done = (msg: string) => {
    void qc.invalidateQueries({ queryKey: ['expenses', companyId] });
    void qc.invalidateQueries({ queryKey: ['financial-entries'] });
    toast.success(msg);
  };
  const onError = (err: unknown) => toast.error(err instanceof Error ? err.message : 'Erro ao salvar.');

  const save = useMutation({
    mutationFn: (d: ExpenseDraft) => expensesService.save(companyId, d, me, editing?.id),
    onSuccess: () => {
      setDraft(null);
      done(editing ? 'Despesa corrigida.' : 'Despesa enviada para aprovação.');
    },
    onError,
  });
  const decide = useMutation({
    mutationFn: async ({ expense, action, note }: { expense: Expense; action: 'approve' | 'reject' | 'delete'; note: string }) => {
      if (action === 'approve') return expensesService.approve(companyId, expense.id, me);
      if (action === 'reject') return expensesService.reject(companyId, expense.id, me, note);
      return expensesService.remove(companyId, expense.id, me);
    },
    onSuccess: (_r, v) => {
      setDeciding(null);
      done(v.action === 'approve' ? 'Despesa aprovada e enviada ao Financeiro (contas a pagar).' : v.action === 'reject' ? 'Despesa reprovada.' : 'Despesa excluída.');
    },
    onError,
  });

  const openNew = () => {
    setEditing(null);
    setDraft(blankExpense());
  };
  const openEdit = (e: Expense) => {
    setEditing(e);
    setDraft({ date: e.date, category: e.category, amount: e.amount, description: e.description, trip: e.trip, receipt: e.receipt });
  };
  const limitWarning = (d: ExpenseDraft) => {
    const limit = limitOf(me.id);
    if (!exceedsLimit(expenses, { id: editing?.id ?? '', userId: me.id, date: d.date, amount: d.amount }, limit)) return null;
    const { used } = monthUsage(expenses, me.id, d.date, limit, editing?.id);
    return `Com esta despesa você passa do seu limite mensal de ${formatCurrencyBRL(limit)} (já usado: ${formatCurrencyBRL(used)}). Ela pode ser enviada, mas o aprovador verá o aviso.`;
  };

  const DECIDE_TEXT = {
    approve: { title: 'Aprovar despesa', confirm: 'Aprovar e enviar ao Financeiro', desc: (e: Expense) => `${e.userName} · ${formatCurrencyBRL(e.amount)}. Será criada uma conta a pagar (reembolso) no Financeiro.` },
    reject: { title: 'Reprovar despesa', confirm: 'Reprovar', desc: (e: Expense) => `${e.userName} · ${formatCurrencyBRL(e.amount)}. O funcionário verá o motivo.` },
    delete: { title: 'Excluir despesa', confirm: 'Excluir', desc: (e: Expense) => `${e.description} · ${formatCurrencyBRL(e.amount)}. Esta ação não pode ser desfeita.` },
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">Despesas de Funcionários</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Envio de comprovantes pelo celular, aprovação e reembolso pelo Financeiro.</p>
        </div>
        {can.create && (
          <button type="button" onClick={openNew} className="erp-btn-primary">
            <Plus className="h-4 w-4" />
            Nova despesa
          </button>
        )}
      </div>

      {can.approve && (
        <div className="flex gap-1 border-b border-slate-200 dark:border-slate-800" role="tablist">
          {(
            [
              ['approval', 'Aprovação'],
              ['mine', 'Minhas despesas'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={`-mb-px border-b-2 px-4 py-2.5 text-sm font-medium transition ${
                tab === key
                  ? 'border-brand-600 text-brand-700 dark:border-cyan-400 dark:text-white'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
        </div>
      ) : tab === 'approval' && can.approve ? (
        <ApprovalTab
          expenses={expenses}
          meId={me.id}
          limitOf={limitOf}
          canExport={can.export}
          onView={setViewing}
          onDecide={(expense, action) => setDeciding({ expense, action })}
        />
      ) : (
        <MineTab
          expenses={expenses.filter((e) => e.userId === me.id)}
          all={expenses}
          meId={me.id}
          limit={limitOf(me.id)}
          canCreate={can.create}
          onNew={openNew}
          onEdit={openEdit}
          onView={setViewing}
          onDelete={(expense) => setDeciding({ expense, action: 'delete' })}
        />
      )}

      <ExpenseModal
        draft={draft}
        editing={Boolean(editing)}
        requireReceipt={settings?.require_expense_receipt ?? true}
        limitWarning={limitWarning}
        pending={save.isPending}
        onClose={() => setDraft(null)}
        onSave={(d) => save.mutate(d)}
      />
      <ReceiptModal expense={viewing} onClose={() => setViewing(null)} />
      <ActionModal
        open={Boolean(deciding)}
        title={deciding ? DECIDE_TEXT[deciding.action].title : ''}
        description={deciding ? DECIDE_TEXT[deciding.action].desc(deciding.expense) : ''}
        confirmLabel={deciding ? DECIDE_TEXT[deciding.action].confirm : ''}
        noteLabel={deciding?.action === 'reject' ? 'Motivo da reprovação' : undefined}
        requireNote={deciding?.action === 'reject'}
        danger={deciding?.action !== 'approve'}
        pending={decide.isPending}
        onClose={() => setDeciding(null)}
        onConfirm={(note) => deciding && decide.mutate({ ...deciding, note })}
      />
    </div>
  );
}

/* ---------- Minhas despesas (tela do funcionário, pensada para o celular) ---------- */

function MineTab({
  expenses,
  all,
  meId,
  limit,
  canCreate,
  onNew,
  onEdit,
  onView,
  onDelete,
}: {
  expenses: Expense[];
  all: Expense[];
  meId: string;
  limit: number;
  canCreate: boolean;
  onNew: () => void;
  onEdit: (e: Expense) => void;
  onView: (e: Expense) => void;
  onDelete: (e: Expense) => void;
}) {
  const usage = monthUsage(all, meId, localToday(), limit);
  const pct = limit > 0 ? Math.min(100, (usage.used / limit) * 100) : 0;
  const pending = expenses.filter((e) => e.status === 'pending');
  const toReceive = expenses.filter((e) => e.status === 'approved' && !e.paidAt).reduce((s, e) => s + e.amount, 0);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="erp-card px-4 py-3">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Usado neste mês</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-slate-900 dark:text-white">{formatCurrencyBRL(usage.used)}</p>
          {limit > 0 ? (
            <>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <div className={`h-full rounded-full ${pct >= 100 ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-brand-600'}`} style={{ width: `${pct}%` }} />
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Limite {formatCurrencyBRL(limit)} · {usage.remaining! >= 0 ? `resta ${formatCurrencyBRL(usage.remaining!)}` : `passou ${formatCurrencyBRL(-usage.remaining!)}`}
              </p>
            </>
          ) : (
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Sem limite mensal definido</p>
          )}
        </div>
        <StatCard label="Aguardando aprovação" value={String(pending.length)} hint={formatCurrencyBRL(pending.reduce((s, e) => s + e.amount, 0))} />
        <StatCard label="A receber (aprovado)" value={formatCurrencyBRL(toReceive)} hint="Pago pelo Financeiro" tone={toReceive > 0 ? 'success' : 'default'} />
      </div>

      {expenses.length === 0 ? (
        <EmptyState
          title="Nenhuma despesa enviada"
          description="Tire a foto do comprovante e envie a despesa para aprovação."
          action={
            canCreate ? (
              <button type="button" onClick={onNew} className="erp-btn-primary">
                <Plus className="h-4 w-4" />
                Nova despesa
              </button>
            ) : undefined
          }
        />
      ) : (
        <ul className="space-y-2">
          {expenses.map((e) => (
            <li key={e.id} className="erp-card flex flex-wrap items-start justify-between gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-slate-900 dark:text-white">{e.description}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {dateBR(e.date)} · {CATEGORY_LABEL[e.category]}
                  {e.trip && ` · ${e.trip}`}
                </p>
                {e.status === 'rejected' && <p className="mt-1 text-xs text-red-600 dark:text-red-400">Motivo: {e.rejectReason}</p>}
                {e.paidAt && <p className="mt-1 text-xs text-emerald-600 dark:text-emerald-400">Reembolsado em {dateBR(e.paidAt)}</p>}
              </div>
              <div className="flex flex-col items-end gap-1.5">
                <span className="text-sm font-semibold tabular-nums text-slate-900 dark:text-white">{formatCurrencyBRL(e.amount)}</span>
                <ExpenseStatusBadge expense={e} />
                <div className="flex gap-1">
                  <IconBtn label="Ver comprovante" onClick={() => onView(e)} icon={ImageIcon} />
                  {e.status === 'pending' && <IconBtn label="Corrigir" onClick={() => onEdit(e)} icon={Pencil} />}
                  {e.status === 'pending' && <IconBtn label="Excluir" onClick={() => onDelete(e)} icon={Trash2} danger />}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ---------- Aprovação (gestor / financeiro) ---------- */

type StatusFilter = 'pending' | 'approved' | 'paid' | 'rejected' | 'all';

function ApprovalTab({
  expenses,
  meId,
  limitOf,
  canExport,
  onView,
  onDecide,
}: {
  expenses: Expense[];
  meId: string;
  limitOf: (userId: string) => number;
  canExport: boolean;
  onView: (e: Expense) => void;
  onDecide: (e: Expense, action: 'approve' | 'reject') => void;
}) {
  const [status, setStatus] = useState<StatusFilter>('pending');
  const [person, setPerson] = useState('');
  const [search, setSearch] = useState('');
  const month = localToday().slice(0, 7);

  const people = useMemo(() => [...new Map(expenses.map((e) => [e.userId, e.userName])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR')), [expenses]);
  const rows = expenses.filter(
    (e) =>
      (status === 'all' || displayStatus(e) === status) &&
      (!person || e.userId === person) &&
      (!search || `${e.description} ${e.trip} ${e.userName}`.toLowerCase().includes(search.toLowerCase())),
  );
  const pending = expenses.filter((e) => e.status === 'pending');
  const approvedMonth = expenses.filter((e) => e.status === 'approved' && e.decidedAt?.slice(0, 7) === month);
  const awaitingPayment = expenses.filter((e) => e.status === 'approved' && !e.paidAt);
  const sum = (list: Expense[]) => formatCurrencyBRL(list.reduce((s, e) => s + e.amount, 0));

  const exportRows = () =>
    downloadExcel(
      `despesas-funcionarios-${localToday()}`,
      ['Data', 'Funcionário', 'Categoria', 'Descrição', 'Viagem/cliente', 'Valor', 'Situação', 'Analisado por', 'Motivo da reprovação', 'Reembolsado em'],
      rows.map((e) => [dateBR(e.date), e.userName, CATEGORY_LABEL[e.category], e.description, e.trip, e.amount, STATUS_LABEL[displayStatus(e)], e.decidedBy ?? '', e.rejectReason, e.paidAt ? dateBR(e.paidAt) : '']),
    );

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Aguardando aprovação" value={String(pending.length)} hint={sum(pending)} tone={pending.length > 0 ? 'danger' : 'default'} />
        <StatCard label="Aprovadas no mês" value={sum(approvedMonth)} hint={`${approvedMonth.length} despesas`} />
        <StatCard label="Aprovadas a reembolsar" value={sum(awaitingPayment)} hint="Em contas a pagar no Financeiro" />
      </div>

      <div className="flex flex-wrap gap-2">
        <select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)} className="erp-input w-auto" aria-label="Situação">
          <option value="pending">Aguardando aprovação</option>
          <option value="approved">Aprovadas (a reembolsar)</option>
          <option value="paid">Reembolsadas</option>
          <option value="rejected">Reprovadas</option>
          <option value="all">Todas</option>
        </select>
        <select value={person} onChange={(e) => setPerson(e.target.value)} className="erp-input w-auto" aria-label="Funcionário">
          <option value="">Todos os funcionários</option>
          {people.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar..." className="erp-input pl-9" aria-label="Buscar" />
        </div>
        {canExport && <ExportButton onClick={exportRows} disabled={rows.length === 0} />}
      </div>

      {rows.length === 0 ? (
        <EmptyState title={status === 'pending' ? 'Nada aguardando aprovação' : 'Nenhuma despesa encontrada'} description="Ajuste os filtros para ver outras despesas." />
      ) : (
        <div className="erp-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3 font-medium">Data</th>
                <th className="px-4 py-3 font-medium">Funcionário</th>
                <th className="px-4 py-3 font-medium">Despesa</th>
                <th className="px-4 py-3 text-right font-medium">Valor</th>
                <th className="px-4 py-3 font-medium">Situação</th>
                <th className="px-4 py-3 text-right font-medium">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((e) => {
                const over = e.status === 'pending' && exceedsLimit(expenses, e, limitOf(e.userId));
                const own = e.userId === meId;
                return (
                  <tr key={e.id} className="align-top">
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600 dark:text-slate-300">{dateBR(e.date)}</td>
                    <td className="px-4 py-3 text-slate-900 dark:text-white">{e.userName}</td>
                    <td className="px-4 py-3">
                      <p className="text-slate-900 dark:text-white">{e.description}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {CATEGORY_LABEL[e.category]}
                        {e.trip && ` · ${e.trip}`}
                      </p>
                      {e.status === 'rejected' && <p className="text-xs text-red-600 dark:text-red-400">Motivo: {e.rejectReason}</p>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <span className="font-semibold tabular-nums text-slate-900 dark:text-white">{formatCurrencyBRL(e.amount)}</span>
                      {over && (
                        <div className="mt-1">
                          <Badge variant="warning">Acima do limite mensal</Badge>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <ExpenseStatusBadge expense={e} />
                      {e.decidedBy && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">por {e.decidedBy}</p>}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        <IconBtn label="Ver comprovante" onClick={() => onView(e)} icon={ImageIcon} />
                        {e.status === 'pending' && !own && (
                          <>
                            <IconBtn label="Aprovar" onClick={() => onDecide(e, 'approve')} icon={Check} />
                            <IconBtn label="Reprovar" onClick={() => onDecide(e, 'reject')} icon={X} danger />
                          </>
                        )}
                        {e.status === 'pending' && own && <span className="self-center text-xs text-slate-400">sua despesa</span>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function IconBtn({ label, onClick, icon: Icon, danger = false }: { label: string; onClick: () => void; icon: typeof Check; danger?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`rounded-md p-1.5 transition ${
        danger ? 'text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50' : 'text-slate-400 hover:bg-slate-100 hover:text-brand-700 dark:hover:bg-slate-800 dark:hover:text-white'
      }`}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}
