import { useEffect, useState, type ReactNode } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { NumInput } from '@/modules/quotes/components/NumInput';
import { localToday } from '@/modules/inventory/services/inventoryService';
import { daysLate, displayStatus } from '@/modules/financial/financeMath';
import {
  KIND_LABEL,
  PAYMENT_METHODS,
  STATUS_LABEL,
  type DisplayStatus,
  type EntryDraft,
  type EntryKind,
  type FinanceEntry,
  type HistoryEntry,
  type Settlement,
} from '@/modules/financial/types';
import { formatCurrencyBRL } from '@/utils/formatters';

export const dateBR = (d: string | null) => (d ? d.split('-').reverse().join('/') : '—');
const VARIANT: Record<DisplayStatus, 'info' | 'danger' | 'success' | 'neutral'> = { open: 'info', overdue: 'danger', paid: 'success', cancelled: 'neutral' };

export function EntryStatusBadge({ entry }: { entry: Pick<FinanceEntry, 'kind' | 'status' | 'dueDate'> }) {
  const today = localToday();
  const s = displayStatus(entry, today);
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge variant={VARIANT[s]}>{STATUS_LABEL[entry.kind][s]}</Badge>
      {s === 'overdue' && <span className="text-xs text-red-600 dark:text-red-400">{daysLate(entry.dueDate, today)} d</span>}
    </span>
  );
}

export function StatCard({ label, value, hint, tone = 'default' }: { label: string; value: string; hint?: string; tone?: 'default' | 'danger' | 'success' }) {
  const color = tone === 'danger' ? 'text-red-600 dark:text-red-400' : tone === 'success' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-900 dark:text-white';
  return (
    <div className="erp-card px-4 py-3">
      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</p>
      <p className={`mt-1 text-xl font-semibold tabular-nums ${color}`}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
}

export function ExportButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="erp-btn-secondary">
      <Download className="h-4 w-4" />
      Exportar Excel
    </button>
  );
}

export function Field({ label, htmlFor, children, className = '' }: { label: string; htmlFor: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <label className="erp-label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
    </div>
  );
}

export function FormActions({ pending, label, onClose }: { pending: boolean; label: string; onClose: () => void }) {
  return (
    <div className="flex justify-end gap-2 pt-2">
      <button type="button" onClick={onClose} className="erp-btn-secondary">
        Voltar
      </button>
      <button type="submit" disabled={pending} className="erp-btn-primary">
        {pending && <Loader2 className="h-4 w-4 animate-spin" />}
        {label}
      </button>
    </div>
  );
}

export interface Option {
  id: string;
  name: string;
}

/** Cadastro e edição de título a pagar/receber. */
export function EntryModal({
  open,
  kind,
  editing,
  parties,
  categories,
  pending,
  onClose,
  onSave,
}: {
  open: boolean;
  kind: EntryKind;
  editing: FinanceEntry | null;
  parties: Option[];
  categories: Option[];
  pending: boolean;
  onClose: () => void;
  onSave: (draft: EntryDraft) => void;
}) {
  const blank = (): EntryDraft => {
    const today = localToday();
    return { kind, description: '', partyId: '', partyName: '', categoryId: '', categoryName: '', document: '', amount: 0, issueDate: today, dueDate: today, notes: '' };
  };
  const [d, setD] = useState<EntryDraft>(blank);
  useEffect(() => {
    if (open) setD(editing ? { ...editing } : blank());
  }, [open, editing]);
  const set = <K extends keyof EntryDraft>(k: K, v: EntryDraft[K]) => setD((x) => ({ ...x, [k]: v }));
  const fromInvoice = Boolean(editing?.invoiceId);
  const L = KIND_LABEL[kind];

  return (
    <Modal open={open} onClose={onClose} title={editing ? 'Editar lançamento' : kind === 'payable' ? 'Nova despesa' : 'Novo recebimento'} description={L.title} maxWidthClass="max-w-2xl">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave(d);
        }}
        className="grid gap-4 sm:grid-cols-2"
      >
        <Field label="Descrição *" htmlFor="fe-desc" className="sm:col-span-2">
          <input id="fe-desc" value={d.description} onChange={(e) => set('description', e.target.value)} className="erp-input" autoFocus />
        </Field>
        <Field label={`${L.party} *`} htmlFor="fe-party">
          <select
            id="fe-party"
            value={d.partyId}
            disabled={fromInvoice}
            onChange={(e) => setD((x) => ({ ...x, partyId: e.target.value, partyName: parties.find((p) => p.id === e.target.value)?.name ?? '' }))}
            className="erp-input"
          >
            <option value="">Selecione...</option>
            {parties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Categoria *" htmlFor="fe-cat">
          <select
            id="fe-cat"
            value={d.categoryId}
            onChange={(e) => setD((x) => ({ ...x, categoryId: e.target.value, categoryName: categories.find((c) => c.id === e.target.value)?.name ?? '' }))}
            className="erp-input"
          >
            <option value="">Selecione...</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Valor (R$) *" htmlFor="fe-amount">
          <NumInput id="fe-amount" value={d.amount} onChange={(v) => set('amount', v)} disabled={fromInvoice} />
        </Field>
        <Field label="Nº do documento" htmlFor="fe-doc">
          <input id="fe-doc" value={d.document} onChange={(e) => set('document', e.target.value)} placeholder="Boleto, NF, contrato..." className="erp-input" />
        </Field>
        <Field label="Emissão *" htmlFor="fe-issue">
          <input id="fe-issue" type="date" value={d.issueDate} onChange={(e) => set('issueDate', e.target.value)} className="erp-input" />
        </Field>
        <Field label="Vencimento *" htmlFor="fe-due">
          <input id="fe-due" type="date" value={d.dueDate} onChange={(e) => set('dueDate', e.target.value)} className="erp-input" />
        </Field>
        <Field label="Observações" htmlFor="fe-notes" className="sm:col-span-2">
          <textarea id="fe-notes" rows={2} value={d.notes} onChange={(e) => set('notes', e.target.value)} className="erp-input" />
        </Field>
        {fromInvoice && <p className="text-xs text-slate-500 sm:col-span-2">Valor e cliente vêm da nota fiscal de origem.</p>}
        <div className="sm:col-span-2">
          <FormActions pending={pending} label="Salvar" onClose={onClose} />
        </div>
      </form>
    </Modal>
  );
}

