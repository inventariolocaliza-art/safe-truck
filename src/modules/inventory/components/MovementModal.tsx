import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { Modal } from '@/components/ui/Modal';
import { NumInput } from '@/modules/quotes/components/NumInput';
import { INVENTORY_SETTINGS, inventoryService, localToday } from '@/modules/inventory/services/inventoryService';
import { fmtQty, movementDelta, round3, validateQuantity } from '@/modules/inventory/stockMath';
import { ORIGINS_BY_TYPE, ORIGIN_LABEL, TYPE_LABEL, type MovementOrigin, type MovementType, type ProductWithBalance } from '@/modules/inventory/types';

const TITLE: Record<MovementType, string> = {
  in: 'Registrar entrada de material',
  out: 'Registrar saída de material',
  adjust: 'Ajuste de inventário',
};

const REFERENCE_HINT: Partial<Record<MovementOrigin, string>> = {
  purchase: 'Ex.: NF 12.345',
  service: 'Ex.: ORC-000012',
  fleet: 'Ex.: placa ABC-1D23',
  return: 'Ex.: requisição ou ficha',
};

export function MovementModal({
  companyId,
  type,
  productId,
  products,
  onClose,
}: {
  companyId: string;
  type: MovementType | null;
  productId?: string;
  products: ProductWithBalance[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const { profile, user } = useAuth();
  const userName = profile?.full_name || user?.email || 'Usuário';

  const [product, setProduct] = useState('');
  const [quantity, setQuantity] = useState(0);
  const [origin, setOrigin] = useState<MovementOrigin>('other');
  const [reference, setReference] = useState('');
  const [date, setDate] = useState(localToday());
  const [reason, setReason] = useState('');
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (!type) return;
    const selected = products.find((p) => p.id === productId);
    setProduct(productId ?? '');
    setQuantity(type === 'adjust' && selected ? selected.balance : 0);
    setOrigin(ORIGINS_BY_TYPE[type][0]);
    setReference('');
    setDate(localToday());
    setReason('');
    setSubmitted(false);
  }, [type, productId, products]);

  const save = useMutation({
    mutationFn: () =>
      inventoryService.registerMovement(companyId, { productId: product, type: type!, origin, reference, quantity, date, reason }, userName),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['inventory', companyId] });
      toast.success(`${TYPE_LABEL[type!]} registrada.`);
      onClose();
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao registrar movimentação.'),
  });

  if (!type) return null;

  const selected = products.find((p) => p.id === product);
  const balance = selected?.balance ?? 0;
  const errors = {
    product: !selected ? 'Selecione o produto.' : null,
    quantity: selected ? validateQuantity(type, balance, quantity, INVENTORY_SETTINGS.allowNegativeStock) : null,
    reason: reason.trim().length < 3 ? 'Informe o motivo (mínimo 3 caracteres).' : null,
    date: !date || date > localToday() ? 'A data não pode ser futura.' : null,
  };
  const valid = Object.values(errors).every((e) => !e);
  const delta = selected ? movementDelta(type, balance, quantity) : 0;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (valid) save.mutate();
  };

  const err = (msg: string | null) => submitted && msg && <p className="mt-1 text-xs text-red-600">{msg}</p>;

  return (
    <Modal open onClose={onClose} title={TITLE[type]} description="Usuário, data e hora ficam registrados no histórico.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div>
          <label className="erp-label" htmlFor="mv-product">Produto *</label>
          <select id="mv-product" className="erp-input" value={product} onChange={(e) => {
            setProduct(e.target.value);
            if (type === 'adjust') setQuantity(products.find((p) => p.id === e.target.value)?.balance ?? 0);
          }}>
            <option value="">Selecione…</option>
            {products.filter((p) => p.isActive).map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} — {p.name} (saldo {fmtQty(p.balance)} {p.unit})
              </option>
            ))}
          </select>
          {err(errors.product)}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="erp-label" htmlFor="mv-qty">
              {type === 'adjust' ? 'Quantidade contada *' : 'Quantidade *'} {selected && <span className="font-normal text-slate-400">({selected.unit})</span>}
            </label>
            <NumInput id="mv-qty" value={quantity} onChange={setQuantity} />
            {err(errors.quantity)}
          </div>
          <div>
            <label className="erp-label" htmlFor="mv-date">Data *</label>
            <input id="mv-date" type="date" max={localToday()} className="erp-input" value={date} onChange={(e) => setDate(e.target.value)} />
            {err(errors.date)}
          </div>
        </div>

        {selected && (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 rounded-lg bg-slate-50 px-4 py-3 text-sm tabular-nums dark:bg-slate-800/60">
            <span className="text-slate-500">Saldo atual: <strong className="text-slate-900 dark:text-white">{fmtQty(balance)} {selected.unit}</strong></span>
            <span className="text-slate-500">Variação: <strong className={delta < 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}>{delta > 0 ? '+' : ''}{fmtQty(delta)}</strong></span>
            <span className="text-slate-500">Saldo após: <strong className="text-slate-900 dark:text-white">{fmtQty(round3(balance + delta))} {selected.unit}</strong></span>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="erp-label" htmlFor="mv-origin">Origem *</label>
            <select id="mv-origin" className="erp-input" value={origin} onChange={(e) => setOrigin(e.target.value as MovementOrigin)}>
              {ORIGINS_BY_TYPE[type].map((o) => (
                <option key={o} value={o}>{ORIGIN_LABEL[o]}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="erp-label" htmlFor="mv-ref">Documento / referência</label>
            <input id="mv-ref" className="erp-input" value={reference} onChange={(e) => setReference(e.target.value)} placeholder={REFERENCE_HINT[origin] ?? 'Opcional'} />
          </div>
        </div>

        <div>
          <label className="erp-label" htmlFor="mv-reason">Motivo *</label>
          <textarea id="mv-reason" rows={2} className="erp-input" value={reason} onChange={(e) => setReason(e.target.value)} />
          {err(errors.reason)}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="erp-btn-secondary">Cancelar</button>
          <button type="submit" disabled={save.isPending} className="erp-btn-primary">
            {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Registrar {TYPE_LABEL[type].toLowerCase()}
          </button>
        </div>
      </form>
    </Modal>
  );
}
