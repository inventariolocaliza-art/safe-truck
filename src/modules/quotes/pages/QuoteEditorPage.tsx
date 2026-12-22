import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Ban, CheckCircle2, ClipboardList, Info, Link2, Loader2, Pencil, Printer, Save, Send, Trash2, XCircle } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { canHardDelete } from '@/lib/hardDelete';
import { ticketsService } from '@/modules/tickets/services/ticketsService';
import { useCompany } from '@/contexts/CompanyContext';
import { useToast } from '@/contexts/ToastContext';
import { EmptyState } from '@/components/feedback/EmptyState';
import { QuoteStatusBadge } from '@/modules/quotes/components/QuoteStatusBadge';
import { QuoteItemsTable } from '@/modules/quotes/components/QuoteItemsTable';
import { QuoteHistory, QuoteSummary } from '@/modules/quotes/components/QuoteSidePanel';
import { ActionModal, ApprovalLinkModal, SendModal, type SendChannel, type SendValues } from '@/modules/quotes/components/QuoteModals';
import { ClientResponseCard } from '@/modules/quotes/components/ClientResponseCard';
import { whatsappUrl } from '@/modules/quotes/approval';
import { QuotePrint } from '@/modules/quotes/components/QuotePrint';
import { QuotePhotos } from '@/modules/quotes/components/QuotePhotos';
import { QUOTE_SETTINGS, addDays, quotesService } from '@/modules/quotes/services/quotesService';
import { quoteTotals } from '@/modules/quotes/quoteMath';
import { STATUS_TRANSITIONS, type Quote, type QuoteCustomer, type QuoteDraft, type QuoteStatus } from '@/modules/quotes/types';
import { formatCpfCnpj, formatCurrencyBRL, formatDateBR } from '@/utils/formatters';
import { purchaseOrdersService } from '@/modules/purchaseOrders/services/purchaseOrdersService';
import { formatPlate, isValidChassis, isValidPlate, normalizeChassis } from '@/modules/fleet/services/fleetService';

const toDraft = (q: Quote): QuoteDraft => ({
  customerId: q.customerId,
  customerName: q.customerName,
  customerEmail: q.customerEmail,
  title: q.title,
  plate: q.plate ?? '',
  chassis: q.chassis ?? '',
  clientOrder: q.clientOrder ?? '',
  validUntil: q.validUntil,
  paymentTerms: q.paymentTerms,
  deliveryTerms: q.deliveryTerms,
  notes: q.notes,
  globalDiscountPct: q.globalDiscountPct,
  items: q.items,
  photos: q.photos ?? [],
});

const emptyDraft = (): QuoteDraft => ({
  customerId: null,
  customerName: '',
  customerEmail: '',
  title: '',
  plate: '',
  chassis: '',
  clientOrder: '',
  validUntil: addDays(QUOTE_SETTINGS.validityDays),
  paymentTerms: '28 dias após emissão da nota',
  deliveryTerms: '',
  notes: '',
  globalDiscountPct: 0,
  items: [],
  photos: [],
});

// Nome + CPF/CNPJ: distingue clientes homônimos na lista (o datalist só mostra o value).
const customerLabel = (c: QuoteCustomer) => (c.document ? `${c.name} — ${formatCpfCnpj(c.document)}` : c.name);

type Dialog = null | 'send' | 'approve' | 'reject' | 'reopen' | 'cancel' | 'order' | 'link';

const approvalUrl = (token: string) =>
  import.meta.env.MODE === 'singlefile'
    ? `${window.location.href.split('#')[0]}#/aprovar/${token}`
    : `${window.location.origin}/aprovar/${token}`;

