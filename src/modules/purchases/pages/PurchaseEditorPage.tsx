import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Ban, CheckCircle2, Info, Loader2, PackageCheck, RotateCcw, Save } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useCompany } from '@/contexts/CompanyContext';
import { useToast } from '@/contexts/ToastContext';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ActionModal } from '@/modules/quotes/components/QuoteModals';
import { QuoteHistory } from '@/modules/quotes/components/QuoteSidePanel';
import { addDays } from '@/modules/quotes/services/quotesService';
import { inventoryService } from '@/modules/inventory/services/inventoryService';
import { ProductModal } from '@/modules/inventory/components/ProductModal';
import { settingsService } from '@/modules/settings/services/settingsService';
import { PurchaseItemsTable, PurchaseStatusBadge, ReceiveModal, itemFromProduct } from '@/modules/purchases/components/PurchaseParts';
import { purchasesService } from '@/modules/purchases/services/purchasesService';
import { purchaseTotal, stockCheck } from '@/modules/purchases/purchaseMath';
import { PURCHASE_TRANSITIONS, type Purchase, type PurchaseDraft, type PurchaseStatus } from '@/modules/purchases/types';
import { formatCurrencyBRL, formatDateBR } from '@/utils/formatters';

const toDraft = (p: Purchase): PurchaseDraft => ({
  supplierId: p.supplierId,
  supplierName: p.supplierName,
  orderId: p.orderId,
  orderNumber: p.orderNumber,
  paymentTerms: p.paymentTerms,
  expectedDelivery: p.expectedDelivery,
  notes: p.notes,
  items: p.items,
});

const emptyDraft = (): PurchaseDraft => ({
  supplierId: '',
  supplierName: '',
  orderId: null,
  orderNumber: null,
  paymentTerms: '',
  expectedDelivery: addDays(7),
  notes: '',
  items: [],
});

type Dialog = null | 'approve' | 'reopen' | 'cancel' | 'receive';

