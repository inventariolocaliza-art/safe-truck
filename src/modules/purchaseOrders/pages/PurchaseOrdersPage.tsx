import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, CheckCircle2, Loader2, Search, Trash2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { canHardDelete } from '@/lib/hardDelete';
import { useCompany } from '@/contexts/CompanyContext';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/feedback/EmptyState';
import { purchaseOrdersService } from '@/modules/purchaseOrders/services/purchaseOrdersService';
import { PO_STATUS_LABEL, type PurchaseOrderStatus } from '@/modules/purchaseOrders/types';
import { formatCurrencyBRL, formatDateBR } from '@/utils/formatters';

export function PurchaseOrderStatusBadge({ status }: { status: PurchaseOrderStatus }) {
  const Icon = status === 'cancelled' ? Ban : CheckCircle2;
  const variant = ({ open: 'info', in_progress: 'warning', finished: 'success', cancelled: 'neutral' } as const)[status];
  return (
    <Badge variant={variant}>
      <Icon className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
      {PO_STATUS_LABEL[status]}
    </Badge>
  );
}

export function PurchaseOrdersPage() {
  const { activeCompany } = useCompany();
  const companyId = activeCompany?.id ?? '';
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const qc = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  const canDelete = canHardDelete(user?.email);
  const remove = useMutation({
    mutationFn: (id: string) => purchaseOrdersService.deleteOrder(companyId, id),
    onSuccess: () => toast.success('Pedido apagado.'),
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao apagar pedido.'),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['purchase-orders', companyId] }),
  });

  const { data: orders = [], isLoading } = useQuery({
    queryKey: ['purchase-orders', companyId],
    queryFn: () => purchaseOrdersService.listOrders(companyId),
    enabled: Boolean(companyId),
  });

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return term ? orders.filter((o) => `${o.number} ${o.quoteNumber} ${o.customerName} ${o.quoteTitle}`.toLowerCase().includes(term)) : orders;
  }, [orders, search]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">Pedidos de compra</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Gerados a partir de orçamentos aprovados. Para criar um pedido, abra o orçamento aprovado.
          </p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Pedido, orçamento ou cliente…" className="erp-input pl-9" />
        </div>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          title={orders.length ? 'Nenhum pedido encontrado' : 'Nenhum pedido gerado ainda'}
          description="Abra um orçamento aprovado e use “Gerar pedido de compra”."
          action={
            <Link to="/orcamentos" className="erp-btn-primary">
              Ver orçamentos
            </Link>
          }
        />
      ) : (
        <div className="erp-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">Pedido</th>
                  <th className="px-4 py-3">Orçamento</th>
                  <th className="px-4 py-3">Cliente</th>
                  <th className="px-4 py-3">Gerado em</th>
                  <th className="px-4 py-3">Responsável</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3">Status</th>
                  {canDelete && <th className="px-4 py-3"><span className="sr-only">Apagar</span></th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
                {rows.map((o) => (
                  <tr key={o.id} onClick={() => navigate(`/pedidos-compra/${o.id}`)} className="cursor-pointer hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <Link
                        to={`/pedidos-compra/${o.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="font-mono text-xs font-semibold text-brand-700 hover:underline dark:text-cyan-300"
                      >
                        {o.number}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        to={`/orcamentos/${o.quoteId}`}
                        onClick={(e) => e.stopPropagation()}
                        className="font-mono text-xs text-slate-600 hover:underline dark:text-slate-300"
                      >
                        {o.quoteNumber}
                      </Link>
                    </td>
                    <td className="max-w-xs px-4 py-3">
                      <p className="truncate font-medium text-slate-900 dark:text-white">{o.customerName}</p>
                      <p className="truncate text-xs text-slate-500">{o.quoteTitle}</p>
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{formatDateBR(o.createdAt)}</td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{o.createdBy}</td>
                    <td className="px-4 py-3 text-right font-medium text-slate-900 dark:text-white">{formatCurrencyBRL(o.total)}</td>
                    <td className="px-4 py-3">
                      <PurchaseOrderStatusBadge status={o.status} />
                    </td>
                    {canDelete && (
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          aria-label={`Apagar ${o.number}`}
                          title="Apagar"
                          disabled={remove.isPending}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (window.confirm(`Apagar o pedido ${o.number} de vez? Não dá para desfazer.`)) remove.mutate(o.id);
                          }}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-50 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
