import { useRef, useState, type FormEvent } from 'react';
import { Camera, ImageOff, Loader2, X } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Badge } from '@/components/ui/Badge';
import { Field, FormActions } from '@/modules/financial/components/FinanceParts';
import { NumInput } from '@/modules/quotes/components/NumInput';
import { localToday } from '@/modules/inventory/services/inventoryService';
import { displayStatus } from '@/modules/expenses/expenseMath';
import { hasNativeCamera, pickNativePhoto } from '@/lib/nativeCamera';
import { useStorageUrl } from '@/lib/storageImage';
import { CATEGORY_LABEL, STATUS_LABEL, type Expense, type ExpenseCategory, type ExpenseDraft } from '@/modules/expenses/types';

const VARIANT = { pending: 'warning', approved: 'info', rejected: 'danger', paid: 'success' } as const;

export function ExpenseStatusBadge({ expense }: { expense: Pick<Expense, 'status' | 'paidAt'> }) {
  const s = displayStatus(expense);
  return <Badge variant={VARIANT[s]}>{STATUS_LABEL[s]}</Badge>;
}

export const blankExpense = (): ExpenseDraft => ({ date: localToday(), category: 'food', amount: 0, description: '', trip: '', receipt: null });

/** Reduz a foto para no máx. 1000 px e JPEG 60% (~80 KB): legível e leve para enviar pelo 4G. */
export function compressImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1000 / Math.max(img.width, img.height));
      const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * scale), height: Math.round(img.height * scale) });
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.6));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Não foi possível ler a imagem. Tente outra foto.'));
    };
    img.src = url;
  });
}

/** Foto do comprovante: no celular abre a câmera traseira; no computador, escolhe o arquivo. */
function ReceiptInput({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (!file.type.startsWith('image/')) {
      setError('Envie uma foto (JPG ou PNG).');
      return;
    }
    setBusy(true);
    try {
      onChange(await compressImage(file));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao ler a foto.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const valueUrl = useStorageUrl(value);
  const openPicker = async () => {
    if (!hasNativeCamera()) return inputRef.current?.click();
    setError(null);
    setBusy(true);
    try {
      const photo = await pickNativePhoto();
      if (photo) onChange(photo);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível abrir a câmera.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <input ref={inputRef} id="exp-receipt" type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} />
      {value ? (
        <div className="relative inline-block">
          <img src={valueUrl} alt="Comprovante" className="max-h-48 rounded-lg border border-slate-200 dark:border-slate-700" />
          <button
            type="button"
            onClick={() => onChange(null)}
            aria-label="Remover foto"
            className="absolute right-1.5 top-1.5 rounded-full bg-slate-900/70 p-1 text-white hover:bg-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => void openPicker()}
          disabled={busy}
          className="flex w-full flex-col items-center gap-1.5 rounded-lg border-2 border-dashed border-slate-300 px-4 py-6 text-sm text-slate-600 hover:border-brand-500 hover:text-brand-700 dark:border-slate-700 dark:text-slate-300"
        >
          {busy ? <Loader2 className="h-6 w-6 animate-spin" /> : <Camera className="h-6 w-6" />}
          Tirar foto ou anexar comprovante
        </button>
      )}
      {error && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}

/** Lançar ou corrigir despesa; monta a cada abertura (draft != null). */
export function ExpenseModal(props: { draft: ExpenseDraft | null; editing: boolean; requireReceipt: boolean; limitWarning: (d: ExpenseDraft) => string | null; pending: boolean; onClose: () => void; onSave: (d: ExpenseDraft) => void }) {
  return props.draft ? <ExpenseForm {...props} draft={props.draft} /> : null;
}

function ExpenseForm({ draft: initial, editing, requireReceipt, limitWarning, pending, onClose, onSave }: Parameters<typeof ExpenseModal>[0] & { draft: ExpenseDraft }) {
  const [d, setD] = useState(initial);
  const set = <K extends keyof ExpenseDraft>(k: K, v: ExpenseDraft[K]) => setD((x) => ({ ...x, [k]: v }));
  const warning = d.amount > 0 ? limitWarning(d) : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave(d);
  };

  return (
    <Modal open onClose={onClose} title={editing ? 'Corrigir despesa' : 'Nova despesa'} description="O reembolso é pago pelo Financeiro depois da aprovação.">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Data *" htmlFor="exp-date">
            <input id="exp-date" type="date" max={localToday()} value={d.date} onChange={(e) => set('date', e.target.value)} className="erp-input" required />
          </Field>
          <Field label="Valor (R$) *" htmlFor="exp-amount">
            <NumInput id="exp-amount" value={d.amount} onChange={(v) => set('amount', v)} required />
          </Field>
        </div>
        <Field label="Categoria *" htmlFor="exp-cat">
          <select id="exp-cat" value={d.category} onChange={(e) => set('category', e.target.value as ExpenseCategory)} className="erp-input">
            {Object.entries(CATEGORY_LABEL).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Descrição *" htmlFor="exp-desc">
          <input id="exp-desc" value={d.description} onChange={(e) => set('description', e.target.value)} className="erp-input" placeholder="Ex.: Almoço na estrada" required />
        </Field>
        <Field label="Viagem / cliente" htmlFor="exp-trip">
          <input id="exp-trip" value={d.trip} onChange={(e) => set('trip', e.target.value)} className="erp-input" placeholder="Ex.: Entrega em Campinas — Construtora Horizonte" />
        </Field>
        <Field label={`Comprovante${requireReceipt ? ' *' : ''}`} htmlFor="exp-receipt">
          <ReceiptInput value={d.receipt} onChange={(v) => set('receipt', v)} />
        </Field>
        {warning && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">{warning}</p>}
        <FormActions pending={pending} label={editing ? 'Salvar correção' : 'Enviar para aprovação'} onClose={onClose} />
      </form>
    </Modal>
  );
}

export function ReceiptModal({ expense, onClose }: { expense: Expense | null; onClose: () => void }) {
  const receiptUrl = useStorageUrl(expense?.receipt);
  return (
    <Modal open={Boolean(expense)} onClose={onClose} title="Comprovante" description={expense ? `${expense.userName} · ${expense.description}` : ''} maxWidthClass="max-w-2xl">
      {expense?.receipt ? (
        <img src={receiptUrl} alt={`Comprovante de ${expense.userName}`} className="mx-auto max-h-[70vh] rounded-lg" />
      ) : (
        <div className="flex flex-col items-center gap-2 py-10 text-sm text-slate-500">
          <ImageOff className="h-8 w-8" />
          Despesa enviada sem foto do comprovante.
        </div>
      )}
    </Modal>
  );
}
