import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Edit2, FileUp, History, Loader2, Package, Plus, Search, Wallet } from 'lucide-react';
import { useCompany } from '@/contexts/CompanyContext';
import { EmptyState } from '@/components/feedback/EmptyState';
import { inventoryService } from '@/modules/inventory/services/inventoryService';
import { CategoriesTab } from '@/modules/inventory/components/CategoriesTab';
import { ImportModal } from '@/modules/inventory/components/ImportModal';
import { MovementModal } from '@/modules/inventory/components/MovementModal';
import { MovementsTab } from '@/modules/inventory/components/MovementsTab';
import { ProductModal } from '@/modules/inventory/components/ProductModal';
import { StockLevelBadge, TYPE_ICON } from '@/modules/inventory/components/StockBadges';
import { fmtQty, stockLevel } from '@/modules/inventory/stockMath';
import { TYPE_LABEL, type MovementType, type ProductWithBalance } from '@/modules/inventory/types';
import { formatCurrencyBRL } from '@/utils/formatters';
import { useStorageUrl } from '@/lib/storageImage';

function ProductThumb({ src }: { src?: string | null }) {
  const url = useStorageUrl(src);
  return (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800">
      {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : <Package className="h-4 w-4 text-slate-300" />}
    </div>
  );
}

type Tab = 'stock' | 'movements' | 'categories';
type Filter = 'all' | 'low' | 'zero' | 'inactive';
const FILTER_LABEL: Record<Filter, string> = { all: 'Ativos', low: 'Abaixo do mínimo', zero: 'Sem saldo', inactive: 'Inativos' };

const matches = (p: ProductWithBalance, f: Filter) =>
  f === 'inactive' ? !p.isActive : p.isActive && (f === 'all' || stockLevel(p.balance, p.minStock) === f);

