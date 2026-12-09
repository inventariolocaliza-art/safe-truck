import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Ban, FileText, Loader2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useCompany } from '@/contexts/CompanyContext';
import { useToast } from '@/contexts/ToastContext';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ActionModal } from '@/modules/quotes/components/QuoteModals';
import { QuoteHistory } from '@/modules/quotes/components/QuoteSidePanel';
import { KIND_LABEL } from '@/modules/quotes/types';
import { purchaseOrdersService } from '@/modules/purchaseOrders/services/purchaseOrdersService';
import { PurchaseOrderStatusBadge } from '@/modules/purchaseOrders/pages/PurchaseOrdersPage';
import { formatCurrencyBRL } from '@/utils/formatters';

const qty = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const dateTime = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export function PurchaseOrderPage() {
  const { id } = useParams();
  const { activeCompany, hasPermission } = useCompany();
  const companyId = activeCompany?.id ?? '';
  const { profile, user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [cancelOpen, setCancelOpen] = useState(false);

  const { data: order, isLoading, isError } = useQuery({
    queryKey: ['purchase-order', companyId, id],
    queryFn: () => purchaseOrdersService.getOrder(companyId, id!),
    enabled: Boolean(companyId && id),
    retry: false,
  });

  const cancel = useMutation({
    mutationFn: (reason: string) => purchaseOrdersService.cancelOrder(companyId, id!, reason, profile?.full_name || user?.email || 'Usuário'),
    onSuccess: (saved) => {
      qc.setQueryData(['purchase-order', companyId, id], saved);
      void qc.invalidateQueries({ queryKey: ['purchase-orders', companyId] });
      void qc.invalidateQueries({ queryKey: ['quote', companyId, saved.quoteId] });
      void qc.invalidateQueries({ queryKey: ['quote-order', companyId, saved.quoteId] });
      setCancelOpen(false);
      toast.success('Pedido cancelado.');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao cancelar.'),
  });

  if (isError) {
    return (
      <EmptyState
        title="Pedido não encontrado"
        description="Ele pode pertencer a outra empresa."
        action={<Link to="/pedidos-compra" className="erp-btn-primary">Voltar para pedidos</Link>}
      />
    );
  }
  if (isLoading || !order) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
      </div>
    );
  }

  const info: [string, string][] = [
    ['Empresa', order.companyName],
    ['Cliente', order.customerName],
    ['E-mail do cliente', order.customerEmail || '—'],
    ['Gerado em', dateTime(order.createdAt)],
    ['Responsável pela geração', order.createdBy],
    ['Condições de pagamento', order.paymentTerms || '—'],
    ['Prazo de entrega / execução', order.deliveryTerms || '—'],
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link to="/pedidos-compra" className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200">
            <ArrowLeft className="h-3.5 w-3.5" />
            Pedidos de compra
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">{order.number}</h1>
            <PurchaseOrderStatusBadge status={order.status} />
          </div>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{order.quoteTitle}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to={`/orcamentos/${order.quoteId}`} className="erp-btn-secondary">
            <FileText className="h-4 w-4" />
            Orçamento {order.quoteNumber}
          </Link>
          {order.status === 'open' && hasPermission('purchase_orders', 'delete') && (
            <button type="button" onClick={() => setCancelOpen(true)} className="erp-btn-secondary text-red-700 dark:text-red-400">
              <Ban className="h-4 w-4" />
              Cancelar pedido
            </button>
          )}
        </div>
      </div>

      {order.status === 'cancelled' && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
          Pedido cancelado. Motivo: “{order.cancelReason}” O orçamento {order.quoteNumber} pode gerar um novo pedido.
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <section className="erp-card p-5 xl:col-span-2">
          <h2 className="mb-4 text-sm font-semibold text-slate-900 dark:text-white">Dados do pedido</h2>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
            {info.map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt>
                <dd className="text-sm text-slate-900 dark:text-white">{value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="erp-card space-y-2 p-5 text-sm tabular-nums">
          <h2 className="mb-2 text-sm font-semibold text-slate-900 dark:text-white">Valores</h2>
          <div className="flex justify-between text-slate-600 dark:text-slate-300">
            <span>Valor bruto</span>
            <span>{formatCurrencyBRL(order.gross)}</span>
          </div>
          <div className="flex justify-between text-slate-600 dark:text-slate-300">
            <span>Descontos</span>
            <span>− {formatCurrencyBRL(order.discounts)}</span>
          </div>
          <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-semibold text-slate-900 dark:border-slate-800 dark:text-white">
            <span>Total do pedido</span>
            <span>{formatCurrencyBRL(order.total)}</span>
          </div>
        </section>
      </div>

      <section className="erp-card overflow-hidden">
        <h2 className="px-5 pt-5 text-sm font-semibold text-slate-900 dark:text-white">Itens</h2>
        <div className="overflow-x-auto p-5 pt-3">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <tr>
                <th className="py-2 pr-4">Descrição</th>
                <th className="py-2 pr-4 text-right">Qtd</th>
                <th className="py-2 pr-4">Unid.</th>
                <th className="py-2 pr-4 text-right">Preço unit.</th>
                <th className="py-2 pr-4 text-right">Desc.</th>
                <th className="py-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
              {order.items.map((i) => (
                <tr key={i.id}>
                  <td className="py-2.5 pr-4">
                    <p className="text-slate-900 dark:text-white">{i.description}</p>
                    <p className="text-xs text-slate-500">{KIND_LABEL[i.kind]}</p>
                  </td>
                  <td className="py-2.5 pr-4 text-right">{qty(i.quantity)}</td>
                  <td className="py-2.5 pr-4 text-slate-600 dark:text-slate-300">{i.unit}</td>
                  <td className="py-2.5 pr-4 text-right">{formatCurrencyBRL(i.unitPrice)}</td>
                  <td className="py-2.5 pr-4 text-right text-slate-600 dark:text-slate-300">{i.discountPct ? `${qty(i.discountPct)}%` : '—'}</td>
                  <td className="py-2.5 text-right font-medium text-slate-900 dark:text-white">{formatCurrencyBRL(i.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="max-w-3xl">
        <QuoteHistory history={order.history} />
      </div>

      <ActionModal
        open={cancelOpen}
        title={`Cancelar ${order.number}`}
        description="O pedido fica registrado como cancelado e o orçamento volta a poder gerar um novo pedido."
        confirmLabel="Cancelar pedido"
        noteLabel="Motivo do cancelamento"
        requireNote
        danger
        pending={cancel.isPending}
        onClose={() => setCancelOpen(false)}
        onConfirm={(reason) => cancel.mutate(reason)}
      />
    </div>
  );
}
