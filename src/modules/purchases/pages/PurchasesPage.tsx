import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Loader2, Plus, Search } from 'lucide-react';
import { useCompany } from '@/contexts/CompanyContext';
import { EmptyState } from '@/components/feedback/EmptyState';
import { SuppliersTab } from '@/modules/settings/components/SuppliersTab';
import { PurchaseStatusBadge, isLate } from '@/modules/purchases/components/PurchaseParts';
import { purchasesService } from '@/modules/purchases/services/purchasesService';
import { purchaseTotal } from '@/modules/purchases/purchaseMath';
import { PURCHASE_STATUS_LABEL, type Purchase, type PurchaseStatus } from '@/modules/purchases/types';
import { formatCurrencyBRL, formatDateBR } from '@/utils/formatters';

type Filter = 'all' | PurchaseStatus | 'late';
const FILTERS: Filter[] = ['all', 'draft', 'approved', 'late', 'partial', 'received', 'cancelled'];
const FILTER_LABEL: Record<Filter, string> = { all: 'Todas', late: 'Atrasadas', ...PURCHASE_STATUS_LABEL };
const TABS = [
  ['purchases', 'Histórico de compras'],
  ['suppliers', 'Fornecedores'],
] as const;

const matches = (p: Purchase, f: Filter) => (f === 'all' ? true : f === 'late' ? isLate(p) : p.status === f);

export function PurchasesPage() {
  const { activeCompany, hasPermission } = useCompany();
  const companyId = activeCompany?.id ?? '';
  const navigate = useNavigate();
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('purchases');
  const [filter, setFilter] = useState<Filter>('all');
  const [supplier, setSupplier] = useState('');
  const [search, setSearch] = useState('');

  const { data: purchases = [], isLoading } = useQuery({
    queryKey: ['purchases', companyId],
    queryFn: () => purchasesService.listPurchases(companyId),
    enabled: Boolean(companyId),
  });

  const supplierNames = useMemo(() => [...new Set(purchases.map((p) => p.supplierName))].sort(), [purchases]);
  const scoped = useMemo(() => {
    const term = search.trim().toLowerCase();
    return purchases
      .filter((p) => !supplier || p.supplierName === supplier)
      .filter((p) => !term || `${p.number} ${p.supplierName} ${p.orderNumber ?? ''} ${p.items.map((i) => i.description).join(' ')}`.toLowerCase().includes(term));
  }, [purchases, supplier, search]);
  const rows = scoped.filter((p) => matches(p, filter));
  const shownTotal = rows.filter((p) => p.status !== 'cancelled').reduce((s, p) => s + purchaseTotal(p.items), 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">Compras</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Compras a fornecedores com consulta de estoque e conferência do recebimento.</p>
        </div>
        {tab === 'purchases' && hasPermission('purchases', 'create') && (
          <Link to="/compras/nova" className="erp-btn-primary">
            <Plus className="h-4 w-4" />
            Nova compra
          </Link>
        )}
      </div>

      <div className="flex gap-1 border-b border-slate-200 dark:border-slate-800" role="tablist">
        {TABS.map(([key, label]) => (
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

      {tab === 'suppliers' ? (
        <SuppliersTab />
      ) : (
        <>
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
                  {FILTER_LABEL[f]} <span className="opacity-70">({scoped.filter((p) => matches(p, f)).length})</span>
                </button>
              ))}
            </div>
            <div className="flex w-full gap-2 lg:max-w-lg">
              <label className="sr-only" htmlFor="filter-supplier">Fornecedor</label>
              <select id="filter-supplier" value={supplier} onChange={(e) => setSupplier(e.target.value)} className="erp-input">
                <option value="">Todos os fornecedores</option>
                {supplierNames.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              <div className="relative w-full">
                <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Número, pedido ou produto..." className="erp-input pl-9" />
              </div>
            </div>
          </div>

          {isLoading ? (
            <div className="flex justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
            </div>
          ) : rows.length === 0 ? (
            <EmptyState title="Nenhuma compra encontrada" description="Ajuste os filtros ou registre uma nova compra." />
          ) : (
            <div className="erp-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-3">Número</th>
                      <th className="px-4 py-3">Fornecedor / pedido</th>
                      <th className="px-4 py-3">Emissão</th>
                      <th className="px-4 py-3">Previsão de entrega</th>
                      <th className="px-4 py-3 text-right">Total</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
                    {rows.map((p) => (
                      <tr key={p.id} onClick={() => navigate(`/compras/${p.id}`)} className="cursor-pointer hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3">
                          <Link
                            to={`/compras/${p.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="font-mono text-xs font-semibold text-brand-700 hover:underline dark:text-cyan-300"
                          >
                            {p.number}
                          </Link>
                        </td>
                        <td className="max-w-xs px-4 py-3">
                          <p className="truncate font-medium text-slate-900 dark:text-white">{p.supplierName}</p>
                          <p className="truncate text-xs text-slate-500">
                            {p.orderNumber ? `Pedido ${p.orderNumber}` : 'Sem pedido vinculado'} · {p.items.length} {p.items.length === 1 ? 'produto' : 'produtos'}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{formatDateBR(p.createdAt)}</td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{formatDateBR(`${p.expectedDelivery}T12:00:00`)}</td>
                        <td className="px-4 py-3 text-right font-medium text-slate-900 dark:text-white">{formatCurrencyBRL(purchaseTotal(p.items))}</td>
                        <td className="px-4 py-3">
                          <PurchaseStatusBadge purchase={p} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t border-slate-200 text-sm dark:border-slate-800">
                    <tr>
                      <td colSpan={4} className="px-4 py-3 text-right text-slate-500">
                        Total exibido (sem canceladas)
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-slate-900 dark:text-white">{formatCurrencyBRL(shownTotal)}</td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