/** Baixa de pagamento/recebimento. */
export function SettleModal({
  entry,
  pending,
  onClose,
  onConfirm,
}: {
  entry: FinanceEntry | null;
  pending: boolean;
  onClose: () => void;
  onConfirm: (s: Settlement) => void;
}) {
  const [s, setS] = useState<Settlement>({ date: '', amount: 0, method: 'PIX', note: '' });
  useEffect(() => {
    if (entry) setS({ date: localToday(), amount: entry.amount, method: 'PIX', note: '' });
  }, [entry]);
  if (!entry) return null;
  const diff = Math.round((s.amount - entry.amount) * 100) / 100;

  return (
    <Modal open onClose={onClose} title={KIND_LABEL[entry.kind].settle} description={`${entry.description} · ${entry.partyName}`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onConfirm(s);
        }}
        className="grid gap-4 sm:grid-cols-2"
      >
        <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm sm:col-span-2 dark:bg-slate-800/60">
          Valor do título: <strong className="tabular-nums">{formatCurrencyBRL(entry.amount)}</strong> · vencimento {dateBR(entry.dueDate)}
        </div>
        <Field label="Data *" htmlFor="st-date">
          <input id="st-date" type="date" max={localToday()} value={s.date} onChange={(e) => setS({ ...s, date: e.target.value })} className="erp-input" />
        </Field>
        <Field label="Valor (R$) *" htmlFor="st-amount">
          <NumInput id="st-amount" value={s.amount} onChange={(v) => setS({ ...s, amount: v })} />
        </Field>
        <Field label="Forma *" htmlFor="st-method">
          <select id="st-method" value={s.method} onChange={(e) => setS({ ...s, method: e.target.value })} className="erp-input">
            {PAYMENT_METHODS.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </Field>
        <div className="flex items-end pb-2.5 text-sm text-slate-500">
          {diff > 0 && <span>Juros/multa: {formatCurrencyBRL(diff)}</span>}
          {diff < 0 && <span>Desconto: {formatCurrencyBRL(-diff)}</span>}
        </div>
        <Field label="Observação" htmlFor="st-note" className="sm:col-span-2">
          <input id="st-note" value={s.note} onChange={(e) => setS({ ...s, note: e.target.value })} className="erp-input" />
        </Field>
        <div className="sm:col-span-2">
          <FormActions pending={pending} label="Confirmar baixa" onClose={onClose} />
        </div>
      </form>
    </Modal>
  );
}

export function HistoryModal({ title, history, onClose }: { title: string | null; history: HistoryEntry[]; onClose: () => void }) {
  return (
    <Modal open={title !== null} onClose={onClose} title="Histórico" description={title ?? ''}>
      <ol className="space-y-4">
        {[...history].reverse().map((h) => (
          <li key={h.id} className="border-l-2 border-slate-200 pl-3 dark:border-slate-700">
            <p className="text-sm font-medium text-slate-900 dark:text-white">{h.summary}</p>
            <p className="text-xs text-slate-500">
              {new Date(h.at).toLocaleString('pt-BR')} · {h.userName}
            </p>
            {h.details.length > 0 && (
              <ul className="mt-1 space-y-0.5 text-xs text-slate-600 dark:text-slate-300">
                {h.details.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </Modal>
  );
}
