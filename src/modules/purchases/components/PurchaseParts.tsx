import { useEffect, useState } from 'react';
import { CornerDownLeft, Loader2, PackageCheck, Plus, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { NumInput } from '@/modules/quotes/components/NumInput';
import type { ProductWithBalance } from '@/modules/inventory/types';
import { lineTotal, stockCheck } from '@/modules/purchases/purchaseMath';
import { PURCHASE_STATUS_LABEL, type Purchase, type PurchaseItem, type StockBalance } from '@/modules/purchases/types';
import { formatCurrencyBRL } from '@/utils/formatters';

const VARIANT = { draft: 'neutral', approved: 'info', partial: 'warning', received: 'success', cancelled: 'neutral' } as const;
const today = () => new Date().toISOString().slice(0, 10);
const qty = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const EMPTY_STOCK: StockBalance = { onHand: 0, reserved: 0, minStock: 0 };

/** Aguardando entrega e com a previsão vencida. */
export const isLate = (p: Pick<Purchase, 'status' | 'expectedDelivery'>) =>
  (p.status === 'approved' || p.status === 'partial') && p.expectedDelivery < today();

export function PurchaseStatusBadge({ purchase }: { purchase: Pick<Purchase, 'status' | 'expectedDelivery'> }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      <Badge variant={VARIANT[purchase.status]}>{PURCHASE_STATUS_LABEL[purchase.status]}</Badge>
      {isLate(purchase) && <Badge variant="danger">Entrega atrasada</Badge>}
    </span>
  );
}

export const itemFromProduct = (c: ProductWithBalance, neededQty: number, stock: StockBalance | undefined): PurchaseItem => ({
  id: crypto.randomUUID(),
  productId: c.id,
  code: c.code,
  description: c.name,
  unit: c.unit,
  neededQty,
  quantity: Math.max(1, stockCheck(stock ?? EMPTY_STOCK, neededQty).suggested),
  unitCost: c.unitCost,
  receivedQty: 0,
});

