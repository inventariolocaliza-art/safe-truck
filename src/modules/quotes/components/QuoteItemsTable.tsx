import { PackagePlus, Plus, Trash2 } from 'lucide-react';
import { NumInput } from '@/modules/quotes/components/NumInput';
import { MarginText } from '@/modules/quotes/components/CatalogTab';
import { blankItem, itemFromCatalog } from '@/modules/quotes/services/quotesService';
import { lineTotals } from '@/modules/quotes/quoteMath';
import { KIND_LABEL, type CatalogItem, type QuoteItem } from '@/modules/quotes/types';
import { formatCurrencyBRL } from '@/utils/formatters';

export function QuoteItemsTable({
  items,
  catalog,
  editable,
  onChange,
}: {
  items: QuoteItem[];
  catalog: CatalogItem[];
  editable: boolean;
  onChange: (items: QuoteItem[]) => void;
}) {
  const update = (id: string, patch: Partial<QuoteItem>) =>
    onChange(items.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  const activeCatalog = catalog.filter((c) => c.isActive);

  return (
    <section className="erp-card p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Itens</h2>
        {editable && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative">
              <span className="sr-only">Adicionar item do catálogo</span>
              <PackagePlus className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <select
                value=""
                onChange={(e) => {
                  const c = activeCatalog.find((x) => x.id === e.target.value);
                  if (c) onChange([...items, itemFromCatalog(c)]);
                }}
                className="erp-input w-64 py-2 pl-9"
              >
                <option value="">Adicionar do catálogo…</option>
                {(['product', 'service'] as const).map((kind) => (
                  <optgroup key={kind} label={kind === 'product' ? 'Produtos' : 'Serviços'}>
                    {activeCatalog
                      .filter((c) => c.kind === kind)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.code} — {c.name} ({formatCurrencyBRL(c.unitPrice)}/{c.unit})
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <button type="button" onClick={() => onChange([...items, blankItem()])} className="erp-btn-secondary py-2">
              <Plus className="h-4 w-4" />
              Item avulso
            </button>
          </div>
        )}
      </div>

      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 px-4 py-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
          Nenhum item. Adicione produtos ou serviços do catálogo, ou um item avulso.
        </p>
      ) : (
        <div className="-mx-5 overflow-x-auto px-5">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="text-xs uppercase text-slate-500 dark:text-slate-400">
              <tr className="border-b border-slate-200 dark:border-slate-800">
                <th className="py-2 pr-2 font-medium">Descrição</th>
                <th className="w-20 px-1 py-2 text-right font-medium">Qtd</th>
                <th className="w-20 px-1 py-2 font-medium">Unid.</th>
                <th className="w-28 px-1 py-2 text-right font-medium">Custo unit.</th>
                <th className="w-28 px-1 py-2 text-right font-medium">Preço unit.</th>
                <th className="w-20 px-1 py-2 text-right font-medium">Desc. %</th>
                <th className="w-28 px-1 py-2 text-right font-medium">Total</th>
                <th className="w-20 py-2 pl-1 text-right font-medium">Margem</th>
                {editable && <th className="w-10" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 align-top tabular-nums dark:divide-slate-800">
              {items.map((item, index) => {
                const t = lineTotals(item);
                const n = index + 1;
                return (
                  <tr key={item.id}>
                    <td className="py-2 pr-2">
                      {editable ? (
                        <input
                          value={item.description}
                          onChange={(e) => update(item.id, { description: e.target.value })}
                          aria-label={`Descrição do item ${n}`}
                          placeholder="Descrição do item"
                          className="erp-input py-2"
                        />
                      ) : (
                        <p className="py-2 font-medium text-slate-900 dark:text-white">{item.description}</p>
                      )}
                      <p className="mt-1 text-[11px] text-slate-400">
                        {KIND_LABEL[item.kind]}
                        {item.catalogItemId ? ' · do catálogo' : ' · avulso'}
                      </p>
                    </td>
                    {editable ? (
                      <>
                        <td className="px-1 py-2">
                          <NumInput value={item.quantity} onChange={(v) => update(item.id, { quantity: v })} aria-label={`Quantidade do item ${n}`} className="py-2" />
                        </td>
                        <td className="px-1 py-2">
                          <input
                            value={item.unit}
                            onChange={(e) => update(item.id, { unit: e.target.value })}
                            aria-label={`Unidade do item ${n}`}
                            className="erp-input py-2"
                          />
                        </td>
                        <td className="px-1 py-2">
                          <NumInput value={item.unitCost} onChange={(v) => update(item.id, { unitCost: v })} aria-label={`Custo unitário do item ${n}`} className="py-2" />
                        </td>
                        <td className="px-1 py-2">
                          <NumInput value={item.unitPrice} onChange={(v) => update(item.id, { unitPrice: v })} aria-label={`Preço unitário do item ${n}`} className="py-2" />
                        </td>
                        <td className="px-1 py-2">
                          <NumInput value={item.discountPct} onChange={(v) => update(item.id, { discountPct: v })} aria-label={`Desconto do item ${n}`} className="py-2" />
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="px-1 py-4 text-right">{item.quantity.toLocaleString('pt-BR')}</td>
                        <td className="px-1 py-4 text-slate-600 dark:text-slate-300">{item.unit}</td>
                        <td className="px-1 py-4 text-right text-slate-600 dark:text-slate-300">{formatCurrencyBRL(item.unitCost)}</td>
                        <td className="px-1 py-4 text-right">{formatCurrencyBRL(item.unitPrice)}</td>
                        <td className="px-1 py-4 text-right">{item.discountPct.toLocaleString('pt-BR')}%</td>
                      </>
                    )}
                    <td className="px-1 py-4 text-right font-medium text-slate-900 dark:text-white">
                      {formatCurrencyBRL(t.total)}
                      {t.discount > 0 && <p className="text-[11px] font-normal text-slate-400">−{formatCurrencyBRL(t.discount)}</p>}
                    </td>
                    <td className="py-4 pl-1 text-right">
                      <MarginText pct={t.marginPct} />
                    </td>
                    {editable && (
                      <td className="py-2 pl-1 text-right">
                        <button
                          type="button"
                          onClick={() => onChange(items.filter((i) => i.id !== item.id))}
                          className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                          aria-label={`Remover item ${n}`}
                          title="Remover item"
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
