import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Ban, Check, CheckCircle2, ClipboardCheck, FileText, Loader2, Plus, Save, ShoppingCart, Truck, Wallet, Wrench, XCircle } from 'lucide-react';
import { useCompany } from '@/contexts/CompanyContext';
import { useToast } from '@/contexts/ToastContext';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ActionModal } from '@/modules/quotes/components/QuoteModals';
import { QuoteHistory } from '@/modules/quotes/components/QuoteSidePanel';
import { QuotePhotos } from '@/modules/quotes/components/QuotePhotos';
import { parseDecimal } from '@/modules/quotes/components/NumInput';
import { QUOTE_SETTINGS, addDays } from '@/modules/quotes/services/quotesService';
import { STATUS_LABEL as QUOTE_STATUS_LABEL, type QuoteDraft } from '@/modules/quotes/types';
import { PO_STATUS_LABEL } from '@/modules/purchaseOrders/types';
import { PURCHASE_STATUS_LABEL } from '@/modules/purchases/types';
import { settingsService } from '@/modules/settings/services/settingsService';
import { financialService } from '@/modules/financial/services/financialService';
import { localToday } from '@/modules/inventory/services/inventoryService';
import { formatPlate, isValidChassis, normalizeChassis } from '@/modules/fleet/services/fleetService';
import { ticketsService } from '@/modules/tickets/services/ticketsService';
import { ticketFinalTotal, type TicketStatus } from '@/modules/tickets/ticketStatus';
import { DEFAULT_TEST_ITEMS, ENTRY_PHOTOS, SERVICE_TYPE_LABEL, blankInspection, type InspectionItem, type ServiceType, type TestItem, type Ticket, type TicketChecklist } from '@/modules/tickets/types';
import { TicketStatusBadge, statusOf } from '@/modules/tickets/pages/TicketsPage';
import { formatCurrencyBRL, formatDateBR } from '@/utils/formatters';

const dateTime = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

const emptyChecklist = (): TicketChecklist => ({
  serviceType: 'corrective',
  customerId: null,
  customerName: '',
  customerPhone: '',
  customerEmail: '',
  vehiclePlate: '',
  vehicleChassis: '',
  vehicleBrand: '',
  vehicleModel: '',
  vehicleYear: '',
  generalCondition: '',
  damages: '',
  customerReport: '',
  photos: [],
  entryPhotos: {},
  inspection: blankInspection(),
});

const toChecklist = (t: Ticket): TicketChecklist => ({
  serviceType: t.serviceType, customerId: t.customerId, customerName: t.customerName, customerPhone: t.customerPhone, customerEmail: t.customerEmail,
  vehiclePlate: t.vehiclePlate, vehicleChassis: t.vehicleChassis, vehicleBrand: t.vehicleBrand, vehicleModel: t.vehicleModel, vehicleYear: t.vehicleYear,
  generalCondition: t.generalCondition, damages: t.damages,
  customerReport: t.customerReport, photos: t.photos, entryPhotos: t.entryPhotos,
  inspection: t.inspection.length ? t.inspection : blankInspection(),
});

/** Etapas do fluxo, na ordem do processo, com o status a partir do qual cada uma está concluída. */
const STEPS: { label: string; doneWhen: (t: Ticket) => boolean }[] = [
  { label: 'Checklist', doneWhen: () => true },
  { label: 'Orçamento', doneWhen: (t) => !!t.quote && t.quote.status !== 'draft' },
  { label: 'Aprovação do cliente', doneWhen: (t) => t.quote?.status === 'approved' },
  { label: 'OS', doneWhen: (t) => !!t.os },
  { label: 'Execução', doneWhen: (t) => t.os?.status === 'finished' || !!t.testResult },
  { label: 'Teste', doneWhen: (t) => t.testResult === 'approved' },
  { label: 'Liberação', doneWhen: (t) => !!t.releasedAt },
  { label: 'Financeiro', doneWhen: (t) => !!t.receivable },
  { label: 'Boleto', doneWhen: (t) => !!t.boletoNumber },
  { label: 'Nota fiscal', doneWhen: (t) => !!t.invoice },
  { label: 'Encerrado', doneWhen: (t) => !!t.finishedAt },
];

