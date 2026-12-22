import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Ban, CheckCircle2, Copy, FileText, Loader2, Play, Plus, XCircle } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useCompany } from '@/contexts/CompanyContext';
import { useToast } from '@/contexts/ToastContext';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ActionModal } from '@/modules/quotes/components/QuoteModals';
import { QuoteHistory } from '@/modules/quotes/components/QuoteSidePanel';
import { KIND_LABEL } from '@/modules/quotes/types';
import { purchaseOrdersService } from '@/modules/purchaseOrders/services/purchaseOrdersService';
import { ticketsService } from '@/modules/tickets/services/ticketsService';
import { PurchaseOrderStatusBadge } from '@/modules/purchaseOrders/pages/PurchaseOrdersPage';
import { approvedAdditionals, canFinish, finalTotal, pendingAdditionals } from '@/modules/purchaseOrders/osMath';
import { parseDecimal } from '@/modules/quotes/components/NumInput';
import type { PurchaseOrder } from '@/modules/purchaseOrders/types';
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
  const [finishOpen, setFinishOpen] = useState(false);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [approving, setApproving] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [extra, setExtra] = useState({ description: '', justification: '', amount: '' });
  const userName = profile?.full_name || user?.email || 'Usuário';

  const { data: order, isLoading, isError } = useQuery({
    queryKey: ['purchase-order', companyId, id],
    queryFn: () => purchaseOrdersService.getOrder(companyId, id!),
    enabled: Boolean(companyId && id),
    retry: false,
  });
  // Link público de aprovação de cada adicional (só existe com o banco conectado).
  const { data: approvalLinks = {} } = useQuery({
    queryKey: ['additional-links', id, order?.additionals?.length ?? 0],
    queryFn: () => ticketsService.additionalLinks(id!),
    enabled: Boolean(id),
  });

  const cancel = useMutation({
    mutationFn: (reason: string) => purchaseOrdersService.cancelOrder(companyId, id!, reason, profile?.full_name || user?.email || 'Usuário'),
    onSuccess: (saved) => {
      qc.setQueryData(['purchase-order', companyId, id], saved);
      void qc.invalidateQueries({ queryKey: ['purchase-orders', companyId] });
      void qc.invalidateQueries({ queryKey: ['quote', companyId, saved.quoteId] });
      void qc.invalidateQueries({ queryKey: ['quote-order', companyId, saved.quoteId] });
      setCancelOpen(false);
      toast.success('OS cancelada.');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao cancelar.'),
  });

  // Todas as ações do ciclo da OS gravam e atualizam a tela do mesmo jeito.
  const act = useMutation({
    mutationFn: (run: () => Promise<PurchaseOrder>) => run(),
    onSuccess: (saved) => {
      qc.setQueryData(['purchase-order', companyId, id], saved);
      void qc.invalidateQueries({ queryKey: ['purchase-orders', companyId] });
      void qc.invalidateQueries({ queryKey: ['financial-entries', companyId] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao salvar.'),
  });
  const run = (fn: () => Promise<PurchaseOrder>, done?: () => void, msg?: string) =>
    act.mutate(fn, { onSuccess: () => { done?.(); if (msg) toast.success(msg); } });

  if (isError) {
    return (
      <EmptyState
        title="OS não encontrada"
        description="Ele pode pertencer a outra empresa."
        action={<Link to="/pedidos-compra" className="erp-btn-primary">Voltar para as OS</Link>}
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

  const canUpdate = hasPermission('purchase_orders', 'update');
  const canApprove = hasPermission('purchase_orders', 'approve');
  const pending = pendingAdditionals(order);
  const notes = order.notes ?? [];
  const additionals = order.additionals ?? [];
  const running = order.status === 'in_progress';
  const svc = purchaseOrdersService;

  const info: [string, string][] = [
    ['Empresa', order.companyName || activeCompany?.trade_name || '—'],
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
            Ordens de Serviço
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
          {order.status === 'open' && canUpdate && (
            <button type="button" disabled={act.isPending} onClick={() => run(() => svc.startExecution(companyId, order.id, userName), undefined, 'Serviço em execução.')} className="erp-btn-primary">
              <Play className="h-4 w-4" />
              Iniciar execução
            </button>
          )}
          {running && canUpdate && (
            <button
              type="button"
              disabled={act.isPending || !canFinish(order)}
              title={pending.length ? 'Há adicionais aguardando a 2ª aprovação' : undefined}
              onClick={() => setFinishOpen(true)}
              className="erp-btn-primary bg-emerald-600 hover:bg-emerald-700"
            >
              <CheckCircle2 className="h-4 w-4" />
              Finalizar serviço
            </button>
          )}
          {(order.status === 'open' || running) && hasPermission('purchase_orders', 'delete') && (
            <button type="button" onClick={() => setCancelOpen(true)} className="erp-btn-secondary text-red-700 dark:text-red-400">
              <Ban className="h-4 w-4" />
              Cancelar OS
            </button>
          )}
        </div>
      </div>

      {order.status === 'cancelled' && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
          OS cancelada. Motivo: “{order.cancelReason}” O orçamento {order.quoteNumber} pode gerar uma nova OS.
        </div>
      )}

      {pending.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
          {pending.length === 1 ? '1 adicional aguarda' : `${pending.length} adicionais aguardam`} a 2ª aprovação. O serviço só pode ser finalizado depois da decisão.
        </div>
      )}
      {order.status === 'finished' && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
          Concluído em {dateTime(order.finishedAt!)} por {order.finishedBy}. Total final {formatCurrencyBRL(finalTotal(order))}.
          {order.receivableId && <> Cobrança em <Link to="/financeiro" className="font-medium underline">Contas a receber</Link>.</>}
          <p className="mt-1 whitespace-pre-line">{order.finalNotes}</p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <section className="erp-card p-5 xl:col-span-2">
          <h2 className="mb-4 text-sm font-semibold text-slate-900 dark:text-white">Dados da OS</h2>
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
            <span>Total aprovado</span>
            <span>{formatCurrencyBRL(order.total)}</span>
          </div>
          {additionals.length > 0 && (
            <>
              <div className="flex justify-between text-slate-600 dark:text-slate-300">
                <span>Adicionais aprovados</span>
                <span>+ {formatCurrencyBRL(approvedAdditionals(order))}</span>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-semibold text-slate-900 dark:border-slate-800 dark:text-white">
                <span>Total final</span>
                <span>{formatCurrencyBRL(finalTotal(order))}</span>
              </div>
            </>
          )}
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

      {order.status !== 'open' && order.status !== 'cancelled' || notes.length > 0 || additionals.length > 0 ? (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <section className="erp-card p-5">
            <h2 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">Execução — apontamentos</h2>
            {notes.length === 0 && <p className="text-sm text-slate-500">Nenhum apontamento.</p>}
            <ul className="space-y-3">
              {notes.map((n) => (
                <li key={n.id} className="text-sm">
                  <p className="whitespace-pre-line text-slate-900 dark:text-white">{n.text}</p>
                  <p className="text-xs text-slate-500">{dateTime(n.at)} · {n.userName}</p>
                </li>
              ))}
            </ul>
            {running && canUpdate && (
              <form
                className="mt-4 space-y-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  run(() => svc.addNote(companyId, order.id, note, userName), () => setNote(''));
                }}
              >
                <label className="erp-label" htmlFor="os-note">Novo apontamento</label>
                <textarea id="os-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="Andamento, materiais utilizados, necessidades…" className="erp-input" />
                <button type="submit" disabled={act.isPending || !note.trim()} className="erp-btn-secondary">
                  <Plus className="h-4 w-4" />
                  Registrar
                </button>
              </form>
            )}
          </section>

          <section className="erp-card p-5">
            <h2 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">Adicionais — 2ª aprovação</h2>
            {additionals.length === 0 && <p className="text-sm text-slate-500">Nenhum adicional.</p>}
            <ul className="space-y-3">
              {additionals.map((a) => (
                <li key={a.id} className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-800">
                  <div className="flex items-start justify-between gap-3">
                    <p className="font-medium text-slate-900 dark:text-white">{a.description}</p>
                    <span className="tabular-nums font-medium">{formatCurrencyBRL(a.amount)}</span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">{a.justification}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Pedido por {a.requestedBy} em {dateTime(a.requestedAt)} ·{' '}
                    {a.status === 'pending' ? (
                      <span className="text-amber-600 dark:text-amber-400">Aguardando aprovação</span>
                    ) : (
                      <span className={a.status === 'approved' ? 'text-emerald-600' : 'text-red-600'}>
                        {a.status === 'approved' ? 'Aprovado' : 'Reprovado'} por {a.decidedBy}
                        {a.decisionNote ? ` — ${a.decisionNote}` : ''}
                      </span>
                    )}
                  </p>
                  {a.status === 'pending' && approvalLinks[a.id] && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md bg-slate-50 p-2 text-xs dark:bg-slate-800/60">
                      <span className="text-slate-500">Link para o cliente aprovar:</span>
                      <code className="max-w-full truncate">{approvalLinks[a.id]}</code>
                      <button
                        type="button"
                        onClick={() => void navigator.clipboard.writeText(approvalLinks[a.id]).then(() => toast.success('Link copiado.'))}
                        className="erp-btn-secondary px-2 py-1 text-xs"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        Copiar
                      </button>
                    </div>
                  )}
                  {a.status === 'pending' && canApprove && (
                    <div className="mt-2 flex gap-2">
                      <button type="button" disabled={act.isPending} onClick={() => setApproving(a.id)} className="erp-btn-primary">
                        <CheckCircle2 className="h-4 w-4" />
                        Aprovar
                      </button>
                      <button type="button" disabled={act.isPending} onClick={() => setRejecting(a.id)} className="erp-btn-secondary text-red-700 dark:text-red-400">
                        <XCircle className="h-4 w-4" />
                        Reprovar
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {running && canUpdate && (
              <form
                className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  run(
                    () => svc.requestAdditional(companyId, order.id, { ...extra, amount: parseDecimal(extra.amount) }, userName),
                    () => setExtra({ description: '', justification: '', amount: '' }),
                    'Adicional enviado para a 2ª aprovação.',
                  );
                }}
              >
                <div className="sm:col-span-2">
                  <label className="erp-label" htmlFor="os-add-desc">Adicional</label>
                  <input id="os-add-desc" value={extra.description} onChange={(e) => setExtra({ ...extra, description: e.target.value })} placeholder="Material ou serviço extra" className="erp-input" />
                </div>
                <div>
                  <label className="erp-label" htmlFor="os-add-amount">Valor (R$)</label>
                  <input id="os-add-amount" inputMode="decimal" value={extra.amount} onChange={(e) => setExtra({ ...extra, amount: e.target.value })} placeholder="0,00" className="erp-input" />
                </div>
                <div className="sm:col-span-3">
                  <label className="erp-label" htmlFor="os-add-just">Justificativa</label>
                  <input id="os-add-just" value={extra.justification} onChange={(e) => setExtra({ ...extra, justification: e.target.value })} className="erp-input" />
                </div>
                <div>
                  <button type="submit" disabled={act.isPending} className="erp-btn-secondary">
                    <Plus className="h-4 w-4" />
                    Enviar para aprovação
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      ) : null}

      <div className="max-w-3xl">
        <QuoteHistory history={order.history} />
      </div>

      <ActionModal
        open={cancelOpen}
        title={`Cancelar ${order.number}`}
        description="A OS fica registrada como cancelada e o orçamento volta a poder gerar uma nova OS."
        confirmLabel="Cancelar OS"
        noteLabel="Motivo do cancelamento"
        requireNote
        danger
        pending={cancel.isPending}
        onClose={() => setCancelOpen(false)}
        onConfirm={(reason) => cancel.mutate(reason)}
      />
      <ActionModal
        open={finishOpen}
        title={`Finalizar ${order.number}`}
        description={`Confira os serviços realizados e os valores. Total final: ${formatCurrencyBRL(finalTotal(order))}. A OS será encerrada e o valor vai para Contas a receber, com vencimento em 30 dias (ajustável no Financeiro).`}
        confirmLabel="Finalizar serviço"
        noteLabel="Nota fiscal e conferência final"
        requireNote
        pending={act.isPending}
        onClose={() => setFinishOpen(false)}
        onConfirm={(text) => run(() => svc.finish(companyId, order.id, text, userName), () => setFinishOpen(false), 'Serviço concluído.')}
      />
      <ActionModal
        open={approving !== null}
        title="Aprovar adicional pela equipe"
        description="Use quando o cliente autorizou fora do link (telefone, WhatsApp, presencial). Fica registrado no histórico."
        confirmLabel="Aprovar"
        noteLabel="Como o cliente autorizou (quem, meio, quando)"
        requireNote
        pending={act.isPending}
        onClose={() => setApproving(null)}
        onConfirm={(note) => run(() => svc.decideAdditional(companyId, order.id, approving!, true, note, userName), () => setApproving(null), 'Adicional aprovado.')}
      />
      <ActionModal
        open={rejecting !== null}
        title="Reprovar adicional"
        description="O adicional não entra no total da OS."
        confirmLabel="Reprovar"
        noteLabel="Motivo da reprovação"
        requireNote
        danger
        pending={act.isPending}
        onClose={() => setRejecting(null)}
        onConfirm={(reason) => run(() => svc.decideAdditional(companyId, order.id, rejecting!, false, reason, userName), () => setRejecting(null), 'Adicional reprovado.')}
      />
    </div>
  );
}
