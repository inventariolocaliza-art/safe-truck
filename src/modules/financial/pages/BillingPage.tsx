import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, FileDown, FilePlus2, History, Loader2, Search, Send } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useCompany } from '@/contexts/CompanyContext';
import { useToast } from '@/contexts/ToastContext';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ActionModal } from '@/modules/quotes/components/QuoteModals';
import { NumInput } from '@/modules/quotes/components/NumInput';
import { quotesService } from '@/modules/quotes/services/quotesService';
import { localToday } from '@/modules/inventory/services/inventoryService';
import { round2, unbilledAmount } from '@/modules/financial/financeMath';
import { purchaseOrdersService } from '@/modules/purchaseOrders/services/purchaseOrdersService';
import { downloadNfsePdf, financialService } from '@/modules/financial/services/financialService';
import { INVOICE_STATUS_LABEL, type Invoice, type InvoiceDraft, type InvoiceSource, type InvoiceStatus } from '@/modules/financial/types';
import { EntryStatusBadge, ExportButton, Field, FormActions, HistoryModal, StatCard, dateBR, type Option } from '@/modules/financial/components/FinanceParts';
import { downloadExcel } from '@/utils/exportExcel';
import { formatCurrencyBRL } from '@/utils/formatters';

type Filter = 'all' | InvoiceStatus;
const FILTERS: Filter[] = ['all', 'authorized', 'processing', 'rejected', 'cancelled'];
const VARIANT = { processing: 'warning', authorized: 'success', rejected: 'danger', cancelled: 'neutral' } as const;
const modelLabel = (m: Invoice['model']) => (m === 'nfe' ? 'NF-e' : 'NFS-e');

