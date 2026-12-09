import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, CircleCheck, History, Loader2, Pencil, Plus, Search, Undo2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useCompany } from '@/contexts/CompanyContext';
import { useToast } from '@/contexts/ToastContext';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ActionModal } from '@/modules/quotes/components/QuoteModals';
import { quotesService } from '@/modules/quotes/services/quotesService';
import { settingsService } from '@/modules/settings/services/settingsService';
import { localToday } from '@/modules/inventory/services/inventoryService';
import { daysLate, displayStatus, round2 } from '@/modules/financial/financeMath';
import { financialService } from '@/modules/financial/services/financialService';
import { KIND_LABEL, STATUS_LABEL, type DisplayStatus, type EntryDraft, type EntryKind, type FinanceEntry } from '@/modules/financial/types';
import { EntryModal, EntryStatusBadge, ExportButton, HistoryModal, SettleModal, StatCard, dateBR } from '@/modules/financial/components/FinanceParts';
import { downloadExcel } from '@/utils/exportExcel';
import { formatCurrencyBRL } from '@/utils/formatters';

type Filter = 'all' | DisplayStatus;
const FILTERS: Filter[] = ['all', 'open', 'overdue', 'paid', 'cancelled'];
const sum = (rows: FinanceEntry[], pick: (e: FinanceEntry) => number = (e) => e.amount) => round2(rows.reduce((s, e) => s + pick(e), 0));

