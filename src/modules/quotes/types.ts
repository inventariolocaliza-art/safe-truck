export type QuoteStatus = 'draft' | 'sent' | 'approved' | 'rejected' | 'cancelled';
export type ItemKind = 'product' | 'service';

export interface CatalogItem {
  id: string;
  code: string;
  name: string;
  kind: ItemKind;
  unit: string;
  unitCost: number;
  unitPrice: number;
  isActive: boolean;
  updatedAt: string;
}

export interface QuoteItem {
  id: string;
  catalogItemId: string | null;
  kind: ItemKind;
  description: string;
  unit: string;
  quantity: number;
  unitCost: number;
  unitPrice: number;
  /** Desconto do item, em % (0–100). */
  discountPct: number;
}

export interface QuoteHistoryEntry {
  id: string;
  at: string;
  userName: string;
  action: 'created' | 'updated' | 'status' | 'sent' | 'order';
  summary: string;
  details: string[];
}

export interface Quote {
  id: string;
  number: string;
  customerId: string | null;
  customerName: string;
  customerEmail: string;
  title: string;
  /** Placa do veículo do orçamento, normalizada (ABC1D23). Ausente em orçamentos antigos. */
  plate?: string;
  /** Número do pedido de compra do cliente (ex.: pedido Localiza), que vai no corpo da NF. */
  clientOrder?: string;
  /** AAAA-MM-DD */
  validUntil: string;
  paymentTerms: string;
  deliveryTerms: string;
  notes: string;
  /** Desconto geral sobre o subtotal, em % (0–100). */
  globalDiscountPct: number;
  items: QuoteItem[];
  /** Fotos (JPEG em data URL, já comprimidas). Ausente em orçamentos anteriores a elas. */
  photos?: string[];
  status: QuoteStatus;
  rejectionReason: string | null;
  sentAt: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  history: QuoteHistoryEntry[];
  /** Link público de aprovação (ativo só enquanto o orçamento aguarda o cliente). */
  approvalLink?: ApprovalLink | null;
  /** Resposta dada pelo próprio cliente no link, com a evidência de quem respondeu. */
  clientResponse?: ClientResponse | null;
}

export interface ApprovalLink {
  token: string;
  createdAt: string;
  expiresAt: string;
  /** Preenchido quando o cliente responde: o link é de uso único. */
  usedAt?: string | null;
}

export interface ClientResponse {
  decision: 'approved' | 'rejected';
  signerName: string;
  signerCpf: string;
  selfie: string | null;
  /** Assinatura desenhada (PNG). Ausente em respostas anteriores a ela existir. */
  signature?: string | null;
  note: string;
  consentText: string;
  at: string;
  userAgent: string;
}

/** Campos editáveis de um orçamento (o resto é controlado pelo sistema). */
export type QuoteDraft = Pick<
  Quote,
  | 'customerId'
  | 'customerName'
  | 'customerEmail'
  | 'title'
  | 'plate'
  | 'clientOrder'
  | 'validUntil'
  | 'paymentTerms'
  | 'deliveryTerms'
  | 'notes'
  | 'globalDiscountPct'
  | 'items'
  | 'photos'
>;

export interface QuoteCustomer {
  id: string;
  name: string;
  email: string;
  document?: string;
}

export const STATUS_LABEL: Record<QuoteStatus, string> = {
  draft: 'Rascunho',
  sent: 'Aguardando cliente',
  approved: 'Aprovado',
  rejected: 'Reprovado',
  cancelled: 'Cancelado',
};

/** Transições permitidas (a migração 0003 aplica a mesma regra no banco). */
export const STATUS_TRANSITIONS: Record<QuoteStatus, QuoteStatus[]> = {
  draft: ['sent', 'cancelled'],
  sent: ['approved', 'rejected', 'draft', 'cancelled'],
  rejected: ['draft'],
  approved: [],
  cancelled: [],
};

/** Com pedido de compra do cliente (ex.: Localiza), o rascunho pode ser aprovado direto, sem enviar ao cliente. */
export const canTransition = (from: QuoteStatus, to: QuoteStatus, clientOrder?: string) =>
  STATUS_TRANSITIONS[from].includes(to) || (from === 'draft' && to === 'approved' && !!clientOrder?.trim());

export const KIND_LABEL: Record<ItemKind, string> = { product: 'Produto', service: 'Serviço' };