export function BillingPage() {
  const { activeCompany, hasPermission } = useCompany();
  const companyId = activeCompany?.id ?? '';
  const { profile, user } = useAuth();
  const userName = profile?.full_name || user?.email || 'Usuário';
  const toast = useToast();
  const qc = useQueryClient();
  const today = localToday();
  const monthStart = `${today.slice(0, 8)}01`;

  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState<InvoiceSource | null>(null);
  const [cancelling, setCancelling] = useState<Invoice | null>(null);
  const [historyOf, setHistoryOf] = useState<Invoice | null>(null);

  const { data: invoices = [], isLoading } = useQuery({
    queryKey: ['invoices', companyId],
    queryFn: () => financialService.listInvoices(companyId),
    enabled: Boolean(companyId),
  });
  const { data: receivables = [] } = useQuery({
    queryKey: ['financial-entries', companyId, 'receivable'],
    queryFn: () => financialService.listEntries(companyId, 'receivable'),
    enabled: Boolean(companyId),
  });
  const { data: customers = [] } = useQuery({
    queryKey: ['financial-parties', companyId, 'receivable'],
    queryFn: async () => (await quotesService.listCustomers(companyId)).map((c) => ({ id: c.id, name: c.name })),
    enabled: Boolean(companyId),
  });
  const { data: orders = [] } = useQuery({
    queryKey: ['purchase-orders', companyId],
    queryFn: () => purchaseOrdersService.listOrders(companyId),
    enabled: Boolean(companyId),
  });
  const receivableById = new Map(receivables.map((r) => [r.id, r]));
  // OS finalizadas com valor ainda sem nota.
  const toBill = orders
    .map((o) => {
      const rec = receivableById.get(o.receivableId ?? '');
      return { id: o.id, number: o.number, title: o.quoteTitle, customerId: rec?.partyId ?? '', customerName: rec?.partyName ?? '', amount: unbilledAmount(o, rec, invoices) };
    })
    .filter((o) => o.amount > 0);

  const refresh = (msg: string) => {
    void qc.invalidateQueries({ queryKey: ['invoices', companyId] });
    void qc.invalidateQueries({ queryKey: ['financial-entries', companyId] });
    toast.success(msg);
  };
  const onError = (err: unknown) => toast.error(err instanceof Error ? err.message : 'Erro ao salvar.');

  const save = useMutation({
    mutationFn: (d: InvoiceDraft) => financialService.saveInvoice(companyId, d, userName),
    onSuccess: (inv) => {
      setCreating(null);
      refresh(inv.status === 'authorized' ? `${modelLabel(inv.model)} ${inv.number} autorizada.` : `Nota ${INVOICE_STATUS_LABEL[inv.status].toLowerCase()}.`);
    },
    onError,
  });
  const pdf = useMutation({
    mutationFn: async (i: Invoice) => {
      // aba aberta antes do await: o navegador do celular bloqueia janela aberta depois
      const tab = window.open('', '_blank');
      try {
        const url = URL.createObjectURL(await downloadNfsePdf(i.id));
        if (tab) tab.location.href = url;
        else window.location.href = url;
      } catch (err) {
        tab?.close();
        throw err;
      }
    },
    onError,
  });
  const cancel = useMutation({
    mutationFn: (reason: string) => financialService.cancelInvoice(companyId, cancelling!.id, userName, reason),
    onSuccess: () => {
      setCancelling(null);
      refresh('Nota cancelada.');
    },
    onError,
  });

  const scoped = useMemo(() => {
    const term = search.trim().toLowerCase();
    return invoices.filter((i) => !term || `${i.number} ${i.customerName} ${i.description} ${i.accessKey}`.toLowerCase().includes(term));
  }, [invoices, search]);
  const rows = scoped.filter((i) => filter === 'all' || i.status === filter);
  const month = invoices.filter((i) => i.status === 'authorized' && i.issueDate >= monthStart);
  const monthTotal = round2(month.reduce((s, i) => s + i.amount, 0));
  const year = invoices.filter((i) => i.status === 'authorized' && i.issueDate.slice(0, 4) === today.slice(0, 4));

  const exportRows = () =>
    downloadExcel(
      `faturamento-${today}`,
      ['Emissão', 'Modelo', 'Número', 'Série', 'Cliente', 'Descrição', 'Origem', 'Situação', 'Motivo', 'Chave de acesso', 'Protocolo', 'Valor'],
      rows.map((i) => [i.issueDate, modelLabel(i.model), i.number, i.series, i.customerName, i.description, i.source === 'api' ? 'Emitida pelo sistema' : 'Emitida externamente', INVOICE_STATUS_LABEL[i.status], i.statusReason, i.accessKey, i.protocol, i.amount]),
    );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">Faturamento & Notas Fiscais</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">NFS-e Nacional emitida pelo sistema com o certificado A1, registro de notas externas e situação de cada nota.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {hasPermission('billing', 'export') && <ExportButton onClick={exportRows} disabled={!rows.length} />}
          {hasPermission('billing', 'create') && (
            <>
              <button type="button" onClick={() => setCreating('external')} className="erp-btn-secondary">
                <FilePlus2 className="h-4 w-4" />
                Registrar nota externa
              </button>
              <button type="button" onClick={() => setCreating('api')} className="erp-btn-primary">
                <Send className="h-4 w-4" />
                Emitir nota
              </button>
            </>
          )}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Faturado no mês" value={formatCurrencyBRL(monthTotal)} hint={`${month.length} ${month.length === 1 ? 'nota autorizada' : 'notas autorizadas'}`} tone="success" />
        <StatCard label="Faturado no ano" value={formatCurrencyBRL(round2(year.reduce((s, i) => s + i.amount, 0)))} hint={`${year.length} ${year.length === 1 ? 'nota' : 'notas'}`} />
        <StatCard label="Pendências" value={String(invoices.filter((i) => i.status === 'processing' || i.status === 'rejected').length)} hint="Em processamento ou rejeitadas" />
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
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
              {f === 'all' ? 'Todas' : INVOICE_STATUS_LABEL[f]} <span className="opacity-70">({scoped.filter((i) => f === 'all' || i.status === f).length})</span>
            </button>
          ))}
        </div>
        <div className="relative w-full lg:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
          <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Número, cliente ou chave..." className="erp-input pl-9" />
        </div>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState title="Nenhuma nota encontrada" description="Emita uma nota pelo sistema ou registre uma nota emitida externamente." />
      ) : (
        <div className="erp-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">Emissão</th>
                  <th className="px-4 py-3">Nota</th>
                  <th className="px-4 py-3">Cliente / descrição</th>
                  <th className="px-4 py-3 text-right">Valor</th>
                  <th className="px-4 py-3">Situação</th>
                  <th className="px-4 py-3">Conta a receber</th>
                  <th className="px-4 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
                {rows.map((i) => {
                  const rec = i.receivableId ? receivableById.get(i.receivableId) : undefined;
                  return (
                    <tr key={i.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="whitespace-nowrap px-4 py-3 text-slate-600 dark:text-slate-300">{dateBR(i.issueDate)}</td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <p className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                          {modelLabel(i.model)} {i.number || '—'}
                          {i.series && <span className="text-slate-500"> · série {i.series}</span>}
                        </p>
                        <p className="text-xs text-slate-500">{i.source === 'api' ? 'Emitida pelo sistema' : 'Emitida externamente'}</p>
                      </td>
                      <td className="max-w-xs px-4 py-3">
                        <p className="truncate font-medium text-slate-900 dark:text-white">{i.customerName}</p>
                        <p className="truncate text-xs text-slate-500">{i.description}</p>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-medium text-slate-900 dark:text-white">{formatCurrencyBRL(i.amount)}</td>
                      <td className="px-4 py-3">
                        <Badge variant={VARIANT[i.status]}>{INVOICE_STATUS_LABEL[i.status]}</Badge>
                        {i.statusReason && (
                          <p className="mt-0.5 max-w-[12rem] truncate text-xs text-slate-500" title={i.statusReason}>
                            {i.statusReason}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3">{rec ? <EntryStatusBadge entry={rec} /> : <span className="text-xs text-slate-400">—</span>}</td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1">
                          {i.accessKey.length === 50 && (
                            <button type="button" title="PDF da NFS-e (DANFSe)" aria-label="PDF da NFS-e" disabled={pdf.isPending} onClick={() => pdf.mutate(i)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200">
                              {pdf.isPending && pdf.variables?.id === i.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}
                            </button>
                          )}
                          {i.status !== 'cancelled' && hasPermission('billing', 'delete') && (
                            <button type="button" title="Cancelar nota" aria-label="Cancelar nota" onClick={() => setCancelling(i)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200">
                              <Ban className="h-4 w-4" />
                            </button>
                          )}
                          <button type="button" title="Histórico" aria-label="Histórico" onClick={() => setHistoryOf(i)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200">
                            <History className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <InvoiceModal source={creating} customers={customers} orders={toBill} pending={save.isPending} onClose={() => setCreating(null)} onSave={(d) => save.mutate(d)} />
      <ActionModal
        open={cancelling !== null}
        title="Cancelar nota fiscal"
        description={cancelling ? `${modelLabel(cancelling.model)} ${cancelling.number} · ${cancelling.customerName} · a conta a receber em aberto também será cancelada` : ''}
        confirmLabel="Cancelar nota"
        noteLabel="Justificativa (mín. 15 caracteres)"
        requireNote
        danger
        pending={cancel.isPending}
        onClose={() => setCancelling(null)}
        onConfirm={(reason) => cancel.mutate(reason)}
      />
      <HistoryModal title={historyOf ? `${modelLabel(historyOf.model)} ${historyOf.number || '(sem número)'}` : null} history={historyOf?.history ?? []} onClose={() => setHistoryOf(null)} />
    </div>
  );
}

function InvoiceModal({
  source,
  customers,
  orders,
  pending,
  onClose,
  onSave,
}: {
  source: InvoiceSource | null;
  customers: Option[];
  orders: { id: string; number: string; title: string; customerId: string; customerName: string; amount: number }[];
  pending: boolean;
  onClose: () => void;
  onSave: (d: InvoiceDraft) => void;
}) {
  const blank = (): InvoiceDraft => {
    const today = localToday();
    const due = new Date(`${today}T12:00:00`);
    due.setDate(due.getDate() + 30);
    return {
      source: source ?? 'api',
      model: 'nfse',
      number: '',
      series: source === 'external' ? '1' : '',
      customerId: '',
      customerName: '',
      description: '',
      amount: 0,
      issueDate: today,
      dueDate: due.toLocaleDateString('sv-SE'),
      accessKey: '',
      protocol: '',
      createReceivable: true,
    };
  };
  const [d, setD] = useState<InvoiceDraft>(blank);
  useEffect(() => {
    if (source) setD(blank());
  }, [source]);
  const set = <K extends keyof InvoiceDraft>(k: K, v: InvoiceDraft[K]) => setD((x) => ({ ...x, [k]: v }));
  const external = source === 'external';

  return (
    <Modal
      open={source !== null}
      onClose={onClose}
      title={external ? 'Registrar nota emitida externamente' : 'Emitir nota fiscal'}
      description={external ? 'Nota já emitida no portal da prefeitura ou em outro sistema.' : 'NFS-e Nacional: o sistema assina com o certificado A1 da empresa ativa, envia à Receita e volta com número e chave.'}
      maxWidthClass="max-w-2xl"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave(d);
        }}
        className="grid gap-4 sm:grid-cols-2"
      >
        {orders.length > 0 && (
          <Field label="OS finalizada" htmlFor="nf-order" className="sm:col-span-2">
            <select
              id="nf-order"
              value={d.purchaseOrderId ?? ''}
              onChange={(e) => {
                const o = orders.find((x) => x.id === e.target.value);
                // A OS já tem conta a receber: a nota não gera outra.
                setD((x) =>
                  o
                    ? { ...x, purchaseOrderId: o.id, customerId: o.customerId, customerName: o.customerName, description: `${o.number} — ${o.title}`, amount: o.amount, createReceivable: false }
                    : { ...x, purchaseOrderId: null, createReceivable: true },
                );
              }}
              className="erp-input"
            >
              <option value="">Nota sem OS</option>
              {orders.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.number} · {o.customerName} · {formatCurrencyBRL(o.amount)}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Modelo *" htmlFor="nf-model">
          {/* pelo sistema só sai NFS-e; NF-e de produto é registrada como externa */}
          <select id="nf-model" value={d.model} disabled={!external} onChange={(e) => set('model', e.target.value as InvoiceDraft['model'])} className="erp-input">
            <option value="nfse">NFS-e (serviço / frete municipal)</option>
            {external && <option value="nfe">NF-e (produto)</option>}
          </select>
        </Field>
        <Field label="Cliente *" htmlFor="nf-customer">
          <select
            id="nf-customer"
            value={d.customerId}
            onChange={(e) => setD((x) => ({ ...x, customerId: e.target.value, customerName: customers.find((c) => c.id === e.target.value)?.name ?? '' }))}
            className="erp-input"
          >
            <option value="">Selecione...</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Descrição dos serviços / produtos *" htmlFor="nf-desc" className="sm:col-span-2">
          <textarea id="nf-desc" rows={2} value={d.description} onChange={(e) => set('description', e.target.value)} className="erp-input" />
        </Field>
        <Field label="Valor (R$) *" htmlFor="nf-amount">
          <NumInput id="nf-amount" value={d.amount} onChange={(v) => set('amount', v)} />
        </Field>
        <Field label="Emissão *" htmlFor="nf-issue">
          <input id="nf-issue" type="date" value={d.issueDate} onChange={(e) => set('issueDate', e.target.value)} className="erp-input" />
        </Field>
        {external && (
          <>
            <Field label="Número *" htmlFor="nf-number">
              <input id="nf-number" value={d.number} onChange={(e) => set('number', e.target.value)} className="erp-input" />
            </Field>
            <Field label="Série" htmlFor="nf-series">
              <input id="nf-series" value={d.series} onChange={(e) => set('series', e.target.value)} className="erp-input" />
            </Field>
            {d.model === 'nfe' && (
              <Field label="Chave de acesso (44 dígitos) *" htmlFor="nf-key" className="sm:col-span-2">
                <input id="nf-key" inputMode="numeric" value={d.accessKey} onChange={(e) => set('accessKey', e.target.value)} className="erp-input font-mono" />
              </Field>
            )}
            <Field label="Protocolo / código de verificação" htmlFor="nf-protocol" className="sm:col-span-2">
              <input id="nf-protocol" value={d.protocol} onChange={(e) => set('protocol', e.target.value)} className="erp-input" />
            </Field>
          </>
        )}
        <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2 dark:text-slate-300">
          <input type="checkbox" checked={d.createReceivable} disabled={Boolean(d.purchaseOrderId)} onChange={(e) => set('createReceivable', e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
          {d.purchaseOrderId ? 'A OS já tem conta a receber. Vencimento da nota:' : 'Gerar conta a receber com vencimento em'}
          <input type="date" aria-label="Vencimento da conta a receber" value={d.dueDate} disabled={!d.createReceivable && !d.purchaseOrderId} onChange={(e) => set('dueDate', e.target.value)} className="erp-input w-auto py-1.5" />
        </label>
        <div className="sm:col-span-2">
          <FormActions pending={pending} label={external ? 'Registrar nota' : 'Emitir nota'} onClose={onClose} />
        </div>
      </form>
    </Modal>
  );
}
