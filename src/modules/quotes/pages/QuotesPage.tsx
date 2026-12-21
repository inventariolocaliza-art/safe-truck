import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CloudUpload, Loader2, Plus, Search } from 'lucide-react';
import { useCompany } from '@/contexts/CompanyContext';
import { DEMO_ENABLED } from '@/lib/demoAuth';
import { EmptyState } from '@/components/feedback/EmptyState';
import { CatalogTab, MarginText } from '@/modules/quotes/components/CatalogTab';
import { QuoteStatusBadge, isExpired } from '@/modules/quotes/components/QuoteStatusBadge';
import { QUOTE_SETTINGS, quotesService } from '@/modules/quotes/services/quotesService';
import { quoteTotals } from '@/modules/quotes/quoteMath';
import { STATUS_LABEL, type Quote, type QuoteStatus } from '@/modules/quotes/types';
import { formatCurrencyBRL, formatDateBR } from '@/utils/formatters';
import { formatPlate, normalizePlate } from '@/modules/fleet/services/fleetService';

type Filter = 'all' | QuoteStatus | 'expired';
const FILTERS: Filter[] = ['all', 'draft', 'sent', 'expired', 'approved', 'rejected', 'cancelled'];
const FILTER_LABEL: Record<Filter, string> = { all: 'Todos', expired: 'Vencidos', ...STATUS_LABEL };

const matches = (q: Quote, f: Filter) =>
  f === 'all' ? true : f === 'expired' ? isExpired(q) : q.status === f && !(f === 'sent' && isExpired(q));

export function QuotesPage() {
  const { activeCompany, hasPermission } = useCompany();
  const companyId = activeCompany?.id ?? '';
  const navigate = useNavigate();
  const [tab, setTab] = useState<'quotes' | 'catalog'>('quotes');
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');

  const { data: quotes = [], isLoading } = useQuery({
    queryKey: ['quotes', companyId],
    queryFn: () => quotesService.listQuotes(companyId),
    enabled: Boolean(companyId),
  });

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return quotes
      .filter((q) => matches(q, filter))
      .filter((q) => !term || `${q.number} ${q.customerName} ${q.title} ${q.plate ?? ''}`.toLowerCase().includes(term) || (!!q.plate && !!normalizePlate(term) && q.plate.includes(normalizePlate(term))))
      .map((q) => ({ quote: q, totals: quoteTotals(q.items, q.globalDiscountPct) }));
  }, [quotes, filter, search]);

  const count = (f: Filter) => quotes.filter((q) => matches(q, f)).length;

  // Orçamentos feitos antes de o app gravar no banco ficaram só neste aparelho.
  const qc = useQueryClient();
  const upload = useMutation({
    mutationFn: () => quotesService.importLocal(companyId),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['quotes', companyId] }),
  });
  // Lido a cada render: a empresa ativa carrega depois da primeira renderização.
  const localCount = companyId && !DEMO_ENABLED ? quotesService.localCount(companyId) : 0;

  return (
    <div className="space-y-5">
      {localCount > 0 && hasPermission('quotes', 'create') && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p>
            {localCount === 1 ? 'Há 1 orçamento salvo só neste aparelho.' : `Há ${localCount} orçamentos salvos só neste aparelho.`} Envie ao sistema para aparecer
            na web e no app.
            {upload.error && <span className="mt-1 block text-red-700">{upload.error.message}</span>}
          </p>
          <button type="button" onClick={() => upload.mutate()} disabled={upload.isPending} className="erp-btn-primary">
            {upload.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudUpload className="h-4 w-4" />}
            Enviar orçamentos deste aparelho
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">Orçamentos</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Propostas comerciais, margem e aprovação do cliente.
          </p>
        </div>
        {tab === 'quotes' && hasPermission('quotes', 'create') && (
          <Link to="/orcamentos/novo" className="erp-btn-primary">
            <Plus className="h-4 w-4" />
            Novo orçamento
          </Link>
        )}
      </div>

      <div className="flex gap-1 border-b border-slate-200 dark:border-slate-800" role="tablist">
        {(
          [
            ['quotes', 'Orçamentos'],
            ['catalog', 'Produtos e serviços'],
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

      {tab === 'catalog' ? (
        <CatalogTab />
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
                  {FILTER_LABEL[f]} <span className="opacity-70">({count(f)})</span>
                </button>
              ))}
            </div>
            <div className="relative w-full lg:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar número, cliente ou título..."
                className="erp-input pl-9"
              />
            </div>
          </div>

          {isLoading ? (
            <div className="flex justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
            </div>
          ) : rows.length === 0 ? (
            <EmptyState
              title="Nenhum orçamento encontrado"
              description="Ajuste os filtros ou crie um novo orçamento."
            />
          ) : (
            <div className="erp-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-3">Número</th>
                      <th className="px-4 py-3">Cliente / título</th>
                      <th className="px-4 py-3">Emissão</th>
                      <th className="px-4 py-3">Validade</th>
                      <th className="px-4 py-3 text-right">Total</th>
                      <th className="px-4 py-3 text-right">Margem</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
                    {rows.map(({ quote, totals }) => (
                      <tr
                        key={quote.id}
                        onClick={() => navigate(`/orcamentos/${quote.id}`)}
                        className="cursor-pointer hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                      >
                        <td className="px-4 py-3">
                          <Link
                            to={`/orcamentos/${quote.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="font-mono text-xs font-semibold text-brand-700 hover:underline dark:text-cyan-300"
                          >
                            {quote.number}
                          </Link>
                        </td>
                        <td className="max-w-xs px-4 py-3">
                          <p className="truncate font-medium text-slate-900 dark:text-white">{quote.customerName}</p>
                          <p className="truncate text-xs text-slate-500">
                            {quote.title}
                            {quote.plate && <span className="ml-1 font-mono">· {formatPlate(quote.plate)}</span>}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{formatDateBR(quote.createdAt)}</td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                          {formatDateBR(`${quote.validUntil}T12:00:00`)}
                        </td>
                        <td className="px-4 py-3 text-right font-medium text-slate-900 dark:text-white">
                          {formatCurrencyBRL(totals.total)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <span className="inline-flex items-center gap-1">
                            {totals.marginPct < QUOTE_SETTINGS.minMarginPct && (
                              <AlertTriangle className="h-3.5 w-3.5 text-red-600 dark:text-red-400" aria-label="Abaixo da margem mínima" />
                            )}
                            <MarginText pct={totals.marginPct} />
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <QuoteStatusBadge quote={quote} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