export function EntriesTab({ kind }: { kind: EntryKind }) {
  const { activeCompany, hasPermission } = useCompany();
  const companyId = activeCompany?.id ?? '';
  const { profile, user } = useAuth();
  const userName = profile?.full_name || user?.email || 'Usuário';
  const toast = useToast();
  const qc = useQueryClient();
  const L = KIND_LABEL[kind];
  const today = localToday();
  const monthStart = `${today.slice(0, 8)}01`;

  const [filter, setFilter] = useState<Filter>('all');
  const [party, setParty] = useState('');
  const [category, setCategory] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<FinanceEntry | null | 'new'>(null);
  const [settling, setSettling] = useState<FinanceEntry | null>(null);
  const [acting, setActing] = useState<{ entry: FinanceEntry; action: 'cancel' | 'reverse' } | null>(null);
  const [historyOf, setHistoryOf] = useState<FinanceEntry | null>(null);

  const { data: entries = [], isLoading } = useQuery({
    queryKey: ['financial-entries', companyId, kind],
    queryFn: () => financialService.listEntries(companyId, kind),
    enabled: Boolean(companyId),
  });
  const { data: parties = [] } = useQuery({
    queryKey: ['financial-parties', companyId, kind],
    queryFn: async () =>
      kind === 'payable'
        ? (await settingsService.listSuppliers(companyId)).filter((s) => s.is_active).map((s) => ({ id: s.id, name: s.name }))
        : (await quotesService.listCustomers(companyId)).map((c) => ({ id: c.id, name: c.name })),
    enabled: Boolean(companyId),
  });
  const { data: categories = [] } = useQuery({
    queryKey: ['financial-categories', companyId],
    queryFn: () => settingsService.listFinancialCategories(companyId),
    enabled: Boolean(companyId),
  });
  const kindCategories = categories.filter((c) => c.is_active && (c.type === kind || c.type === 'both')).map((c) => ({ id: c.id, name: c.name }));

  const done = (msg: string) => {
    void qc.invalidateQueries({ queryKey: ['financial-entries', companyId] });
    toast.success(msg);
  };
  const onError = (err: unknown) => toast.error(err instanceof Error ? err.message : 'Erro ao salvar.');

  const save = useMutation({
    mutationFn: (d: EntryDraft) => financialService.saveEntry(companyId, d, userName, editing && editing !== 'new' ? editing.id : undefined),
    onSuccess: () => {
      setEditing(null);
      done('Lançamento salvo.');
    },
    onError,
  });
  const settle = useMutation({
    mutationFn: (s: Parameters<typeof financialService.settle>[2]) => financialService.settle(companyId, settling!.id, s, userName),
    onSuccess: () => {
      setSettling(null);
      done('Baixa registrada.');
    },
    onError,
  });
  const act = useMutation({
    mutationFn: (note: string) =>
      acting!.action === 'cancel'
        ? financialService.cancelEntry(companyId, acting!.entry.id, userName, note)
        : financialService.reverseSettlement(companyId, acting!.entry.id, userName, note),
    onSuccess: () => {
      const msg = acting!.action === 'cancel' ? 'Lançamento cancelado.' : 'Baixa estornada.';
      setActing(null);
      done(msg);
    },
    onError,
  });

  const scoped = useMemo(() => {
    const term = search.trim().toLowerCase();
    return entries
      .filter((e) => !party || e.partyId === party)
      .filter((e) => !category || e.categoryId === category)
      .filter((e) => (!from || e.dueDate >= from) && (!to || e.dueDate <= to))
      .filter((e) => !term || `${e.description} ${e.partyName} ${e.document} ${e.categoryName}`.toLowerCase().includes(term));
  }, [entries, party, category, from, to, search]);
  const matches = (e: FinanceEntry, f: Filter) => f === 'all' || displayStatus(e, today) === f;
  const rows = scoped.filter((e) => matches(e, filter));

  const open = entries.filter((e) => displayStatus(e, today) === 'open');
  const overdue = entries.filter((e) => displayStatus(e, today) === 'overdue');
  const settledMonth = entries.filter((e) => e.status === 'paid' && e.settledAt! >= monthStart);
  const canUpdate = hasPermission('financial', 'update');
  const canCancel = hasPermission('financial', 'delete');

  const exportRows = () =>
    downloadExcel(
      `${kind === 'payable' ? 'contas-a-pagar' : 'contas-a-receber'}-${today}`,
      ['Vencimento', 'Descrição', L.party, 'Categoria', 'Documento', 'Emissão', 'Valor', 'Situação', 'Dias em atraso', 'Data da baixa', 'Valor da baixa', 'Forma'],
      rows.map((e) => {
        const s = displayStatus(e, today);
        return [e.dueDate, e.description, e.partyName, e.categoryName, e.document, e.issueDate, e.amount, STATUS_LABEL[kind][s], s === 'overdue' ? daysLate(e.dueDate, today) : '', e.settledAt, e.settledAmount, e.paymentMethod];
      }),
    );

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="A vencer" value={formatCurrencyBRL(sum(open))} hint={`${open.length} ${open.length === 1 ? 'título' : 'títulos'}`} />
        <StatCard
          label={kind === 'receivable' ? 'Inadimplência' : 'Vencidas'}
          value={formatCurrencyBRL(sum(overdue))}
          hint={`${overdue.length} ${overdue.length === 1 ? 'título' : 'títulos'} em atraso`}
          tone={overdue.length ? 'danger' : 'default'}
        />
        <StatCard label={`${L.settled} no mês`} value={formatCurrencyBRL(sum(settledMonth, (e) => e.settledAmount ?? e.amount))} hint={`${settledMonth.length} baixas`} tone="success" />
        <StatCard label="Total em aberto" value={formatCurrencyBRL(sum([...open, ...overdue]))} />
      </div>

      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              aria-pressed={filter === f}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                filter === f
                  ? 'border-brand-600 bg-brand-600 text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
              }`}
            >
              {f === 'all' ? 'Todas' : STATUS_LABEL[kind][f]} <span className="opacity-70">({scoped.filter((e) => matches(e, f)).length})</span>
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          {hasPermission('financial', 'export') && <ExportButton onClick={exportRows} disabled={!rows.length} />}
          {hasPermission('financial', 'create') && (
            <button type="button" onClick={() => setEditing('new')} className="erp-btn-primary">
              <Plus className="h-4 w-4" />
              {kind === 'payable' ? 'Nova despesa' : 'Novo recebimento'}
            </button>
          )}
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        <select aria-label={L.party} value={party} onChange={(e) => setParty(e.target.value)} className="erp-input">
          <option value="">{kind === 'payable' ? 'Todos os fornecedores' : 'Todos os clientes'}</option>
          {parties.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select aria-label="Categoria" value={category} onChange={(e) => setCategory(e.target.value)} className="erp-input">
          <option value="">Todas as categorias</option>
          {kindCategories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <input type="date" aria-label="Vencimento a partir de" title="Vencimento a partir de" value={from} onChange={(e) => setFrom(e.target.value)} className="erp-input" />
        <input type="date" aria-label="Vencimento até" title="Vencimento até" value={to} onChange={(e) => setTo(e.target.value)} className="erp-input" />
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
          <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Descrição ou documento..." className="erp-input pl-9" />
        </div>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState title="Nenhum lançamento encontrado" description="Ajuste os filtros ou cadastre um novo lançamento." />
      ) : (
        <div className="erp-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">Vencimento</th>
                  <th className="px-4 py-3">Descrição / {L.party.toLowerCase()}</th>
                  <th className="px-4 py-3">Categoria</th>
                  <th className="px-4 py-3 text-right">Valor</th>
                  <th className="px-4 py-3">Situação</th>
                  <th className="px-4 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
                {rows.map((e) => (
                  <tr key={e.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600 dark:text-slate-300">{dateBR(e.dueDate)}</td>
                    <td className="max-w-xs px-4 py-3">
                      <p className="truncate font-medium text-slate-900 dark:text-white">{e.description}</p>
                      <p className="truncate text-xs text-slate-500">
                        {e.partyName}
                        {e.document && ` · ${e.document}`}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{e.categoryName}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <p className="font-medium text-slate-900 dark:text-white">{formatCurrencyBRL(e.amount)}</p>
                      {e.status === 'paid' && (
                        <p className="text-xs text-slate-500">
                          {L.settled} {formatCurrencyBRL(e.settledAmount ?? e.amount)} em {dateBR(e.settledAt)}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <EntryStatusBadge entry={e} />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        {e.status === 'open' && canUpdate && (
                          <>
                            <button type="button" onClick={() => setSettling(e)} className="rounded-lg px-2 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-950/40">
                              <CircleCheck className="mr-1 inline h-3.5 w-3.5" />
                              Baixar
                            </button>
                            <IconBtn label="Editar" onClick={() => setEditing(e)} icon={Pencil} />
                          </>
                        )}
                        {e.status === 'paid' && canUpdate && <IconBtn label="Estornar baixa" onClick={() => setActing({ entry: e, action: 'reverse' })} icon={Undo2} />}
                        {e.status === 'open' && canCancel && <IconBtn label="Cancelar" onClick={() => setActing({ entry: e, action: 'cancel' })} icon={Ban} />}
                        <IconBtn label="Histórico" onClick={() => setHistoryOf(e)} icon={History} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-slate-200 text-sm dark:border-slate-800">
                <tr>
                  <td colSpan={3} className="px-4 py-3 text-right text-slate-500">
                    Total exibido (sem canceladas)
                  </td>
                  <td className="px-4 py-3 text-right font-semibold text-slate-900 dark:text-white">{formatCurrencyBRL(sum(rows.filter((e) => e.status !== 'cancelled')))}</td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      <EntryModal
        open={editing !== null}
        kind={kind}
        editing={editing === 'new' ? null : editing}
        parties={parties}
        categories={kindCategories}
        pending={save.isPending}
        onClose={() => setEditing(null)}
        onSave={(d) => save.mutate(d)}
      />
      <SettleModal entry={settling} pending={settle.isPending} onClose={() => setSettling(null)} onConfirm={(s) => settle.mutate(s)} />
      <ActionModal
        open={acting !== null}
        title={acting?.action === 'cancel' ? 'Cancelar lançamento' : 'Estornar baixa'}
        description={acting ? `${acting.entry.description} · ${formatCurrencyBRL(acting.entry.amount)}` : ''}
        confirmLabel={acting?.action === 'cancel' ? 'Cancelar lançamento' : 'Estornar'}
        noteLabel="Motivo"
        requireNote
        danger
        pending={act.isPending}
        onClose={() => setActing(null)}
        onConfirm={(note) => act.mutate(note)}
      />
      <HistoryModal title={historyOf ? historyOf.description : null} history={historyOf?.history ?? []} onClose={() => setHistoryOf(null)} />
    </div>
  );
}

function IconBtn({ label, onClick, icon: Icon }: { label: string; onClick: () => void; icon: typeof Pencil }) {
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200">
      <Icon className="h-4 w-4" />
    </button>
  );
}
