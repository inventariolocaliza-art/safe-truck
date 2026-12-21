import type { HistoryEntry } from '@/modules/financial/types';

export type FuelLevel = 'reserva' | '1/4' | '1/2' | '3/4' | 'cheio';
export const FUEL_LEVELS: FuelLevel[] = ['reserva', '1/4', '1/2', '3/4', 'cheio'];

/** Checklist de entrada: o que a recepção registra ao receber o veículo. */
export interface TicketChecklist {
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  vehiclePlate: string;
  vehicleBrand: string;
  vehicleModel: string;
  vehicleYear: string;
  odometer: number;
  fuelLevel: FuelLevel;
  generalCondition: string;
  damages: string;
  customerReport: string;
  photos: string[];
}

export interface TestItem {
  item: string;
  ok: boolean;
}

export interface Quotation {
  id: string;
  item: string;
  supplierId: string;
  supplierName: string;
  quantity: number;
  unitPrice: number;
  leadTimeDays: number;
  conditions: string;
  selected: boolean;
}

/** Situação dos módulos ligados ao atendimento (lida junto, para calcular o status). */
export interface TicketLinks {
  quote: { id: string; number: string; status: 'draft' | 'sent' | 'approved' | 'rejected' | 'cancelled' } | null;
  purchases: { id: string; number: string; status: 'draft' | 'approved' | 'partial' | 'received' | 'cancelled' }[];
  os: {
    id: string;
    number: string;
    status: 'open' | 'in_progress' | 'finished' | 'cancelled';
    total: number;
    additionals: { status: 'pending' | 'approved' | 'rejected'; amount: number; requestedAt: string }[];
  } | null;
  receivable: { id: string; status: 'open' | 'paid' | 'cancelled'; amount: number; dueDate: string } | null;
  invoice: { id: string; number: string; model: 'nfe' | 'nfse'; status: string } | null;
}

export interface Ticket extends TicketChecklist, TicketLinks {
  id: string;
  number: string;
  receivedByName: string;
  receivedAt: string;
  technicianName: string;
  dueDate: string | null;
  testResult: 'approved' | 'failed' | null;
  testChecklist: TestItem[];
  testOdometer: number | null;
  testNotes: string;
  testedByName: string | null;
  testedAt: string | null;
  releasedAt: string | null;
  releasedByName: string | null;
  finalAmount: number | null;
  boletoBank: string | null;
  boletoNumber: string | null;
  boletoDue: string | null;
  finishedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  quotations: Quotation[];
  history: HistoryEntry[];
}

/** Itens padrão do teste final (o técnico pode acrescentar). */
export const DEFAULT_TEST_ITEMS = [
  'Serviços executados conferidos',
  'Teste funcional / rodagem',
  'Sem vazamentos',
  'Painel sem alertas',
  'Limpeza e organização do veículo',
];