export function PurchaseEditorPage() {
  const { id } = useParams();
  const isNew = !id;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { profile, user } = useAuth();
  const { activeCompany, hasPermission } = useCompany();
  const companyId = activeCompany?.id ?? '';
  const userName = profile?.full_name || user?.email || 'Usuário';
  const enabled = Boolean(companyId);

  const purchaseQuery = useQuery({
    queryKey: ['purchase', companyId, id],
    queryFn: () => purchasesService.getPurchase(companyId, id!),
    enabled: enabled && Boolean(id),
    retry: false,
  });
  const { data: suppliers = [] } = useQuery({
    queryKey: ['suppliers', companyId],
    queryFn: () => settingsService.listSuppliers(companyId),
    enabled,
  });
  // Mesmas chaves do módulo de Estoque: cadastro de produto lá atualiza aqui.
  const { data: products = [] } = useQuery({
    queryKey: ['inventory', companyId, 'products'],
    queryFn: () => inventoryService.listProducts(companyId),
    enabled,
  });
  const { data: categories = [] } = useQuery({
    queryKey: ['inventory', companyId, 'categories'],
    queryFn: () => inventoryService.listCategories(companyId),
    enabled,
  });
  const { data: orders = [] } = useQuery({
    queryKey: ['purchase-orders-ref', companyId],
    queryFn: () => purchasesService.listOrders(companyId),
    enabled,
  });
  const purchase = purchaseQuery.data;
  const [draft, setDraft] = useState<PurchaseDraft | null>(isNew ? emptyDraft() : null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [newProduct, setNewProduct] = useState<null | undefined>(undefined);

  // Consulta automática do estoque: sempre relida ao abrir a compra e ao trocar o pedido vinculado.
  const linkedOrderId = draft?.orderId ?? null;
  const { data: stock = {} } = useQuery({
    queryKey: ['inventory', companyId, 'purchase-stock', linkedOrderId],
    queryFn: () => purchasesService.getStock(companyId, linkedOrderId),
    enabled,
    refetchOnMount: 'always',
  });

  useEffect(() => {
    if (isNew) setDraft(emptyDraft());
    else if (purchase) setDraft(toDraft(purchase));
  }, [isNew, purchase]);

  // Aberta a partir do atendimento (?pedido=<orçamento>): vincula o pedido assim que pedidos e produtos carregarem.
  const presetOrder = useSearchParams()[0].get('pedido');
  const [presetDone, setPresetDone] = useState(false);
  useEffect(() => {
    if (!isNew || !presetOrder || presetDone || !draft || !orders.length || !products.length) return;
    setPresetDone(true);
    linkOrder(presetOrder); // só roda com draft carregado, então a render passou do return antecipado e linkOrder existe
  });

  const status: PurchaseStatus = purchase?.status ?? 'draft';
  const editable = status === 'draft' && hasPermission('purchases', isNew ? 'create' : 'update');
  const dirty = Boolean(draft) && (isNew || (purchase ? JSON.stringify(toDraft(purchase)) !== JSON.stringify(draft) : false));
  const can = (to: PurchaseStatus) => !isNew && PURCHASE_TRANSITIONS[status].includes(to);

  useEffect(() => {
    if (!dirty || !editable) return;
    const handler = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty, editable]);

  const afterChange = (saved: Purchase) => {
    qc.setQueryData(['purchase', companyId, saved.id], saved);
    void qc.invalidateQueries({ queryKey: ['purchases', companyId] });
    void qc.invalidateQueries({ queryKey: ['inventory', companyId] });
  };
  const onError = (err: unknown) => toast.error(err instanceof Error ? err.message : 'Erro ao salvar.');

  const save = useMutation({
    mutationFn: () => purchasesService.savePurchase(companyId, draft!, userName, id),
    onSuccess: (saved) => {
      afterChange(saved);
      toast.success(isNew ? `Compra ${saved.number} criada.` : 'Compra salva.');
      if (isNew) navigate(`/compras/${saved.id}`, { replace: true });
    },
    onError,
  });

  const transition = useMutation({
    mutationFn: async ({ to, note }: { to: PurchaseStatus; note?: string }) => {
      // Aprovar com alterações pendentes salva antes de travar a edição.
      if (to === 'approved' && dirty) await purchasesService.savePurchase(companyId, draft!, userName, id);
      return purchasesService.changeStatus(companyId, id!, to, userName, note);
    },
    onSuccess: (saved) => {
      afterChange(saved);
      setDialog(null);
      toast.success('Status atualizado.');
    },
    onError,
  });

  const receive = useMutation({
    mutationFn: ({ lines, note }: { lines: { itemId: string; quantity: number }[]; note: string }) =>
      purchasesService.receive(companyId, id!, lines, userName, note),
    onSuccess: (saved) => {
      afterChange(saved);
      setDialog(null);
      toast.success(saved.status === 'received' ? 'Recebimento concluído e estoque atualizado.' : 'Recebimento parcial lançado no estoque.');
    },
    onError,
  });

  if (!isNew && purchaseQuery.isError) {
    return (
      <EmptyState
        title="Compra não encontrada"
        description="Ela pode pertencer a outra empresa ou ter sido removida."
        action={
          <Link to="/compras" className="erp-btn-primary">
            Voltar para compras
          </Link>
        }
      />
    );
  }

  if (!draft || (!isNew && !purchase)) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
      </div>
    );
  }

  const set = (patch: Partial<PurchaseDraft>) => setDraft({ ...draft, ...patch });
  const total = purchaseTotal(draft.items);
  const busy = save.isPending || transition.isPending || receive.isPending;
  const activeSuppliers = suppliers.filter((s) => s.is_active || s.id === draft.supplierId);
  const warnings = draft.items.filter((i) => {
    const c = stockCheck(stock[i.productId] ?? { onHand: 0, reserved: 0, minStock: 0 }, i.neededQty);
    return i.quantity < c.suggested || c.suggested === 0;
  });

  const linkOrder = (orderId: string) => {
    const order = orders.find((o) => o.id === orderId);
    if (!order) return set({ orderId: null, orderNumber: null });
    if (draft.items.length && !window.confirm('Substituir os itens da compra pelos produtos do pedido?')) {
      return set({ orderId: order.id, orderNumber: order.number });
    }
    // Pedido usa o catálogo de orçamentos; casa com o Estoque pelo código do produto.
    const missing: string[] = [];
    const items = order.items.flatMap((oi) => {
      const p = oi.code ? products.find((x) => x.code === oi.code && x.isActive) : undefined;
      if (!p) missing.push(oi.code ? `${oi.code} (${oi.description})` : oi.description);
      return p ? [itemFromProduct(p, oi.quantity, stock[p.id])] : [];
    });
    if (missing.length) toast.error(`Sem produto correspondente no Estoque: ${missing.join(', ')}. Cadastre-o (mesmo código ou nome) para incluir.`);
    else if (!items.length) toast.error('O pedido não tem produtos de estoque (só serviços).');
    set({ orderId: order.id, orderNumber: order.number, items });
  };


  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link to="/compras" className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200">
            <ArrowLeft className="h-3.5 w-3.5" />
            Compras
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">{isNew ? 'Nova compra' : purchase!.number}</h1>
            {!isNew && <PurchaseStatusBadge purchase={purchase!} />}
            {editable && dirty && !isNew && <span className="text-xs text-amber-600 dark:text-amber-400">Alterações não salvas</span>}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {can('cancelled') && hasPermission('purchases', 'delete') && (
            <button type="button" onClick={() => setDialog('cancel')} className="erp-btn-secondary">
              <Ban className="h-4 w-4" />
              Cancelar
            </button>
          )}
          {can('draft') && hasPermission('purchases', 'update') && (
            <button type="button" onClick={() => setDialog('reopen')} className="erp-btn-secondary">
              <RotateCcw className="h-4 w-4" />
              Reabrir para revisão
            </button>
          )}
          {editable && (
            <button type="button" onClick={() => save.mutate()} disabled={busy || (!dirty && !isNew)} className={isNew ? 'erp-btn-primary' : 'erp-btn-secondary'}>
              {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {isNew ? 'Criar compra' : 'Salvar'}
            </button>
          )}
          {can('approved') && hasPermission('purchases', 'approve') && (
            <button type="button" onClick={() => setDialog('approve')} disabled={busy || draft.items.length === 0} className="erp-btn-primary">
              <CheckCircle2 className="h-4 w-4" />
              Aprovar compra
            </button>
          )}
          {(status === 'approved' || status === 'partial') && hasPermission('purchases', 'update') && (
            <button type="button" onClick={() => setDialog('receive')} className="erp-btn-primary bg-emerald-600 hover:bg-emerald-700">
              <PackageCheck className="h-4 w-4" />
              Conferir recebimento
            </button>
          )}
        </div>
      </div>

      {!isNew && status !== 'draft' && (
        <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand-600 dark:text-cyan-400" />
          <p>
            {status === 'approved' && `Aprovada em ${formatDateBR(purchase!.approvedAt!)}. Ao chegar o material, confira o recebimento para lançar a entrada no estoque.`}
            {status === 'partial' && 'Parte dos itens já entrou no estoque. Confira o restante quando chegar.'}
            {status === 'received' && 'Todos os itens foram conferidos e lançados no estoque.'}
            {status === 'cancelled' && 'Compra cancelada.'}
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <section className="erp-card p-5 xl:col-span-2">
          <h2 className="mb-4 text-sm font-semibold text-slate-900 dark:text-white">Dados da compra</h2>
          <fieldset disabled={!editable} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="erp-label" htmlFor="p-supplier">Fornecedor *</label>
              <select
                id="p-supplier"
                value={draft.supplierId}
                onChange={(e) => {
                  const s = suppliers.find((x) => x.id === e.target.value);
                  set({
                    supplierId: s?.id ?? '',
                    supplierName: s?.name ?? '',
                    // Puxa a condição padrão do fornecedor só se o campo ainda estiver vazio.
                    paymentTerms: draft.paymentTerms || s?.default_payment_terms || '',
                  });
                }}
                className="erp-input"
              >
                <option value="">Selecione…</option>
                {activeSuppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.trade_name || s.name}
                  </option>
                ))}
              </select>
              {suppliers.length === 0 && (
                <p className="mt-1 text-xs text-slate-500">Nenhum fornecedor cadastrado. Cadastre na aba Fornecedores.</p>
              )}
            </div>
            <div>
              <label className="erp-label" htmlFor="p-order">Pedido de compra vinculado</label>
              <select id="p-order" value={draft.orderId ?? ''} onChange={(e) => linkOrder(e.target.value)} className="erp-input">
                <option value="">Sem vínculo</option>
                {draft.orderId && !orders.some((o) => o.id === draft.orderId) && <option value={draft.orderId}>{draft.orderNumber}</option>}
                {orders.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-slate-500">Orçamentos aprovados. Os produtos do pedido viram a quantidade necessária.</p>
            </div>
            <div>
              <label className="erp-label" htmlFor="p-terms">Condições de pagamento</label>
              <input id="p-terms" value={draft.paymentTerms} onChange={(e) => set({ paymentTerms: e.target.value })} placeholder="Ex.: 28 dias, 30/60/90" className="erp-input" />
            </div>
            <div>
              <label className="erp-label" htmlFor="p-delivery">Previsão de entrega *</label>
              <input id="p-delivery" type="date" value={draft.expectedDelivery} onChange={(e) => set({ expectedDelivery: e.target.value })} className="erp-input" />
            </div>
            <div className="sm:col-span-2">
              <label className="erp-label" htmlFor="p-notes">Observações</label>
              <textarea id="p-notes" rows={2} value={draft.notes} onChange={(e) => set({ notes: e.target.value })} className="erp-input" />
            </div>
          </fieldset>
        </section>

        <section className="erp-card p-5">
          <h2 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">Resumo</h2>
          <div className="rounded-xl bg-slate-50 p-4 dark:bg-slate-800/50">
            <p className="text-xs text-slate-500 dark:text-slate-400">Total da compra</p>
            <p className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">{formatCurrencyBRL(total)}</p>
            <p className="mt-1 text-xs text-slate-500">
              {draft.items.length} {draft.items.length === 1 ? 'produto' : 'produtos'}
              {draft.orderNumber && ` · pedido ${draft.orderNumber}`}
            </p>
          </div>
          {status === 'draft' && warnings.length > 0 && (
            <p className="mt-3 text-xs text-amber-700 dark:text-amber-400">
              {warnings.length} {warnings.length === 1 ? 'item difere' : 'itens diferem'} da sugestão de estoque (abaixo do sugerido ou estoque já atende).
            </p>
          )}
        </section>
      </div>

      <PurchaseItemsTable
        items={draft.items}
        products={products}
        stock={stock}
        editable={editable}
        showReceived={status !== 'draft'}
        onChange={(items) => set({ items })}
        onNewProduct={hasPermission('inventory', 'create') ? () => setNewProduct(null) : undefined}
      />
      <ProductModal companyId={companyId} product={newProduct} categories={categories} onClose={() => setNewProduct(undefined)} />

      {!isNew && (
        <div className="max-w-3xl">
          <QuoteHistory history={purchase!.history} />
        </div>
      )}

      <ActionModal
        open={dialog === 'approve'}
        title="Aprovar compra"
        description={
          warnings.length
            ? `Estoque consultado: ${warnings.map((w) => w.description).join(', ')} diferem da quantidade sugerida. A consulta fica registrada no histórico.`
            : 'Estoque consultado: as quantidades atendem a sugestão. A consulta fica registrada no histórico.'
        }
        confirmLabel="Aprovar"
        noteLabel="Observação (opcional) — ex.: pedido enviado ao fornecedor por e-mail"
        pending={transition.isPending}
        onClose={() => setDialog(null)}
        onConfirm={(note) => transition.mutate({ to: 'approved', note })}
      />
      <ActionModal
        open={dialog === 'reopen'}
        title="Reabrir para revisão"
        description="A compra volta para rascunho e pode ser alterada e aprovada de novo."
        confirmLabel="Reabrir"
        noteLabel="Motivo (opcional)"
        pending={transition.isPending}
        onClose={() => setDialog(null)}
        onConfirm={(note) => transition.mutate({ to: 'draft', note })}
      />
      <ActionModal
        open={dialog === 'cancel'}
        title="Cancelar compra"
        description="A compra será encerrada e não poderá mais ser alterada."
        confirmLabel="Cancelar compra"
        noteLabel="Motivo do cancelamento"
        requireNote
        danger
        pending={transition.isPending}
        onClose={() => setDialog(null)}
        onConfirm={(note) => transition.mutate({ to: 'cancelled', note })}
      />
      {purchase && (
        <ReceiveModal
          open={dialog === 'receive'}
          purchase={purchase}
          pending={receive.isPending}
          onClose={() => setDialog(null)}
          onConfirm={(lines, note) => receive.mutate({ lines, note })}
        />
      )}
    </div>
  );
}
