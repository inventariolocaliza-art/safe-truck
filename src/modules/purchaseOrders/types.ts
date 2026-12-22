import type { ItemKind } from '@/modules/quotes/types';

// Ciclo da OS: gerada (open) → em execução → concluída. Cancela antes de concluir.
export type PurchaseOrderStatus = 'open' | 'in_progress' | 'finished' | 'cancelled';

/** Cópia congelada do item do orçamento no momento da geração. */
export interface PurchaseOrderItem {
  id: string;
  quoteItemId: string;
  kind: ItemKind;
  description: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  discountPct: number;
  total: number;
}

export interface PurchaseOrderEvent {
  id: string;
  at: string;
  userName: string;
  action: 'created' | 'cancelled' | 'started' | 'note' | 'additional' | 'decision' | 'finished';
  summary: string;
  details: string[];
}

/** Apontamento da execução (andamento, materiais usados, necessidades). */
export interface PurchaseOrderNote {
  id: string;
  at: string;
  userName: string;
  text: string;
}

/** Adicional pedido durante a execução: só soma no total depois da 2ª aprovação. */
export interface PurchaseOrderAdditional {
  id: string;
  description: string;
  justification: string;
  amount: number;
  status: 'pending' | 'approved' | 'rejected';
  requestedBy: string;
  requestedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
}

export interface PurchaseOrder {
  id: string;
  /** Sequencial por empresa: OS-000001 */
  number: string;
  companyId: string;
  companyName: string;
  quoteId: string;
  quoteNumber: string;
  quoteTitle: string;
  customerId: string | null;
  customerName: string;
  customerEmail: string;
  paymentTerms: string;
  deliveryTerms: string;
  items: PurchaseOrderItem[];
  gross: number;
  discounts: number;
  total: number;
  status: PurchaseOrderStatus;
  cancelReason: string | null;
  createdAt: string;
  createdBy: string;
  history: PurchaseOrderEvent[];
  // Opcionais: pedidos gravados antes do ciclo da OS não têm estes campos.
  notes?: PurchaseOrderNote[];
  additionals?: PurchaseOrderAdditional[];
  startedAt?: string | null;
  finishedAt?: string | null;
  finishedBy?: string | null;
  finalNotes?: string | null;
  /** Conta a receber gerada ao finalizar. */
  receivableId?: string | null;
}

export const PO_STATUS_LABEL: Record<PurchaseOrderStatus, string> = {
  open: 'Em aberto',
  in_progress: 'Em execução',
  finished: 'Concluído',
  cancelled: 'Cancelado',
};
