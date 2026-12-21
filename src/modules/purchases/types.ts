export type PurchaseStatus = 'draft' | 'approved' | 'partial' | 'received' | 'cancelled';

export interface PurchaseItem {
  id: string;
  /** Produto do Estoque (stock_products). */
  productId: string;
  code: string;
  description: string;
  unit: string;
  /** Quantidade necessária (vem do pedido vinculado ou é informada). */
  neededQty: number;
  /** Quantidade comprada. */
  quantity: number;
  unitCost: number;
  /** Quantidade já conferida e lançada no estoque. */
  receivedQty: number;
}

export interface PurchaseHistoryEntry {
  id: string;
  at: string;
  userName: string;
  action: 'created' | 'updated' | 'status' | 'received';
  summary: string;
  details: string[];
}

export interface Purchase {
  id: string;
  number: string;
  supplierId: string;
  supplierName: string;
  /** Pedido vinculado (orçamento aprovado), opcional. */
  orderId: string | null;
  orderNumber: string | null;
  paymentTerms: string;
  /** AAAA-MM-DD */
  expectedDelivery: string;
  notes: string;
  items: PurchaseItem[];
  status: PurchaseStatus;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  history: PurchaseHistoryEntry[];
}

export type PurchaseDraft = Pick<
  Purchase,
  'supplierId' | 'supplierName' | 'orderId' | 'orderNumber' | 'paymentTerms' | 'expectedDelivery' | 'notes' | 'items'
>;

/** Situação do produto no estoque, vista pela compra. */
export interface StockBalance {
  onHand: number;
  /** Comprometido com outros pedidos aprovados. */
  reserved: number;
  minStock: number;
}

/** Pedido que pode ser vinculado a uma compra, com os produtos e quantidades de que precisa. */
export interface PurchaseOrderRef {
  id: string;
  number: string;
  label: string;
  /** Por código do produto: o orçamento usa o catálogo, o estoque usa stock_products. */
  items: { code: string; description: string; quantity: number }[];
}

export const PURCHASE_STATUS_LABEL: Record<PurchaseStatus, string> = {
  draft: 'Rascunho',
  approved: 'Aguardando entrega',
  partial: 'Recebida parcialmente',
  received: 'Recebida',
  cancelled: 'Cancelada',
};

/** Transições manuais (o recebimento move para partial/received; a migração 0004 repete a regra). */
export const PURCHASE_TRANSITIONS: Record<PurchaseStatus, PurchaseStatus[]> = {
  draft: ['approved', 'cancelled'],
  approved: ['draft', 'cancelled'],
  partial: [],
  received: [],
  cancelled: [],
};
