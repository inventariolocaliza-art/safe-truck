export type ExpenseCategory = 'food' | 'lodging' | 'fuel' | 'toll' | 'transport' | 'parking' | 'other';
/** Gravado. "Reembolsada" não é gravado: é aprovada + título no Financeiro pago (ver Expense.paidAt). */
export type ExpenseStatus = 'pending' | 'approved' | 'rejected';

export interface Expense {
  id: string;
  userId: string;
  userName: string;
  /** AAAA-MM-DD */
  date: string;
  category: ExpenseCategory;
  amount: number;
  description: string;
  /** Viagem, cliente ou obra a que a despesa se refere. */
  trip: string;
  /** Foto do comprovante (JPEG em data URL no modo demo; caminho no bucket "receipts" no Supabase). */
  receipt: string | null;
  status: ExpenseStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  rejectReason: string;
  /** Título a pagar gerado no Financeiro ao aprovar. */
  financeEntryId: string | null;
  /** Data do pagamento do reembolso (vem do título no Financeiro). */
  paidAt: string | null;
  createdAt: string;
}

export type ExpenseDraft = Pick<Expense, 'date' | 'category' | 'amount' | 'description' | 'trip' | 'receipt'>;

export const CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  food: 'Alimentação',
  lodging: 'Hospedagem',
  fuel: 'Combustível',
  toll: 'Pedágio',
  transport: 'Transporte (táxi, app, ônibus)',
  parking: 'Estacionamento',
  other: 'Outros',
};

export const STATUS_LABEL: Record<ExpenseStatus | 'paid', string> = {
  pending: 'Aguardando aprovação',
  approved: 'Aprovada',
  rejected: 'Reprovada',
  paid: 'Reembolsada',
};
