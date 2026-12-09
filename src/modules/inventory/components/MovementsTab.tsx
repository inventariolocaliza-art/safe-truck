import { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { EmptyState } from '@/components/feedback/EmptyState';
import { MovementTypeBadge } from '@/modules/inventory/components/StockBadges';
import { fmtQty } from '@/modules/inventory/stockMath';
import { ORIGIN_LABEL, type MovementType, type ProductWithBalance, type StockMovement } from '@/modules/inventory/types';
import { formatDateBR } from '@/utils/formatters';

type Filter = 'all' | MovementType;
const FILTERS: [Filter, string][] = [
  ['all', 'Todas'],
  ['in', 'Entradas'],
  ['out', 'Saídas'],
  ['adjust', 'Ajustes'],
];

export function MovementsTab({
  movements,
  products,
  productId,
  onProductChange,
}: {
  movements: StockMovement[];
  products: ProductWithBalance[];
  productId: string;
  onProductChange: (id: string) => void;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return movements
      .filter((m) => filter === 'all' || m.type === filter)
      .filter((m) => !productId || m.productId === productId)
      .filter((m) => {
        if (!term) return true;
        const p = byId.get(m.productId);
        return `${p?.code} ${p?.name} ${m.reason} ${m.reference} ${m.userName} ${ORIGIN_LABEL[m.origin]}`.toLowerCase().includes(term);
      });
  }, [movements, filter, productId, search, byId]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-2">
          {FILTERS.map(([f, label]) => (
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
              {label}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="flex items-center gap-1">
            <select aria-label="Filtrar por produto" className="erp-input sm:w-64" value={productId} onChange={(e) => onProductChange(e.target.value)}>
              <option value="">Todos os produtos</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
              ))}
            </select>
            {productId && (
              <button type="button" onClick={() => onProductChange('')} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Limpar filtro de produto">
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          <div className="relative sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Motivo, documento, usuário…" className="erp-input pl-9" />
          </div>
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyState title="Nenhuma movimentação encontrada" description="Ajuste os filtros ou registre uma entrada, saída ou ajuste." />
      ) : (
        <div className="erp-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">Data</th>
                  <th className="px-4 py-3">Produto</th>
                  <th className="px-4 py-3">Tipo</th>
                  <th className="px-4 py-3">Origem</th>
                  <th className="px-4 py-3 text-right">Quantidade</th>
                  <th className="px-4 py-3 text-right">Saldo após</th>
                  <th className="px-4 py-3">Usuário</th>
                  <th className="px-4 py-3">Motivo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
                {rows.map((m) => {
                  const p = byId.get(m.productId);
                  return (
                    <tr key={m.id} className="align-top">
                      <td className="whitespace-nowrap px-4 py-3">
                        <p className="text-slate-900 dark:text-white">{formatDateBR(`${m.date}T12:00:00`)}</p>
                        <p className="text-xs text-slate-500" title="Data e hora do registro">
                          reg. {new Date(m.createdAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
                        </p>
                      </td>
                      <td className="max-w-[220px] px-4 py-3">
                        <p className="truncate font-medium text-slate-900 dark:text-white">{p?.name ?? '—'}</p>
                        <p className="font-mono text-xs text-slate-500">{p?.code}</p>
                      </td>
                      <td className="px-4 py-3"><MovementTypeBadge type={m.type} /></td>
                      <td className="px-4 py-3">
                        <p className="text-slate-700 dark:text-slate-200">{ORIGIN_LABEL[m.origin]}</p>
                        {m.reference && <p className="text-xs text-slate-500">{m.reference}</p>}
                      </td>
                      <td className={`whitespace-nowrap px-4 py-3 text-right font-medium ${m.quantity < 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                        {m.quantity > 0 ? '+' : ''}{fmtQty(m.quantity)} {p?.unit}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right text-slate-700 dark:text-slate-200">{fmtQty(m.balanceAfter)}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-600 dark:text-slate-300">{m.userName}</td>
                      <td className="max-w-[260px] px-4 py-3 text-slate-600 dark:text-slate-300">{m.reason}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