export function QuoteEditorPage() {
  const { id } = useParams();
  const isNew = !id;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { profile, user } = useAuth();
  const { activeCompany, hasPermission } = useCompany();
  const companyId = activeCompany?.id ?? '';
  const userName = profile?.full_name || user?.email || 'Usuário';

  const quoteQuery = useQuery({
    queryKey: ['quote', companyId, id],
    queryFn: () => quotesService.getQuote(companyId, id!),
    enabled: Boolean(companyId && id),
    retry: false,
  });
  const { data: catalog = [] } = useQuery({
    queryKey: ['quote-catalog', companyId],
    queryFn: () => quotesService.listCatalog(companyId),
    enabled: Boolean(companyId),
  });
  const { data: customers = [] } = useQuery({
    queryKey: ['quote-customers', companyId],
    queryFn: () => quotesService.listCustomers(companyId),
    enabled: Boolean(companyId),
  });

  const quote = quoteQuery.data;
  const { data: order, isLoading: orderLoading } = useQuery({
    queryKey: ['quote-order', companyId, id],
    queryFn: () => purchaseOrdersService.getActiveByQuote(companyId, id!),
    enabled: Boolean(companyId && id) && quote?.status === 'approved',
  });
  // Orçamento novo vindo da importação de pedido (QuotesPage) já chega preenchido.
  const navState = useLocation().state as { draft?: QuoteDraft; ticketId?: string } | null;
  const imported = navState?.draft;
  // Orçamento aberto a partir de um atendimento: ao criar, fica vinculado a ele.
  const ticketId = navState?.ticketId;
  const [draft, setDraft] = useState<QuoteDraft | null>(isNew ? (imported ?? emptyDraft()) : null);
  const selectedCustomer = customers.find((c) => c.id === draft?.customerId);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [linkSend, setLinkSend] = useState<{ href: string; channel: SendChannel } | null>(null);

  useEffect(() => {
    if (isNew) setDraft(imported ?? emptyDraft());
    else if (quote) setDraft(toDraft(quote));
  }, [isNew, quote]);

  const totals = useMemo(() => quoteTotals(draft?.items ?? [], draft?.globalDiscountPct ?? 0), [draft]);
  const status: QuoteStatus = quote?.status ?? 'draft';
  const editable = status === 'draft' && hasPermission('quotes', isNew ? 'create' : 'update');
  const dirty = Boolean(draft) && (isNew ? true : quote ? JSON.stringify(toDraft(quote)) !== JSON.stringify(draft) : false);
  const can = (to: QuoteStatus) => !isNew && STATUS_TRANSITIONS[status].includes(to);

  // Aviso ao fechar a aba com alterações não salvas.
  useEffect(() => {
    if (!dirty || !editable) return;
    const handler = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty, editable]);

  const afterChange = (saved: Quote) => {
    qc.setQueryData(['quote', companyId, saved.id], saved);
    void qc.invalidateQueries({ queryKey: ['quotes', companyId] });
  };

  const save = useMutation({
    mutationFn: async () => {
      const saved = await quotesService.saveQuote(companyId, draft!, userName, id);
      if (isNew && ticketId) await ticketsService.linkQuote(ticketId, saved.id);
      return saved;
    },
    onSuccess: (saved) => {
      afterChange(saved);
      toast.success(isNew ? `Orçamento ${saved.number} criado.` : 'Orçamento salvo.');
      if (isNew) navigate(`/orcamentos/${saved.id}`, { replace: true });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao salvar.'),
  });

  const transition = useMutation({
    mutationFn: ({ to, note }: { to: QuoteStatus; note?: string }) => quotesService.changeStatus(companyId, id!, to, userName, note),
    onSuccess: (saved) => {
      afterChange(saved);
      setDialog(null);
      toast.success('Status atualizado.');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao atualizar status.'),
  });

  const canDelete = canHardDelete(user?.email);
  const remove = useMutation({
    mutationFn: async () => { const po = await purchaseOrdersService.getActiveByQuote(companyId, id!); if (po) throw new Error(`Este orçamento gerou a ${po.number}. Apague a OS antes.`); return quotesService.deleteQuote(companyId, id!); },
    onSuccess: () => {
      qc.removeQueries({ queryKey: ['quote', companyId, id] });
      void qc.invalidateQueries({ queryKey: ['quotes', companyId] });
      toast.success('Orçamento apagado.');
      navigate('/orcamentos', { replace: true });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao apagar orçamento.'),
  });

  const showLink = useMutation({
    mutationFn: () => quotesService.createApprovalLink(companyId, id!, userName),
    onSuccess: (saved) => {
      afterChange(saved);
      setLinkSend(null);
      setDialog('link');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao gerar link.'),
  });

  const generateOrder = useMutation({
    mutationFn: () => purchaseOrdersService.generateFromQuote(companyId, activeCompany?.trade_name ?? '', id!, userName),
    onSuccess: (created) => {
      setDialog(null);
      qc.setQueryData(['quote-order', companyId, id], created);
      void qc.invalidateQueries({ queryKey: ['quote', companyId, id] });
      void qc.invalidateQueries({ queryKey: ['purchase-orders', companyId] });
      toast.success(`${created.number} gerada.`);
      navigate(`/pedidos-compra/${created.id}`);
    },
    onError: (err) => {
      setDialog(null);
      void qc.invalidateQueries({ queryKey: ['quote-order', companyId, id] });
      toast.error(err instanceof Error ? err.message : 'Erro ao gerar OS.');
    },
  });

  const send = useMutation({
    mutationFn: async (v: SendValues) => {
      // Salva alterações pendentes antes de bloquear para edição.
      const email = v.channel === 'email' ? v.email.trim() : draft!.customerEmail;
      const base = dirty ? await quotesService.saveQuote(companyId, { ...draft!, customerEmail: email }, userName, id) : quote!;
      const to = v.channel === 'email' ? email : 'WhatsApp';
      const note = [`Enviado para ${to}`, v.justification.trim() && `Justificativa de margem: ${v.justification.trim()}`]
        .filter(Boolean)
        .join(' · ');
      await quotesService.changeStatus(companyId, base.id, 'sent', userName, note);
      return quotesService.createApprovalLink(companyId, base.id, userName);
    },
    onSuccess: (saved, v) => {
      afterChange(saved);
      const t = quoteTotals(saved.items, saved.globalDiscountPct);
      const link = approvalUrl(saved.approvalLink!.token);
      const body = [
        `Olá, ${saved.customerName}.`,
        '',
        `Segue a proposta ${saved.number} — ${saved.title}.`,
        `Total: ${formatCurrencyBRL(t.total)}`,
        `Validade: ${formatDateBR(`${saved.validUntil}T12:00:00`)}`,
        '',
        `Para ver os detalhes e aprovar, acesse: ${link}`,
        '',
        v.message,
        '',
        'Atenciosamente,',
        userName,
        activeCompany?.trade_name ?? '',
      ].join('\n');
      const subject = `Proposta ${saved.number} — ${activeCompany?.trade_name ?? ''}`;
      setLinkSend({
        channel: v.channel,
        href:
          v.channel === 'email'
            ? `mailto:${encodeURIComponent(v.email.trim())}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
            : whatsappUrl(body),
      });
      setDialog('link');
      toast.success('Orçamento enviado. Agora mande o link ao cliente.');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao enviar.'),
  });

  if (!isNew && quoteQuery.isError) {
    return (
      <EmptyState
        title="Orçamento não encontrado"
        description="Ele pode pertencer a outra empresa ou ter sido removido."
        action={
          <Link to="/orcamentos" className="erp-btn-primary">
            Voltar para orçamentos
          </Link>
        }
      />
    );
  }

  if (!draft || (!isNew && !quote)) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
      </div>
    );
  }

  const set = (patch: Partial<QuoteDraft>) => setDraft({ ...draft, ...patch });
  const lowMargin = totals.total > 0 && totals.marginPct < QUOTE_SETTINGS.minMarginPct;
  const busy = save.isPending || transition.isPending || send.isPending || showLink.isPending;

  return (
    <div className="space-y-5">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link to="/orcamentos" className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200">
            <ArrowLeft className="h-3.5 w-3.5" />
            Orçamentos
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
              {isNew ? 'Novo orçamento' : quote!.number}
            </h1>
            {!isNew && <QuoteStatusBadge quote={quote!} />}
            {editable && dirty && !isNew && <span className="text-xs text-amber-600 dark:text-amber-400">Alterações não salvas</span>}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => window.print()} className="erp-btn-secondary">
            <Printer className="h-4 w-4" />
            Imprimir / PDF
          </button>
          {canDelete && !isNew && (
            <button
              type="button"
              disabled={remove.isPending}
              onClick={() => window.confirm(`Apagar o orçamento ${quote?.number ?? ''} de vez? Não dá para desfazer.`) && remove.mutate()}
              className="erp-btn-secondary text-red-600 dark:text-red-400"
            >
              {remove.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              Apagar
            </button>
          )}
          {can('cancelled') && hasPermission('quotes', 'delete') && (
            <button type="button" onClick={() => setDialog('cancel')} className="erp-btn-secondary">
              <Ban className="h-4 w-4" />
              Cancelar
            </button>
          )}
          {can('draft') && hasPermission('quotes', 'update') && (
            <button type="button" onClick={() => setDialog('reopen')} className="erp-btn-secondary">
              <Pencil className="h-4 w-4" />
              Editar orçamento
            </button>
          )}
          {editable && (
            <button type="button" onClick={() => save.mutate()} disabled={busy || (!dirty && !isNew)} className="erp-btn-secondary">
              {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Salvar
            </button>
          )}
          {status === 'draft' && can('approved') && hasPermission('quotes', 'approve') && (
            <button type="button" onClick={() => setDialog('approve')} disabled={busy || dirty} title={dirty ? 'Salve as alterações antes de aprovar.' : undefined} className="erp-btn-primary bg-emerald-600 hover:bg-emerald-700">
              <CheckCircle2 className="h-4 w-4" />
              Já aprovado
            </button>
          )}
          {editable && !isNew && (
            <button type="button" onClick={() => setDialog('send')} disabled={busy || draft.items.length === 0} className="erp-btn-primary">
              <Send className="h-4 w-4" />
              {quote?.sentAt ? 'Reenviar ao cliente' : 'Enviar ao cliente'}
            </button>
          )}
          {status === 'approved' && order && (
            <Link to={`/pedidos-compra/${order.id}`} className="erp-btn-secondary">
              <ClipboardList className="h-4 w-4" />
              {order.number}
            </Link>
          )}
          {status === 'approved' && !order && !orderLoading && hasPermission('purchase_orders', 'create') && (
            <button type="button" onClick={() => setDialog('order')} className="erp-btn-primary">
              <ClipboardList className="h-4 w-4" />
              Gerar OS
            </button>
          )}
          {status === 'sent' && hasPermission('quotes', 'update') && (
            <button type="button" onClick={() => showLink.mutate()} disabled={showLink.isPending} className="erp-btn-secondary">
              <Link2 className="h-4 w-4" />
              Link de aprovação
            </button>
          )}
          {status === 'sent' && hasPermission('quotes', 'approve') && (
            <>
              <button type="button" onClick={() => setDialog('reject')} className="erp-btn-secondary text-red-700 dark:text-red-400">
                <XCircle className="h-4 w-4" />
                Reprovado
              </button>
              <button type="button" onClick={() => setDialog('approve')} className="erp-btn-primary bg-emerald-600 hover:bg-emerald-700">
                <CheckCircle2 className="h-4 w-4" />
                Aprovado
              </button>
            </>
          )}
        </div>
      </div>

      {/* Aviso de estado quando não editável */}
      {!isNew && status !== 'draft' && (
        <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand-600 dark:text-cyan-400" />
          <p>
            {status === 'sent' &&
              `Enviado em ${formatDateBR(quote!.sentAt!)}. Aguardando a resposta do cliente — registre como aprovado ou reprovado. Para alterar, reabra para revisão.`}
            {status === 'approved' && `Aprovado pelo cliente em ${formatDateBR(quote!.decidedAt!)}. O orçamento está fechado para edição.`}
            {status === 'rejected' &&
              `Reprovado em ${formatDateBR(quote!.decidedAt!)}. Motivo: “${quote!.rejectionReason}” Reabra para criar uma nova revisão.`}
            {status === 'cancelled' && 'Orçamento cancelado.'}
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <div className="space-y-5 xl:col-span-2">
          {/* Dados */}
          <section className="erp-card p-5">
            <h2 className="mb-4 text-sm font-semibold text-slate-900 dark:text-white">Dados do orçamento</h2>
            <fieldset disabled={!editable} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="erp-label" htmlFor="q-customer">Cliente *</label>
                <input
                  id="q-customer"
                  list="q-customers"
                  value={draft.customerName}
                  onChange={(e) => {
                    const c = customers.find((x) => customerLabel(x) === e.target.value);
                    set(
                      c
                        ? { customerId: c.id, customerName: c.name, customerEmail: c.email }
                        : { customerId: null, customerName: e.target.value },
                    );
                  }}
                  placeholder="Selecione ou digite o nome"
                  className="erp-input"
                />
                <datalist id="q-customers">
                  {customers.map((c) => (
                    <option key={c.id} value={customerLabel(c)} />
                  ))}
                </datalist>
                {selectedCustomer?.document && (
                  <p className="mt-1 text-xs text-slate-500">CPF/CNPJ: {formatCpfCnpj(selectedCustomer.document)}</p>
                )}
              </div>
              <div>
                <label className="erp-label" htmlFor="q-email">E-mail do cliente</label>
                <input id="q-email" type="email" value={draft.customerEmail} onChange={(e) => set({ customerEmail: e.target.value })} className="erp-input" />
              </div>
              <div>
                <label className="erp-label" htmlFor="q-title">Título *</label>
                <input
                  id="q-title"
                  value={draft.title}
                  onChange={(e) => set({ title: e.target.value })}
                  placeholder="Ex.: Içamento de estrutura metálica — obra centro"
                  className="erp-input"
                />
              </div>
              <div>
                <label className="erp-label" htmlFor="q-plate">Placa</label>
                <input
                  id="q-plate"
                  value={draft.plate ?? ''}
                  onChange={(e) => set({ plate: e.target.value.toUpperCase() })}
                  onBlur={() => draft.plate && set({ plate: formatPlate(draft.plate) })}
                  placeholder="ABC-1234 ou ABC1D23"
                  maxLength={8}
                  className="erp-input font-mono uppercase"
                />
                {draft.plate && !isValidPlate(draft.plate) && (
                  <p className="mt-1 text-xs text-red-600">Placa inválida. Use ABC-1234 ou ABC1D23.</p>
                )}
              </div>
              <div>
                <label className="erp-label" htmlFor="q-chassis">Chassi</label>
                <input
                  id="q-chassis"
                  value={draft.chassis ?? ''}
                  onChange={(e) => set({ chassis: normalizeChassis(e.target.value).slice(0, 17) })}
                  placeholder="17 caracteres"
                  className="erp-input font-mono uppercase"
                />
                {draft.chassis && !isValidChassis(draft.chassis) && (
                  <p className="mt-1 text-xs text-red-600">O chassi tem 17 caracteres ({draft.chassis.length}/17).</p>
                )}
              </div>
              <div>
                <label className="erp-label" htmlFor="q-order">Pedido do cliente</label>
                <input
                  id="q-order"
                  value={draft.clientOrder ?? ''}
                  onChange={(e) => set({ clientOrder: e.target.value })}
                  placeholder="Nº do pedido de compra"
                  className="erp-input font-mono"
                />
              </div>
              <div>
                <label className="erp-label" htmlFor="q-valid">Validade *</label>
                <input id="q-valid" type="date" value={draft.validUntil} onChange={(e) => set({ validUntil: e.target.value })} className="erp-input" />
              </div>
              <div>
                <label className="erp-label" htmlFor="q-payment">Condições de pagamento</label>
                <input id="q-payment" value={draft.paymentTerms} onChange={(e) => set({ paymentTerms: e.target.value })} className="erp-input" />
              </div>
              <div className="sm:col-span-2">
                <label className="erp-label" htmlFor="q-delivery">Prazo de entrega / execução</label>
                <input id="q-delivery" value={draft.deliveryTerms} onChange={(e) => set({ deliveryTerms: e.target.value })} className="erp-input" />
              </div>
              <div className="sm:col-span-2">
                <label className="erp-label" htmlFor="q-notes">Observações (aparecem na proposta)</label>
                <textarea id="q-notes" rows={3} value={draft.notes} onChange={(e) => set({ notes: e.target.value })} className="erp-input" />
              </div>
            </fieldset>
          </section>

          <section className="erp-card p-5">
            <h2 className="mb-4 text-sm font-semibold text-slate-900 dark:text-white">Fotos</h2>
            <QuotePhotos photos={draft.photos ?? []} editable={editable} onChange={(photos) => set({ photos })} />
          </section>
        </div>

        <QuoteSummary
          totals={totals}
          globalDiscountPct={draft.globalDiscountPct}
          editable={editable}
          onDiscountChange={(v) => set({ globalDiscountPct: v })}
        />
      </div>

      <QuoteItemsTable items={draft.items} catalog={catalog} editable={editable} onChange={(items) => set({ items })} />

      {/* Botão também embaixo dos itens: o do topo some da tela ao rolar até a tabela. */}
      {editable && (isNew || dirty) && (
        <div className="sticky bottom-4 z-10 flex items-center justify-end gap-3">
          {!isNew && <span className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">Alterações não salvas</span>}
          <button type="button" onClick={() => save.mutate()} disabled={busy} className="erp-btn-primary shadow-lg">
            {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {isNew ? 'Criar orçamento' : 'Salvar alterações'}
          </button>
        </div>
      )}

      {!isNew && (
        <div className="max-w-3xl space-y-5">
          {quote!.clientResponse && <ClientResponseCard response={quote!.clientResponse} />}
          <QuoteHistory history={quote!.history} />
        </div>
      )}

      <QuotePrint
        company={activeCompany}
        number={isNew ? 'Rascunho' : quote!.number}
        issuedAt={quote?.createdAt ?? new Date().toISOString()}
        draft={draft}
        totals={totals}
        clientResponse={quote?.clientResponse}
      />

      <SendModal
        open={dialog === 'send'}
        defaultEmail={draft.customerEmail}
        lowMargin={lowMargin}
        marginLabel={`${totals.marginPct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`}
        pending={send.isPending}
        onClose={() => setDialog(null)}
        onPrint={() => window.print()}
        onConfirm={(v) => send.mutate(v)}
      />
      <ApprovalLinkModal
        open={dialog === 'link' && Boolean(quote?.approvalLink)}
        link={quote?.approvalLink ? approvalUrl(quote.approvalLink.token) : ''}
        expiresLabel={quote ? formatDateBR(`${quote.validUntil}T12:00:00`) : ''}
        sendHref={linkSend?.href ?? null}
        channel={linkSend?.channel ?? null}
        onClose={() => setDialog(null)}
      />
      <ActionModal
        open={dialog === 'approve'}
        title="Registrar aprovação do cliente"
        description="O orçamento será fechado como aprovado."
        confirmLabel="Confirmar aprovação"
        noteLabel="Observação (opcional) — ex.: aprovado por e-mail pelo comprador"
        pending={transition.isPending}
        onClose={() => setDialog(null)}
        onConfirm={(note) =>
          transition.mutate({ to: 'approved', note: note?.trim() || (status === 'draft' ? (quote?.clientOrder ? `Aprovado pelo pedido de compra ${quote.clientOrder}` : 'Aprovado sem envio ao cliente') : note) })
        }
      />
      <ActionModal
        open={dialog === 'reject'}
        title="Registrar reprovação do cliente"
        description="Informe o motivo; ele fica no histórico e ajuda nas próximas propostas."
        confirmLabel="Confirmar reprovação"
        noteLabel="Motivo da reprovação"
        requireNote
        danger
        pending={transition.isPending}
        onClose={() => setDialog(null)}
        onConfirm={(note) => transition.mutate({ to: 'rejected', note })}
      />
      <ActionModal
        open={dialog === 'reopen'}
        title="Editar orçamento"
        description="O orçamento volta para rascunho: altere valores e itens, salve e use “Reenviar ao cliente”. O link enviado antes deixa de valer."
        confirmLabel="Editar"
        noteLabel="Motivo (opcional)"
        pending={transition.isPending}
        onClose={() => setDialog(null)}
        onConfirm={(note) => transition.mutate({ to: 'draft', note })}
      />
      <ActionModal
        open={dialog === 'cancel'}
        title="Cancelar orçamento"
        description="O orçamento será encerrado e não poderá mais ser alterado."
        confirmLabel="Cancelar orçamento"
        noteLabel="Motivo do cancelamento"
        requireNote
        danger
        pending={transition.isPending}
        onClose={() => setDialog(null)}
        onConfirm={(note) => transition.mutate({ to: 'cancelled', note })}
      />
      <ActionModal
        open={dialog === 'order'}
        title="Gerar Ordem de Serviço (OS)"
        description={`Será criada uma OS com número sequencial de ${activeCompany?.trade_name ?? 'empresa'}, vinculado a ${quote?.number ?? 'este orçamento'}, com ${draft.items.length} ${draft.items.length === 1 ? 'item' : 'itens'} e total de ${formatCurrencyBRL(totals.total)}. Cada orçamento gera uma única OS.`}
        confirmLabel="Gerar OS"
        pending={generateOrder.isPending}
        onClose={() => setDialog(null)}
        onConfirm={() => generateOrder.mutate()}
      />
    </div>
  );
}