function Section({ icon, title, children, aside }: { icon: ReactNode; title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="erp-card p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
          {icon}
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Field({ label, id, children, wide }: { label: string; id: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? 'sm:col-span-2 lg:col-span-3' : ''}>
      <label className="erp-label" htmlFor={id}>{label}</label>
      {children}
    </div>
  );
}

/** Título de uma etapa do checklist, com progresso (ex.: 3/7) que fica verde quando completo. */
function StepTitle({ n, title, done, total, hint, action }: { n: number; title: string; done?: number; total?: number; hint?: string; action?: ReactNode }) {
  const complete = total !== undefined && done === total;
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
        <span className={`flex size-6 items-center justify-center rounded-full text-xs ${complete ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>
          {complete ? <Check className="h-3.5 w-3.5" /> : n}
        </span>
        {title}
        {total !== undefined && <span className={`text-xs font-medium tabular-nums ${complete ? 'text-emerald-600' : 'text-slate-500'}`}>{done}/{total}</span>}
        {hint && <span className="text-xs font-normal text-slate-500">{hint}</span>}
      </h3>
      {action}
    </div>
  );
}

// Mesma grade nas fotos da entrada e nas de avarias: todas as fotos com o mesmo tamanho.
const PHOTO_GRID = 'grid-cols-2 sm:grid-cols-4 lg:grid-cols-7';

/** As 7 fotos obrigatórias da entrada, uma por quadro. Sem onChange, só exibe. */
function EntryPhotos({ value, onChange }: { value: TicketChecklist['entryPhotos']; onChange?: (v: TicketChecklist['entryPhotos']) => void }) {
  return (
    <div>
      {!onChange && <p className="erp-label">Fotos obrigatórias</p>}
      <div className={`grid gap-3 ${PHOTO_GRID}`}>
        {ENTRY_PHOTOS.map((p) => (
          <div key={p.key}>
            <p className={`mb-1 text-xs font-medium ${value[p.key] ? 'text-slate-600 dark:text-slate-300' : 'text-red-600'}`}>{p.label}</p>
            <QuotePhotos
              grid="grid-cols-1"
              max={1}
              photos={value[p.key] ? [value[p.key]!] : []}
              editable={Boolean(onChange)}
              onChange={(list) => onChange?.({ ...value, [p.key]: list[0] ?? '' })}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Inspeção de entrada: cada item é Conforme ou Não conforme. Sem onChange, só exibe. */
function InspectionTable({ items, onChange }: { items: InspectionItem[]; onChange?: (v: InspectionItem[]) => void }) {
  const nok = items.filter((i) => i.result === 'nao_conforme').length;
  return (
    <div>
      {!onChange && (
        <p className="erp-label">
          Inspeção de entrada {nok > 0 && <span className="text-red-600">· {nok} não conforme{nok > 1 ? 's' : ''}</span>}
        </p>
      )}
      <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-900/60">
            <tr>
              <th className="px-3 py-2">#</th>
              <th className="px-3 py-2">Atividade</th>
              <th className="px-3 py-2">Detalhamento</th>
              <th className="px-3 py-2">Check</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {items.map((it, idx) => (
              <tr key={it.item} className={it.result === 'nao_conforme' ? 'bg-red-50/60 dark:bg-red-950/30' : ''}>
                <td className="px-3 py-2 tabular-nums text-slate-500">{it.item}</td>
                <td className="px-3 py-2 font-medium text-slate-900 dark:text-white">{it.activity}</td>
                <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{it.detail}</td>
                <td className="px-3 py-2">
                  {onChange ? (
                    <div role="radiogroup" aria-label={`Item ${it.item}: ${it.activity}`} className="flex gap-1">
                      {(['conforme', 'nao_conforme'] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          role="radio"
                          aria-checked={it.result === r}
                          onClick={() => onChange(items.map((x, j) => (j === idx ? { ...x, result: r } : x)))}
                          className={`whitespace-nowrap rounded-md border px-2 py-1 text-xs font-medium ${
                            it.result === r
                              ? r === 'conforme' ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-red-600 bg-red-600 text-white'
                              : 'border-slate-300 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {r === 'conforme' ? 'Conforme' : 'Não conforme'}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <span className={it.result === 'nao_conforme' ? 'font-medium text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-300'}>
                      {it.result === 'nao_conforme' ? 'Não conforme' : it.result === 'conforme' ? 'Conforme' : '—'}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ChecklistForm({ value, onChange, companyId }: { value: TicketChecklist; onChange: (v: TicketChecklist) => void; companyId: string }) {
  const { data: customers = [] } = useQuery({ queryKey: ['customers', companyId], queryFn: () => settingsService.listCustomers(companyId), enabled: Boolean(companyId) });
  const set = (patch: Partial<TicketChecklist>) => onChange({ ...value, ...patch });
  const preventive = value.serviceType === 'preventive';
  const photosDone = ENTRY_PHOTOS.filter((p) => value.entryPhotos[p.key]).length;
  const answered = value.inspection.filter((i) => i.result).length;
  const nok = value.inspection.filter((i) => i.result === 'nao_conforme').length;
  return (
    <div className="space-y-6">
      <fieldset>
        <legend className="erp-label">Tipo de manutenção</legend>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {(Object.keys(SERVICE_TYPE_LABEL) as ServiceType[]).map((k) => (
            <label key={k} className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
              <input type="radio" name="t-service-type" checked={value.serviceType === k} onChange={() => set({ serviceType: k })} className="h-4 w-4" />
              {SERVICE_TYPE_LABEL[k]}
            </label>
          ))}
        </div>
        {preventive && <p className="mt-2 text-xs text-slate-500">Sem fotos da entrada e sem inspeção. Registre só as avarias, se houver.</p>}
      </fieldset>
      <div>
        <StepTitle n={1} title="Cliente e veículo" done={value.customerName.trim().length >= 2 ? 1 : 0} total={1} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Cliente cadastrado" id="t-customer">
            <select
              id="t-customer"
              value={value.customerId ?? ''}
              onChange={(e) => {
                const c = customers.find((x) => x.id === e.target.value);
                set(c ? { customerId: c.id, customerName: c.name, customerEmail: c.email ?? '', customerPhone: c.phone ?? '' } : { customerId: null });
              }}
              className="erp-input"
            >
              <option value="">Não cadastrado</option>
              {customers.filter((c) => c.is_active || c.id === value.customerId).map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Nome do cliente *" id="t-name">
            <input id="t-name" value={value.customerName} onChange={(e) => set({ customerName: e.target.value })} className="erp-input" />
          </Field>
          <Field label="Telefone" id="t-phone">
            <input id="t-phone" type="tel" value={value.customerPhone} onChange={(e) => set({ customerPhone: e.target.value })} className="erp-input" />
          </Field>
          <Field label="Chassi" id="t-chassis">
            <input
              id="t-chassis"
              value={value.vehicleChassis}
              onChange={(e) => set({ vehicleChassis: normalizeChassis(e.target.value).slice(0, 17) })}
              placeholder="17 caracteres"
              className="erp-input font-mono uppercase"
            />
            {value.vehicleChassis && !isValidChassis(value.vehicleChassis) && (
              <p className="mt-1 text-xs text-amber-600">{value.vehicleChassis.length}/17 caracteres</p>
            )}
          </Field>
        </div>
      </div>
      {!preventive && (
        <div className="border-t border-slate-100 pt-5 dark:border-slate-800">
          <StepTitle n={2} title="Fotos da entrada" done={photosDone} total={ENTRY_PHOTOS.length} hint="obrigatórias" />
          <EntryPhotos value={value.entryPhotos} onChange={(entryPhotos) => set({ entryPhotos })} />
        </div>
      )}
      <div className="border-t border-slate-100 pt-5 dark:border-slate-800">
        <StepTitle n={preventive ? 2 : 3} title="Fotos das avarias" hint={value.damages.trim() ? 'obrigatórias' : 'opcional · riscos, amassados, vidros, faróis'} />
        <QuotePhotos grid={PHOTO_GRID} photos={value.photos} editable onChange={(photos) => set({ photos })} />
      </div>
      {!preventive && (
        <div className="border-t border-slate-100 pt-5 dark:border-slate-800">
          <StepTitle
            n={4}
            title="Inspeção de entrada"
            done={answered}
            total={value.inspection.length}
            hint={nok ? `${nok} não conforme${nok > 1 ? 's' : ''}` : undefined}
            action={
              answered < value.inspection.length && (
                <button
                  type="button"
                  onClick={() => set({ inspection: value.inspection.map((i) => (i.result ? i : { ...i, result: 'conforme' })) })}
                  className="erp-btn-secondary text-xs"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Marcar restantes como conforme
                </button>
              )
            }
          />
          <InspectionTable items={value.inspection} onChange={(inspection) => set({ inspection })} />
        </div>
      )}
    </div>
  );
}

export function TicketPage() {
  const { id = '' } = useParams();
  const isNew = id === 'novo';
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { activeCompany, hasPermission } = useCompany();
  const companyId = activeCompany?.id ?? '';
  const can = (m: Parameters<typeof hasPermission>[0], a: Parameters<typeof hasPermission>[1]) => hasPermission(m, a);

  const ticketQuery = useQuery({
    queryKey: ['ticket', companyId, id],
    queryFn: () => ticketsService.getTicket(companyId, id),
    enabled: Boolean(companyId) && !isNew,
    retry: false,
  });
  const t = ticketQuery.data;
  const { data: suppliers = [] } = useQuery({ queryKey: ['suppliers', companyId], queryFn: () => settingsService.listSuppliers(companyId), enabled: Boolean(companyId) && !isNew });
  const { data: categories = [] } = useQuery({ queryKey: ['financial-categories', companyId], queryFn: () => settingsService.listFinancialCategories(companyId), enabled: Boolean(companyId) && !!t?.releasedAt });
  const { data: invoices = [] } = useQuery({ queryKey: ['invoices', companyId], queryFn: () => financialService.listInvoices(companyId), enabled: Boolean(companyId) && !!t?.receivable });

  const [checklist, setChecklist] = useState<TicketChecklist>(emptyChecklist());
  const [editing, setEditing] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [quotation, setQuotation] = useState({ item: '', supplierId: '', quantity: '1', unitPrice: '', leadTimeDays: '0', conditions: '' });
  const [os, setOs] = useState({ technician: '', dueDate: '' });
  const [test, setTest] = useState<{ items: TestItem[]; odometer: string; notes: string; extra: string }>({ items: DEFAULT_TEST_ITEMS.map((item) => ({ item, ok: false })), odometer: '', notes: '', extra: '' });
  const [finance, setFinance] = useState({ categoryId: '', dueDate: addDays(7) });
  const [boleto, setBoleto] = useState({ bank: '', number: '', due: '' });
  const [invoiceId, setInvoiceId] = useState('');

  useEffect(() => {
    if (t && !editing) setChecklist(toChecklist(t));
  }, [t, editing]);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['ticket', companyId, id] });
    void qc.invalidateQueries({ queryKey: ['tickets', companyId] });
  };
  const act = useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    onSuccess: refresh,
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao salvar.'),
  });
  const run = (fn: () => Promise<unknown>, msg?: string, done?: () => void) =>
    act.mutate(fn, { onSuccess: () => { if (msg) toast.success(msg); done?.(); } });

  const create = useMutation({
    mutationFn: () => ticketsService.createTicket(companyId, checklist),
    onSuccess: (newId) => {
      void qc.invalidateQueries({ queryKey: ['tickets', companyId] });
      toast.success('Veículo recebido. Checklist registrado.');
      navigate(`/atendimentos/${newId}`, { replace: true });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao salvar.'),
  });

  if (isNew) {
    return (
      <div className="space-y-5">
        <Link to="/atendimentos" className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400">
          <ArrowLeft className="h-3.5 w-3.5" />
          Atendimentos
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">Receber veículo — checklist de entrada</h1>
        <Section icon={<ClipboardCheck className="h-4 w-4" />} title="Checklist de entrada">
          <ChecklistForm value={checklist} onChange={setChecklist} companyId={companyId} />
          <div className="mt-4 flex justify-end">
            <button type="button" disabled={create.isPending} onClick={() => create.mutate()} className="erp-btn-primary">
              {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Registrar entrada
            </button>
          </div>
        </Section>
      </div>
    );
  }

  if (ticketQuery.isError) {
    return <EmptyState title="Atendimento não encontrado" description="Ele pode pertencer a outra empresa." action={<Link to="/atendimentos" className="erp-btn-primary">Voltar</Link>} />;
  }
  if (!t) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
      </div>
    );
  }

  const status: TicketStatus = statusOf(t);
  const closed = !!t.finishedAt || !!t.cancelledAt;
  const busy = act.isPending;
  const firstOpen = STEPS.findIndex((s) => !s.doneWhen(t));
  const total = t.finalAmount ?? ticketFinalTotal(t.os);

  const quoteDraft = (): QuoteDraft => ({
    customerId: t.customerId,
    customerName: t.customerName,
    customerEmail: t.customerEmail,
    title: [`Atendimento ${t.number}`, [formatPlate(t.vehiclePlate), t.vehicleBrand, t.vehicleModel].filter(Boolean).join(' ')].filter(Boolean).join(' · '),
    plate: t.vehiclePlate,
    chassis: t.vehicleChassis,
    clientOrder: '',
    validUntil: addDays(QUOTE_SETTINGS.validityDays),
    paymentTerms: '',
    deliveryTerms: '',
    notes: [t.customerReport && `Relato do cliente: ${t.customerReport}`, t.damages && `Avarias na entrada: ${t.damages}`].filter(Boolean).join('\n'),
    globalDiscountPct: 0,
    items: [],
    photos: t.photos.slice(0, 8),
  });

  const usedInvoices = new Set([t.invoice?.id].filter(Boolean));
  const linkable = invoices.filter((i) => i.status === 'authorized' && !usedInvoices.has(i.id) && (!t.customerId || i.customerId === t.customerId));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link to="/atendimentos" className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400">
            <ArrowLeft className="h-3.5 w-3.5" />
            Atendimentos
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">{t.number}</h1>
            <TicketStatusBadge status={status} />
          </div>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {[formatPlate(t.vehiclePlate), [t.vehicleBrand, t.vehicleModel, t.vehicleYear].filter(Boolean).join(' '), t.customerName].filter(Boolean).join(' · ')}
          </p>
        </div>
        {!closed && !t.receivable && can('quotes', 'delete') && (
          <button type="button" onClick={() => setCancelOpen(true)} className="erp-btn-secondary text-red-700 dark:text-red-400">
            <Ban className="h-4 w-4" />
            Cancelar atendimento
          </button>
        )}
      </div>

      {t.cancelledAt && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
          Cancelado em {dateTime(t.cancelledAt)}. Motivo: “{t.cancelReason}”
        </div>
      )}

      <ol className="erp-card flex flex-wrap gap-x-1 gap-y-2 p-4 text-xs" aria-label="Etapas do atendimento">
        {STEPS.map((s, i) => {
          const done = s.doneWhen(t);
          const current = i === firstOpen && !closed;
          return (
            <li key={s.label} className="flex items-center gap-1">
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium ${
                  done ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300' : current ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                }`}
                aria-current={current ? 'step' : undefined}
              >
                {done && <Check className="h-3 w-3" aria-hidden="true" />}
                {i + 1}. {s.label}
              </span>
            </li>
          );
        })}
      </ol>

      <Section
        icon={<ClipboardCheck className="h-4 w-4" />}
        title={`Checklist de entrada · ${dateTime(t.receivedAt)} · recebido por ${t.receivedByName || '—'}`}
        aside={
          !closed && can('quotes', 'update') ? (
            editing ? (
              <div className="flex gap-2">
                <button type="button" onClick={() => setEditing(false)} className="erp-btn-secondary">Descartar</button>
                <button type="button" disabled={busy} onClick={() => run(() => ticketsService.updateChecklist(companyId, t.id, checklist), 'Checklist atualizado.', () => setEditing(false))} className="erp-btn-primary">
                  <Save className="h-4 w-4" />
                  Salvar
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => setEditing(true)} className="erp-btn-secondary">Editar</button>
            )
          ) : undefined
        }
      >
        {editing ? (
          <ChecklistForm value={checklist} onChange={setChecklist} companyId={companyId} />
        ) : (
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
            {(
              [
                ['Tipo de manutenção', SERVICE_TYPE_LABEL[t.serviceType]],
                ['Cliente', t.customerName],
                ['Contato', [t.customerPhone, t.customerEmail].filter(Boolean).join(' · ') || '—'],
                ['Veículo', [formatPlate(t.vehiclePlate), [t.vehicleBrand, t.vehicleModel, t.vehicleYear].filter(Boolean).join(' '), t.vehicleChassis && `Chassi ${t.vehicleChassis}`].filter(Boolean).join(' · ') || '—'],
                // Campos que saíram do formulário: só aparecem em atendimentos antigos que os têm.
                ...([['Condições gerais', t.generalCondition], ['Avarias', t.damages], ['Relato do cliente', t.customerReport]] as [string, string][]).filter(([, v]) => v),
              ] as [string, string][]
            ).map(([k, v]) => (
              <div key={k}>
                <dt className="text-xs text-slate-500 dark:text-slate-400">{k}</dt>
                <dd className="whitespace-pre-line text-slate-900 dark:text-white">{v}</dd>
              </div>
            ))}
            {(t.serviceType !== 'preventive' || Object.keys(t.entryPhotos).length > 0) && (
              <div className="sm:col-span-2 lg:col-span-3">
                <EntryPhotos value={t.entryPhotos} />
              </div>
            )}
            {t.photos.length > 0 && (
              <div className="sm:col-span-2 lg:col-span-3">
                <p className="erp-label">Fotos das avarias</p>
                <QuotePhotos grid={PHOTO_GRID} photos={t.photos} editable={false} onChange={() => undefined} />
              </div>
            )}
            {t.inspection.length > 0 && (
              <div className="sm:col-span-2 lg:col-span-3">
                <InspectionTable items={t.inspection} />
              </div>
            )}
          </dl>
        )}
      </Section>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Section icon={<FileText className="h-4 w-4" />} title="Orçamento e aprovação do cliente">
          {t.quote ? (
            <div className="space-y-2 text-sm">
              <p>
                <Link to={`/orcamentos/${t.quote.id}`} className="font-mono font-semibold text-brand-700 hover:underline dark:text-cyan-400">{t.quote.number}</Link>
                {' · '}
                {QUOTE_STATUS_LABEL[t.quote.status]}
              </p>
              <p className="text-xs text-slate-500">
                Itens, valores, descontos e validade ficam no orçamento. Envie o link de aprovação ao cliente por lá; compras e execução só seguem com o orçamento aprovado.
              </p>
            </div>
          ) : !closed && can('quotes', 'create') ? (
            <button type="button" onClick={() => navigate('/orcamentos/novo', { state: { draft: quoteDraft(), ticketId: t.id } })} className="erp-btn-primary">
              <Plus className="h-4 w-4" />
              Elaborar orçamento
            </button>
          ) : (
            <p className="text-sm text-slate-500">Sem orçamento.</p>
          )}
        </Section>

        <Section icon={<ShoppingCart className="h-4 w-4" />} title="Cotação de peças e serviços">
          {t.quotations.length === 0 && <p className="text-sm text-slate-500">Nenhuma cotação registrada.</p>}
          {t.quotations.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-left text-sm">
                <thead className="text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-1.5 pr-3">Item</th>
                    <th className="py-1.5 pr-3">Fornecedor</th>
                    <th className="py-1.5 pr-3 text-right">Total</th>
                    <th className="py-1.5 pr-3">Prazo</th>
                    <th className="py-1.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {t.quotations.map((q) => (
                    <tr key={q.id} className={q.selected ? 'bg-emerald-50/60 dark:bg-emerald-950/30' : ''}>
                      <td className="py-2 pr-3">{q.item}</td>
                      <td className="py-2 pr-3">
                        {q.supplierName}
                        {q.conditions && <p className="text-xs text-slate-500">{q.conditions}</p>}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{formatCurrencyBRL(q.quantity * q.unitPrice)}</td>
                      <td className="py-2 pr-3">{q.leadTimeDays} d</td>
                      <td className="py-2 text-right">
                        {q.selected ? (
                          <span className="text-xs font-medium text-emerald-700 dark:text-emerald-300">Escolhida</span>
                        ) : (
                          !closed && can('quotes', 'update') && (
                            <span className="inline-flex gap-1">
                              <button type="button" disabled={busy} onClick={() => run(() => ticketsService.selectQuotation(q.id), 'Cotação escolhida.')} className="erp-btn-secondary px-2 py-1 text-xs">Escolher</button>
                              <button type="button" disabled={busy} aria-label="Remover cotação" onClick={() => run(() => ticketsService.removeQuotation(q.id))} className="erp-btn-secondary px-2 py-1 text-xs">×</button>
                            </span>
                          )
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!closed && can('quotes', 'update') && (
            <form
              className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-6"
              onSubmit={(e) => {
                e.preventDefault();
                run(
                  () => ticketsService.addQuotation(companyId, t.id, {
                    item: quotation.item, supplierId: quotation.supplierId, quantity: parseDecimal(quotation.quantity),
                    unitPrice: parseDecimal(quotation.unitPrice), leadTimeDays: Number(quotation.leadTimeDays), conditions: quotation.conditions,
                  }),
                  'Cotação registrada.',
                  () => setQuotation({ ...quotation, supplierId: '', unitPrice: '', leadTimeDays: '0', conditions: '' }),
                );
              }}
            >
              <input aria-label="Item" placeholder="Peça/serviço" value={quotation.item} onChange={(e) => setQuotation({ ...quotation, item: e.target.value })} className="erp-input col-span-2" />
              <select aria-label="Fornecedor" value={quotation.supplierId} onChange={(e) => setQuotation({ ...quotation, supplierId: e.target.value })} className="erp-input col-span-2">
                <option value="">Fornecedor…</option>
                {suppliers.filter((s) => s.is_active).map((s) => (
                  <option key={s.id} value={s.id}>{s.trade_name || s.name}</option>
                ))}
              </select>
              <input aria-label="Quantidade" inputMode="decimal" placeholder="Qtd" value={quotation.quantity} onChange={(e) => setQuotation({ ...quotation, quantity: e.target.value })} className="erp-input" />
              <input aria-label="Preço unitário" inputMode="decimal" placeholder="R$ unit." value={quotation.unitPrice} onChange={(e) => setQuotation({ ...quotation, unitPrice: e.target.value })} className="erp-input" />
              <input aria-label="Prazo em dias" inputMode="numeric" placeholder="Prazo (dias)" value={quotation.leadTimeDays} onChange={(e) => setQuotation({ ...quotation, leadTimeDays: e.target.value.replace(/\D/g, '') })} className="erp-input" />
              <input aria-label="Condições" placeholder="Condições (pagamento, frete…)" value={quotation.conditions} onChange={(e) => setQuotation({ ...quotation, conditions: e.target.value })} className="erp-input col-span-2 sm:col-span-4" />
              <button type="submit" disabled={busy} className="erp-btn-secondary">
                <Plus className="h-4 w-4" />
                Cotar
              </button>
            </form>
          )}
        </Section>

        <Section icon={<ShoppingCart className="h-4 w-4" />} title="Compras de peças">
          {t.purchases.length === 0 && <p className="text-sm text-slate-500">Nenhuma compra vinculada.</p>}
          <ul className="space-y-1 text-sm">
            {t.purchases.map((p) => (
              <li key={p.id}>
                <Link to={`/compras/${p.id}`} className="font-mono font-semibold text-brand-700 hover:underline dark:text-cyan-400">{p.number}</Link> · {PURCHASE_STATUS_LABEL[p.status]}
              </li>
            ))}
          </ul>
          {t.quote?.status === 'approved' && !closed && can('purchases', 'create') && (
            <Link to={`/compras/nova?pedido=${t.quote.id}`} className="erp-btn-secondary mt-3">
              <Plus className="h-4 w-4" />
              Gerar solicitação de compra
            </Link>
          )}
          {t.quote && t.quote.status !== 'approved' && <p className="mt-2 text-xs text-slate-500">Compras liberadas após a aprovação do orçamento pelo cliente.</p>}
        </Section>

        <Section icon={<Wrench className="h-4 w-4" />} title="Ordem de Serviço">
          {t.os ? (
            <div className="space-y-1 text-sm">
              <p>
                <Link to={`/pedidos-compra/${t.os.id}`} className="font-mono font-semibold text-brand-700 hover:underline dark:text-cyan-400">{t.os.number}</Link> · {PO_STATUS_LABEL[t.os.status]}
              </p>
              <p className="text-slate-600 dark:text-slate-300">Responsável: {t.technicianName || '—'} · Prazo: {t.dueDate ? formatDateBR(`${t.dueDate}T12:00:00`) : '—'}</p>
              <p className="text-xs text-slate-500">Execução, apontamentos e adicionais (com link de aprovação para o cliente) ficam na OS.</p>
            </div>
          ) : t.quote?.status === 'approved' && !closed && can('purchase_orders', 'create') ? (
            <form
              className="grid grid-cols-1 gap-2 sm:grid-cols-3"
              onSubmit={(e) => {
                e.preventDefault();
                run(() => ticketsService.generateOs(t.id, os.technician, os.dueDate), 'OS gerada.');
              }}
            >
              <input aria-label="Mecânico/técnico responsável" placeholder="Mecânico/técnico responsável" value={os.technician} onChange={(e) => setOs({ ...os, technician: e.target.value })} className="erp-input" />
              <input aria-label="Prazo previsto" type="date" min={localToday()} value={os.dueDate} onChange={(e) => setOs({ ...os, dueDate: e.target.value })} className="erp-input" />
              <button type="submit" disabled={busy} className="erp-btn-primary">
                <Wrench className="h-4 w-4" />
                Gerar OS
              </button>
            </form>
          ) : (
            <p className="text-sm text-slate-500">A OS é gerada depois que o cliente aprova o orçamento.</p>
          )}
        </Section>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Section icon={<CheckCircle2 className="h-4 w-4" />} title="Teste e inspeção final">
          {t.testResult && (
            <div className={`mb-3 rounded-lg p-3 text-sm ${t.testResult === 'approved' ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300' : 'bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-300'}`}>
              Último teste: {t.testResult === 'approved' ? 'aprovado' : 'reprovado'} por {t.testedByName} em {t.testedAt ? dateTime(t.testedAt) : '—'} · {t.testOdometer?.toLocaleString('pt-BR')} km
              {t.testNotes && <p className="mt-1 whitespace-pre-line">{t.testNotes}</p>}
            </div>
          )}
          {t.os?.status === 'finished' && t.testResult !== 'approved' && !closed && can('purchase_orders', 'update') ? (
            <div className="space-y-3">
              <ul className="space-y-1.5">
                {test.items.map((it, i) => (
                  <li key={it.item}>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={it.ok} onChange={(e) => setTest({ ...test, items: test.items.map((x, j) => (j === i ? { ...x, ok: e.target.checked } : x)) })} className="h-4 w-4 rounded border-slate-300" />
                      {it.item}
                    </label>
                  </li>
                ))}
              </ul>
              <div className="flex gap-2">
                <input aria-label="Novo item de teste" placeholder="Outro item a verificar" value={test.extra} onChange={(e) => setTest({ ...test, extra: e.target.value })} className="erp-input" />
                <button type="button" onClick={() => test.extra.trim() && setTest({ ...test, items: [...test.items, { item: test.extra.trim(), ok: false }], extra: '' })} className="erp-btn-secondary">
                  <Plus className="h-4 w-4" />
                </button>
              </div>
              <input aria-label="Km no teste" inputMode="numeric" placeholder="Km no teste" value={test.odometer} onChange={(e) => setTest({ ...test, odometer: e.target.value.replace(/\D/g, '') })} className="erp-input" />
              <textarea aria-label="Pendências e observações" rows={2} placeholder="Pendências e observações (obrigatório se reprovar)" value={test.notes} onChange={(e) => setTest({ ...test, notes: e.target.value })} className="erp-input" />
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => run(() => ticketsService.recordTest(t.id, test.items, Number(test.odometer), true, test.notes), 'Teste aprovado.')} className="erp-btn-primary bg-emerald-600 hover:bg-emerald-700">
                  <CheckCircle2 className="h-4 w-4" />
                  Aprovar teste
                </button>
                <button type="button" disabled={busy} onClick={() => run(() => ticketsService.recordTest(t.id, test.items, Number(test.odometer), false, test.notes), 'Teste reprovado: OS voltou para execução.')} className="erp-btn-secondary text-red-700 dark:text-red-400">
                  <XCircle className="h-4 w-4" />
                  Reprovar (volta para execução)
                </button>
              </div>
            </div>
          ) : (
            !t.testResult && <p className="text-sm text-slate-500">O teste é feito depois que a OS é concluída.</p>
          )}
          {t.testResult === 'approved' && !t.releasedAt && !closed && can('purchase_orders', 'update') && (
            <button type="button" disabled={busy} onClick={() => run(() => ticketsService.release(t.id), 'Veículo liberado.')} className="erp-btn-primary mt-2">
              <Truck className="h-4 w-4" />
              Liberar veículo
            </button>
          )}
          {t.releasedAt && <p className="mt-2 text-sm text-emerald-700 dark:text-emerald-300">Liberado em {dateTime(t.releasedAt)} por {t.releasedByName}.</p>}
        </Section>

        <Section icon={<Wallet className="h-4 w-4" />} title="Financeiro, boleto e nota fiscal">
          {!t.releasedAt ? (
            <p className="text-sm text-slate-500">O atendimento vai ao financeiro depois da liberação do veículo.</p>
          ) : !t.receivable ? (
            can('financial', 'create') && !closed ? (
              <form
                className="space-y-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  run(() => ticketsService.sendToFinance(t.id, finance.categoryId, finance.dueDate), 'Cobrança gerada no financeiro.');
                }}
              >
                <p className="text-sm">Valor final (orçamento + adicionais aprovados): <strong className="tabular-nums">{formatCurrencyBRL(total)}</strong></p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <select aria-label="Categoria de receita" value={finance.categoryId} onChange={(e) => setFinance({ ...finance, categoryId: e.target.value })} className="erp-input">
                    <option value="">Categoria de receita…</option>
                    {categories.filter((c) => c.is_active && c.type !== 'payable').map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                  <input aria-label="Vencimento" type="date" min={localToday()} value={finance.dueDate} onChange={(e) => setFinance({ ...finance, dueDate: e.target.value })} className="erp-input" />
                  <button type="submit" disabled={busy} className="erp-btn-primary">
                    <Wallet className="h-4 w-4" />
                    Gerar cobrança
                  </button>
                </div>
              </form>
            ) : (
              <p className="text-sm text-slate-500">Aguardando o financeiro gerar a cobrança.</p>
            )
          ) : (
            <div className="space-y-3 text-sm">
              <p>
                Cobrança: <strong className="tabular-nums">{formatCurrencyBRL(t.receivable.amount)}</strong> · vence {formatDateBR(`${t.receivable.dueDate}T12:00:00`)} ·{' '}
                {t.receivable.status === 'paid' ? <span className="text-emerald-700 dark:text-emerald-300">recebida</span> : t.receivable.status === 'cancelled' ? 'cancelada' : 'em aberto'}{' '}
                <Link to="/financeiro" className="text-brand-700 hover:underline dark:text-cyan-400">(baixar no Financeiro)</Link>
              </p>

              {t.boletoNumber ? (
                <div className="space-y-2">
                  <p>
                    Boleto: {t.boletoBank} · nosso número {t.boletoNumber} · vence {t.boletoDue ? formatDateBR(`${t.boletoDue}T12:00:00`) : '—'}
                    {t.boletoStatus === 'PAID' && <span className="ml-1 font-medium text-emerald-700 dark:text-emerald-300">· pago</span>}
                  </p>
                  {t.boletoProvider === 'c6' && (
                    <div className="flex flex-wrap gap-2">
                      {t.boletoLine && (
                        <button type="button" onClick={() => void navigator.clipboard.writeText(t.boletoLine!).then(() => toast.success('Linha digitável copiada.'))} className="erp-btn-secondary px-2 py-1 text-xs">
                          Copiar linha digitável
                        </button>
                      )}
                      {t.boletoPix && (
                        <button type="button" onClick={() => void navigator.clipboard.writeText(t.boletoPix!).then(() => toast.success('Pix copia e cola copiado.'))} className="erp-btn-secondary px-2 py-1 text-xs">
                          Copiar Pix
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => run(async () => { const pdf = await ticketsService.c6Boleto('pdf', t.id); window.open(URL.createObjectURL(pdf!), '_blank'); })}
                        className="erp-btn-secondary px-2 py-1 text-xs"
                      >
                        Baixar PDF
                      </button>
                      {t.boletoStatus !== 'PAID' && !closed && can('financial', 'update') && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => window.confirm('Cancelar este boleto no C6 Bank? Ele deixa de poder ser pago.') && run(() => ticketsService.c6Boleto('cancel', t.id), 'Boleto cancelado no C6.')}
                          className="erp-btn-secondary px-2 py-1 text-xs text-red-700 dark:text-red-400"
                        >
                          Cancelar boleto
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                !closed && can('financial', 'update') && (
                  <div className="space-y-2">
                  <button type="button" disabled={busy || t.receivable.status !== 'open'} onClick={() => run(() => ticketsService.c6Boleto('issue', t.id), 'Boleto C6 emitido.')} className="erp-btn-primary">
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wallet className="h-4 w-4" />}
                    Emitir boleto C6 (com Pix)
                  </button>
                  <details className="text-xs text-slate-500">
                    <summary className="cursor-pointer">Boleto de outro banco (registrar à mão)</summary>
                  <form
                    className="grid grid-cols-1 gap-2 sm:grid-cols-4"
                    onSubmit={(e) => {
                      e.preventDefault();
                      run(() => ticketsService.registerBoleto(t.id, boleto.bank, boleto.number, boleto.due), 'Boleto registrado.');
                    }}
                  >
                    <input aria-label="Banco" placeholder="Banco" value={boleto.bank} onChange={(e) => setBoleto({ ...boleto, bank: e.target.value })} className="erp-input" />
                    <input aria-label="Nosso número" placeholder="Nosso número" value={boleto.number} onChange={(e) => setBoleto({ ...boleto, number: e.target.value })} className="erp-input" />
                    <input aria-label="Vencimento do boleto" type="date" value={boleto.due} onChange={(e) => setBoleto({ ...boleto, due: e.target.value })} className="erp-input" />
                    <button type="submit" disabled={busy} className="erp-btn-secondary">Registrar boleto</button>
                  </form>
                  </details>
                  </div>
                )
              )}

              {t.invoice ? (
                <p>Nota fiscal: {t.invoice.model === 'nfe' ? 'NF-e' : 'NFS-e'} {t.invoice.number}</p>
              ) : (
                !closed && can('financial', 'update') && (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                    <select aria-label="Nota fiscal" value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} className="erp-input sm:col-span-3">
                      <option value="">{linkable.length ? 'Nota fiscal autorizada…' : 'Nenhuma nota autorizada deste cliente (registre em Faturamento)'}</option>
                      {linkable.map((i) => (
                        <option key={i.id} value={i.id}>{i.model === 'nfe' ? 'NF-e' : 'NFS-e'} {i.number} · {formatCurrencyBRL(i.amount)} · {i.customerName}</option>
                      ))}
                    </select>
                    <button type="button" disabled={busy || !invoiceId} onClick={() => run(() => ticketsService.linkInvoice(t.id, invoiceId), 'Nota vinculada.')} className="erp-btn-secondary">Vincular nota</button>
                  </div>
                )
              )}

              {t.finishedAt ? (
                <p className="font-medium text-emerald-700 dark:text-emerald-300">Atendimento finalizado em {dateTime(t.finishedAt)}.</p>
              ) : (
                can('financial', 'update') && (
                  <button
                    type="button"
                    disabled={busy || !t.invoice || t.receivable.status !== 'paid'}
                    title={!t.invoice ? 'Vincule a nota fiscal' : t.receivable.status !== 'paid' ? 'Baixe o recebimento no Financeiro' : undefined}
                    onClick={() => run(() => ticketsService.finish(t.id), 'Atendimento finalizado.')}
                    className="erp-btn-primary bg-emerald-600 hover:bg-emerald-700"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Encerrar atendimento
                  </button>
                )
              )}
            </div>
          )}
        </Section>
      </div>

      <div className="max-w-3xl">
        <QuoteHistory history={t.history.map((h) => ({ ...h, action: 'status' }))} />
      </div>

      <ActionModal
        open={cancelOpen}
        title={`Cancelar ${t.number}`}
        description="O atendimento fica registrado como cancelado, com o histórico preservado."
        confirmLabel="Cancelar atendimento"
        noteLabel="Motivo do cancelamento"
        requireNote
        danger
        pending={busy}
        onClose={() => setCancelOpen(false)}
        onConfirm={(reason) => run(() => ticketsService.cancel(t.id, reason), 'Atendimento cancelado.', () => setCancelOpen(false))}
      />
    </div>
  );
}