export function InventoryPage() {
  const { activeCompany, hasPermission } = useCompany();
  const companyId = activeCompany?.id ?? '';
  const canCreate = hasPermission('inventory', 'create');
  const canAdjust = hasPermission('inventory', 'update');
  const canMove = (t: MovementType) => (t === 'adjust' ? canAdjust : canCreate);

  const [tab, setTab] = useState<Tab>('stock');
  const [filter, setFilter] = useState<Filter>('all');
  const [categoryId, setCategoryId] = useState('');
  const [search, setSearch] = useState('');
  const [historyProduct, setHistoryProduct] = useState('');
  const [movement, setMovement] = useState<{ type: MovementType; productId?: string } | null>(null);
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState<ProductWithBalance | null | undefined>(undefined);

  const enabled = Boolean(companyId);
  const { data: products = [], isLoading } = useQuery({
    queryKey: ['inventory', companyId, 'products'],
    queryFn: () => inventoryService.listProducts(companyId),
    enabled,
  });
  const { data: categories = [] } = useQuery({
    queryKey: ['inventory', companyId, 'categories'],
    queryFn: () => inventoryService.listCategories(companyId),
    enabled,
  });
  const { data: movements = [] } = useQuery({
    queryKey: ['inventory', companyId, 'movements'],
    queryFn: () => inventoryService.listMovements(companyId),
    enabled,
  });

  const categoryName = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const active = products.filter((p) => p.isActive);
  const lowCount = active.filter((p) => stockLevel(p.balance, p.minStock) !== 'ok').length;
  const stockValue = active.reduce((s, p) => s + Math.max(p.balance, 0) * p.unitCost, 0);

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return products
      .filter((p) => matches(p, filter))
      .filter((p) => !categoryId || p.categoryId === categoryId)
      .filter((p) => !term || `${p.code} ${p.name} ${p.location}`.toLowerCase().includes(term));
  }, [products, filter, categoryId, search]);

  const openHistory = (productId: string) => {
    setHistoryProduct(productId);
    setTab('movements');
  };

  const iconBtn = 'rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-brand-600 dark:hover:bg-slate-800';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">Estoque</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Saldos, movimentações e estoque mínimo de {activeCompany?.trade_name ?? activeCompany?.legal_name ?? 'empresa'}.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(['in', 'out', 'adjust'] as const).filter(canMove).map((t) => {
            const Icon = TYPE_ICON[t];
            return (
              <button key={t} type="button" onClick={() => setMovement({ type: t })} className={t === 'in' ? 'erp-btn-primary' : 'erp-btn-secondary'}>
                <Icon className="h-4 w-4" />
                {TYPE_LABEL[t]}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[
          { icon: Package, label: 'Produtos ativos', value: String(active.length) },
          { icon: AlertTriangle, label: 'Abaixo do mínimo ou sem saldo', value: String(lowCount), alert: lowCount > 0 },
          { icon: Wallet, label: 'Valor em estoque (custo)', value: formatCurrencyBRL(stockValue) },
        ].map(({ icon: Icon, label, value, alert }) => (
          <div key={label} className="erp-card flex items-center gap-3 p-4">
            <span className={`rounded-lg p-2 ${alert ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>
              <Icon className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
              <p className="text-xl font-semibold tabular-nums text-slate-900 dark:text-white">{value}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="flex gap-1 border-b border-slate-200 dark:border-slate-800" role="tablist">
        {(
          [
            ['stock', 'Produtos e saldos'],
            ['movements', 'Movimentações'],
            ['categories', 'Categorias'],
          ] as const
        ).map(([key, label]) => (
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

      {isLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
        </div>
      ) : tab === 'movements' ? (
        <MovementsTab movements={movements} products={products} productId={historyProduct} onProductChange={setHistoryProduct} />
      ) : tab === 'categories' ? (
        <CategoriesTab companyId={companyId} categories={categories} products={products} canEdit={canCreate} />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap gap-2">
              {(Object.keys(FILTER_LABEL) as Filter[]).map((f) => (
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
                  {FILTER_LABEL[f]} <span className="opacity-70">({products.filter((p) => matches(p, f)).length})</span>
                </button>
              ))}
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <select aria-label="Filtrar por categoria" className="erp-input sm:w-52" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">Todas as categorias</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <div className="relative sm:w-60">
                <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Código, nome ou local…" className="erp-input pl-9" />
              </div>
              {canCreate && (
                <button type="button" onClick={() => setImporting(true)} className="erp-btn-secondary whitespace-nowrap">
                  <FileUp className="h-4 w-4" />
                  Importar Excel
                </button>
              )}
              {canCreate && (
                <button type="button" onClick={() => setEditing(null)} className="erp-btn-secondary whitespace-nowrap">
                  <Plus className="h-4 w-4" />
                  Novo produto
                </button>
              )}
            </div>
          </div>

          {rows.length === 0 ? (
            <EmptyState title="Nenhum produto encontrado" description="Ajuste os filtros ou cadastre um novo produto." />
          ) : (
            <div className="erp-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[960px] text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-3">Código</th>
                      <th className="px-4 py-3">Produto</th>
                      <th className="px-4 py-3 text-right">Saldo</th>
                      <th className="px-4 py-3 text-right">Mínimo</th>
                      <th className="px-4 py-3 text-right">Custo unit.</th>
                      <th className="px-4 py-3 text-right">Valor</th>
                      <th className="px-4 py-3">Situação</th>
                      <th className="px-4 py-3 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
                    {rows.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3 font-mono text-xs text-slate-600 dark:text-slate-300">{p.code}</td>
                        <td className="max-w-xs px-4 py-3">
                          <div className="flex items-center gap-3">
                            <ProductThumb src={p.photo} />
                            <div className="min-w-0">
                              <p className="truncate font-medium text-slate-900 dark:text-white">{p.name}</p>
                              <p className="truncate text-xs text-slate-500">
                                {[p.categoryId && categoryName.get(p.categoryId), p.location].filter(Boolean).join(' · ') || 'Sem categoria'}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-semibold text-slate-900 dark:text-white">
                          {fmtQty(p.balance)} <span className="font-normal text-slate-500">{p.unit}</span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right text-slate-600 dark:text-slate-300">{fmtQty(p.minStock)}</td>
                        <td className="px-4 py-3 text-right text-slate-600 dark:text-slate-300">{formatCurrencyBRL(p.unitCost)}</td>
                        <td className="px-4 py-3 text-right text-slate-900 dark:text-white">{formatCurrencyBRL(Math.max(p.balance, 0) * p.unitCost)}</td>
                        <td className="px-4 py-3">
                          {p.isActive ? <StockLevelBadge balance={p.balance} minStock={p.minStock} /> : <span className="text-xs text-slate-500">Inativo</span>}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          {p.isActive &&
                            (['in', 'out', 'adjust'] as const).filter(canMove).map((t) => {
                              const Icon = TYPE_ICON[t];
                              return (
                                <button key={t} type="button" onClick={() => setMovement({ type: t, productId: p.id })} className={iconBtn} title={TYPE_LABEL[t]} aria-label={`${TYPE_LABEL[t]} de ${p.name}`}>
                                  <Icon className="h-4 w-4" />
                                </button>
                              );
                            })}
                          <button type="button" onClick={() => openHistory(p.id)} className={iconBtn} title="Histórico" aria-label={`Histórico de ${p.name}`}>
                            <History className="h-4 w-4" />
                          </button>
                          {canAdjust && (
                            <button type="button" onClick={() => setEditing(p)} className={iconBtn} title="Editar produto" aria-label={`Editar ${p.name}`}>
                              <Edit2 className="h-4 w-4" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      <MovementModal
        companyId={companyId}
        type={movement?.type ?? null}
        productId={movement?.productId}
        products={products}
        onClose={() => setMovement(null)}
      />
      <ImportModal companyId={companyId} open={importing} onClose={() => setImporting(false)} />
      <ProductModal companyId={companyId} product={editing} categories={categories} onClose={() => setEditing(undefined)} />
    </div>
  );
}