/** Itens da compra com a consulta de estoque em cada linha. */
export function PurchaseItemsTable({
  items,
  products,
  stock,
  editable,
  showReceived,
  onChange,
  onNewProduct,
}: {
  items: PurchaseItem[];
  products: ProductWithBalance[];
  stock: Record<string, StockBalance>;
  editable: boolean;
  showReceived: boolean;
  onChange: (items: PurchaseItem[]) => void;
  /** Abre o cadastro de produto do Estoque; ausente sem permissão. */
  onNewProduct?: () => void;
}) {
  const [adding, setAdding] = useState('');
  const update = (id: string, patch: Partial<PurchaseItem>) => onChange(items.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  const available = products.filter((p) => p.isActive && !items.some((i) => i.productId === p.id));

  return (
    <section className="erp-card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Produtos e consulta de estoque</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Sugerido = necessário + estoque mínimo − disponível. Disponível = saldo − reservado.
          </p>
        </div>
        {editable && (
          <div className="flex gap-2">
            <label className="sr-only" htmlFor="add-product">Adicionar produto</label>
            <select id="add-product" value={adding} onChange={(e) => setAdding(e.target.value)} className="erp-input w-64 py-2">
              <option value="">Selecione um produto…</option>
              {available.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} — {p.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!adding}
              onClick={() => {
                const p = products.find((x) => x.id === adding);
                if (p) onChange([...items, itemFromProduct(p, 0, stock[p.id])]);
                setAdding('');
              }}
              className="erp-btn-secondary"
            >
              <Plus className="h-4 w-4" />
              Adicionar
            </button>
            {onNewProduct && (
              <button type="button" onClick={onNewProduct} className="erp-btn-secondary">
                Novo produto
              </button>
            )}
          </div>
        )}
      </div>

      {items.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-slate-500">
          Nenhum produto. Vincule um pedido para trazer os itens ou adicione manualmente.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Produto</th>
                <th className="px-3 py-3 text-right">Disponível</th>
                <th className="px-3 py-3 text-right">Reservado</th>
                <th className="px-3 py-3 text-right">Necessário</th>
                <th className="px-3 py-3 text-right">Sugerido</th>
                <th className="px-3 py-3 text-right">Comprar</th>
                <th className="px-3 py-3 text-right">Custo unit.</th>
                <th className="px-3 py-3 text-right">Total</th>
                {showReceived && <th className="px-3 py-3 text-right">Recebido</th>}
                {editable && <th className="px-3 py-3" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
              {items.map((item) => {
                const c = stockCheck(stock[item.productId] ?? EMPTY_STOCK, item.neededQty);
                const below = item.quantity < c.suggested;
                return (
                  <tr key={item.id}>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900 dark:text-white">{item.description}</p>
                      <p className="font-mono text-[11px] text-slate-500">
                        {item.code} · {item.unit}
                      </p>
                    </td>
                    <td className={`px-3 py-3 text-right ${c.available <= 0 ? 'font-medium text-red-600 dark:text-red-400' : 'text-slate-700 dark:text-slate-200'}`}>
                      {qty(c.available)}
                    </td>
                    <td className="px-3 py-3 text-right text-slate-600 dark:text-slate-300">{qty(c.reserved)}</td>
                    <td className="px-3 py-3 text-right">
                      {editable ? (
                        <NumInput value={item.neededQty} onChange={(v) => update(item.id, { neededQty: v })} aria-label={`Necessário de ${item.description}`} className="w-20 py-1.5" />
                      ) : (
                        qty(item.neededQty)
                      )}
                    </td>
                    <td className="px-3 py-3 text-right">
                      <span className="inline-flex items-center gap-1 font-medium text-brand-700 dark:text-cyan-300">
                        {qty(c.suggested)}
                        {editable && item.quantity !== c.suggested && c.suggested > 0 && (
                          <button
                            type="button"
                            onClick={() => update(item.id, { quantity: c.suggested })}
                            className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-brand-600 dark:hover:bg-slate-800"
                            title="Usar a quantidade sugerida"
                            aria-label={`Usar sugerido em ${item.description}`}
                          >
                            <CornerDownLeft className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right">
                      {editable ? (
                        <NumInput value={item.quantity} onChange={(v) => update(item.id, { quantity: v })} aria-label={`Quantidade a comprar de ${item.description}`} className="w-20 py-1.5" />
                      ) : (
                        <span className="font-medium text-slate-900 dark:text-white">{qty(item.quantity)}</span>
                      )}
                      {below && <p className="mt-0.5 text-[11px] text-amber-600 dark:text-amber-400">abaixo do sugerido</p>}
                    </td>
                    <td className="px-3 py-3 text-right">
                      {editable ? (
                        <NumInput value={item.unitCost} onChange={(v) => update(item.id, { unitCost: v })} aria-label={`Custo unitário de ${item.description}`} className="w-24 py-1.5" />
                      ) : (
                        formatCurrencyBRL(item.unitCost)
                      )}
                    </td>
                    <td className="px-3 py-3 text-right font-medium text-slate-900 dark:text-white">{formatCurrencyBRL(lineTotal(item))}</td>
                    {showReceived && (
                      <td className={`px-3 py-3 text-right ${item.receivedQty >= item.quantity ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-300'}`}>
                        {qty(item.receivedQty)} / {qty(item.quantity)}
                      </td>
                    )}
                    {editable && (
                      <td className="px-3 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => onChange(items.filter((i) => i.id !== item.id))}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                          aria-label={`Remover ${item.description}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Conferência do recebimento: quanto chegou de cada item pendente. */
export function ReceiveModal({
  open,
  purchase,
  pending,
  onClose,
  onConfirm,
}: {
  open: boolean;
  purchase: Purchase;
  pending: boolean;
  onClose: () => void;
  onConfirm: (lines: { itemId: string; quantity: number }[], note: string) => void;
}) {
  const pendingItems = purchase.items.filter((i) => i.receivedQty < i.quantity);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!open) return;
    setCounts(Object.fromEntries(pendingItems.map((i) => [i.id, i.quantity - i.receivedQty])));
    setNote('');
  }, [open]);

  const divergent = pendingItems.some((i) => (counts[i.id] ?? 0) !== i.quantity - i.receivedQty);

  return (
    <Modal
      open={open}
      onClose={onClose}
      maxWidthClass="max-w-2xl"
      title={`Conferir recebimento — ${purchase.number}`}
      description="Informe o que chegou de fato. Cada quantidade conferida gera uma entrada no estoque."
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onConfirm(pendingItems.map((i) => ({ itemId: i.id, quantity: counts[i.id] ?? 0 })), note);
        }}
        className="space-y-4"
      >
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase text-slate-500">
            <tr>
              <th className="py-2">Produto</th>
              <th className="py-2 text-right">Pendente</th>
              <th className="py-2 text-right">Conferido</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
            {pendingItems.map((i) => (
              <tr key={i.id}>
                <td className="py-2 pr-2 text-slate-900 dark:text-white">{i.description}</td>
                <td className="py-2 text-right text-slate-600 dark:text-slate-300">
                  {qty(i.quantity - i.receivedQty)} {i.unit}
                </td>
                <td className="py-2 text-right">
                  <NumInput
                    value={counts[i.id] ?? 0}
                    onChange={(v) => setCounts({ ...counts, [i.id]: v })}
                    aria-label={`Quantidade conferida de ${i.description}`}
                    className="ml-auto w-24 py-1.5"
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div>
          <label className="erp-label" htmlFor="receive-note">
            Observações da conferência {divergent && '(recomendado: explique a divergência)'}
          </label>
          <textarea
            id="receive-note"
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Ex.: NF 12345; 2 unidades avariadas devolvidas"
            className="erp-input"
          />
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="erp-btn-secondary">
            Voltar
          </button>
          <button type="submit" disabled={pending} className="erp-btn-primary">
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <PackageCheck className="h-4 w-4" />}
            Confirmar entrada no estoque
          </button>
        </div>
      </form>
    </Modal>
  );
}
