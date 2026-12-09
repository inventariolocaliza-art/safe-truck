import type { ItemKind } from '@/modules/quotes/types';

export type PurchaseOrderStatus = 'open' | 'cancelled';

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
  action: 'created' | 'cancelled';
  summary: string;
  details: string[];
}

export interface PurchaseOrder {
  id: string;
  /** Sequencial por empresa: PED-000001 */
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
}

export const PO_STATUS_LABEL: Record<PurchaseOrderStatus, string> = { open: 'Em aberto', cancelled: 'Cancelado' };
