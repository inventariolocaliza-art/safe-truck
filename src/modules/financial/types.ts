export type EntryKind = 'payable' | 'receivable';
/** Gravado. "Vencido" não é gravado: é aberto + vencimento < hoje (ver financeMath.displayStatus). */
export type EntryStatus = 'open' | 'paid' | 'cancelled';
export type DisplayStatus = EntryStatus | 'overdue';

export interface HistoryEntry {
  id: string;
  at: string;
  userName: string;
  summary: string;
  details: string[];
}

/** Título a pagar (despesa) ou a receber. */
export interface FinanceEntry {
  id: string;
  kind: EntryKind;
  description: string;
  /** Fornecedor (a pagar) ou cliente (a receber). */
  partyId: string;
  partyName: string;
  categoryId: string;
  categoryName: string;
  /** Nº do documento (boleto, NF, contrato), opcional. */
  document: string;
  amount: number;
  /** AAAA-MM-DD */
  issueDate: string;
  /** AAAA-MM-DD */
  dueDate: string;
  notes: string;
  status: EntryStatus;
  /** Baixa: data, valor efetivamente pago/recebido (com juros ou desconto) e forma. */
  settledAt: string | null;
  settledAmount: number | null;
  paymentMethod: string | null;
  /** Nota fiscal que originou o título (faturamento). */
  invoiceId: string | null;
  /** Despesa de funcionário que originou o reembolso (módulo Despesas). */
  expenseId?: string | null;
  createdAt: string;
  updatedAt: string;
  history: HistoryEntry[];
}

export type EntryDraft = Pick<
  FinanceEntry,
  'kind' | 'description' | 'partyId' | 'partyName' | 'categoryId' | 'categoryName' | 'document' | 'amount' | 'issueDate' | 'dueDate' | 'notes'
>;

export interface Settlement {
  /** AAAA-MM-DD */
  date: string;
  amount: number;
  method: string;
  note: string;
}

export type InvoiceSource = 'api' | 'external';
export type InvoiceStatus = 'processing' | 'authorized' | 'rejected' | 'cancelled';

export interface Invoice {
  id: string;
  source: InvoiceSource;
  /** Número/série dados pela SEFAZ ou pela prefeitura (vazios até autorizar, na emissão por API). */
  number: string;
  series: string;
  /** NF-e (produto) ou NFS-e (serviço). */
  model: 'nfe' | 'nfse';
  customerId: string;
  customerName: string;
  description: string;
  amount: number;
  /** AAAA-MM-DD */
  issueDate: string;
  /** AAAA-MM-DD — vencimento do título a receber gerado. */
  dueDate: string;
  accessKey: string;
  protocol: string;
  status: InvoiceStatus;
  /** Motivo da rejeição ou do cancelamento. */
  statusReason: string;
  /** OS faturada por esta nota (a cobrança é a da OS). */
  purchaseOrderId?: string | null;
  /** Conta a receber gerada pela nota. */
  receivableId: string | null;
  createdAt: string;
  updatedAt: string;
  history: HistoryEntry[];
}

export type InvoiceDraft = Pick<
  Invoice,
  'source' | 'number' | 'series' | 'model' | 'customerId' | 'customerName' | 'description' | 'amount' | 'issueDate' | 'dueDate' | 'accessKey' | 'protocol' | 'purchaseOrderId'
> & { createReceivable: boolean };

export const KIND_LABEL: Record<EntryKind, { title: string; party: string; settle: string; settled: string }> = {
  payable: { title: 'Contas a pagar', party: 'Fornecedor', settle: 'Baixar pagamento', settled: 'Pago' },
  receivable: { title: 'Contas a receber', party: 'Cliente', settle: 'Baixar recebimento', settled: 'Recebido' },
};

export const STATUS_LABEL: Record<EntryKind, Record<DisplayStatus, string>> = {
  payable: { open: 'A vencer', overdue: 'Vencida', paid: 'Paga', cancelled: 'Cancelada' },
  receivable: { open: 'A vencer', overdue: 'Em atraso', paid: 'Recebida', cancelled: 'Cancelada' },
};

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  processing: 'Em processamento',
  authorized: 'Autorizada',
  rejected: 'Rejeitada',
  cancelled: 'Cancelada',
};

export const PAYMENT_METHODS = ['PIX', 'Boleto', 'Transferência', 'Dinheiro', 'Cartão', 'Cheque'];
