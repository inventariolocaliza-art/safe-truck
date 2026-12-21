import type { TicketLinks } from './types.ts';

export type TicketStatus =
  | 'checklist' | 'quoting' | 'quotation' | 'awaiting_client' | 'quote_approved' | 'quote_rejected'
  | 'awaiting_purchase' | 'awaiting_parts' | 'os_open' | 'os_running' | 'additional_requested'
  | 'additional_pending' | 'additional_approved' | 'additional_rejected' | 'awaiting_completion'
  | 'awaiting_test' | 'test_failed' | 'test_approved' | 'released' | 'awaiting_finance'
  | 'boleto_issued' | 'awaiting_payment' | 'invoice_issued' | 'finished' | 'cancelled';

export const TICKET_STATUS_LABEL: Record<TicketStatus, string> = {
  checklist: 'Checklist aberto',
  quoting: 'Em orçamento',
  quotation: 'Em cotação',
  awaiting_client: 'Aguardando aprovação do cliente',
  quote_approved: 'Orçamento aprovado',
  quote_rejected: 'Orçamento reprovado',
  awaiting_purchase: 'Aguardando compras',
  awaiting_parts: 'Aguardando peças',
  os_open: 'OS aberta',
  os_running: 'OS em execução',
  additional_requested: 'Adicional solicitado',
  additional_pending: 'Aguardando aprovação de adicional',
  additional_approved: 'Adicional aprovado',
  additional_rejected: 'Adicional reprovado',
  awaiting_completion: 'Aguardando conclusão',
  awaiting_test: 'Aguardando teste',
  test_failed: 'Teste reprovado',
  test_approved: 'Teste aprovado',
  released: 'Veículo liberado',
  awaiting_finance: 'Aguardando financeiro',
  boleto_issued: 'Boleto emitido',
  awaiting_payment: 'Aguardando pagamento',
  invoice_issued: 'Nota fiscal emitida',
  finished: 'Atendimento finalizado',
  cancelled: 'Cancelado',
};

export interface StatusInput extends TicketLinks {
  quotationCount: number;
  testResult: 'approved' | 'failed' | null;
  /** Prazo previsto da OS (AAAA-MM-DD). */
  dueDate?: string | null;
  releasedAt: string | null;
  boletoNumber: string | null;
  finishedAt: string | null;
  cancelledAt: string | null;
}

const ADDITIONAL_FRESH_MS = 60 * 60 * 1000;

/**
 * Status do atendimento, calculado do estado real de cada etapa (orçamento, compras, OS, teste,
 * financeiro). Não é gravado: muda sozinho quando a etapa ligada muda. As regras de avanço estão no banco.
 */
export function ticketStatus(t: StatusInput, now = Date.now()): TicketStatus {
  if (t.cancelledAt) return 'cancelled';
  if (t.finishedAt) return 'finished';

  if (t.receivable) {
    if (t.invoice) return t.receivable.status === 'paid' ? 'invoice_issued' : 'awaiting_payment';
    // Boleto registrado (pago ou não), falta a nota fiscal.
    if (t.boletoNumber) return 'boleto_issued';
    return 'awaiting_finance';
  }
  if (t.releasedAt) return 'released';
  if (t.testResult === 'approved') return 'test_approved';

  const os = t.os;
  if (os && os.status !== 'cancelled') {
    if (os.status === 'finished') return 'awaiting_test';
    if (os.status === 'in_progress') {
      if (t.testResult === 'failed') return 'test_failed';
      const last = [...os.additionals].sort((a, b) => a.requestedAt.localeCompare(b.requestedAt)).at(-1);
      if (last?.status === 'pending') return now - Date.parse(last.requestedAt) < ADDITIONAL_FRESH_MS ? 'additional_requested' : 'additional_pending';
      // Prazo da OS vencido: cobra a conclusão.
      if (t.dueDate && t.dueDate < new Date(now).toISOString().slice(0, 10)) return 'awaiting_completion';
      if (last?.status === 'approved') return 'additional_approved';
      if (last?.status === 'rejected') return 'additional_rejected';
      return 'os_running';
    }
    // OS aberta: aguarda compras/peças se houver compra em andamento.
    if (t.purchases.some((p) => p.status === 'draft')) return 'awaiting_purchase';
    if (t.purchases.some((p) => p.status === 'approved' || p.status === 'partial')) return 'awaiting_parts';
    return 'os_open';
  }

  const q = t.quote;
  if (!q || q.status === 'cancelled') return 'checklist';
  if (q.status === 'draft') return t.quotationCount > 0 ? 'quotation' : 'quoting';
  if (q.status === 'sent') return 'awaiting_client';
  if (q.status === 'rejected') return 'quote_rejected';
  if (t.purchases.some((p) => p.status === 'draft')) return 'awaiting_purchase';
  if (t.purchases.some((p) => p.status === 'approved' || p.status === 'partial')) return 'awaiting_parts';
  return 'quote_approved';
}

/** Valor final: orçamento aprovado (OS) + adicionais aprovados. */
export const ticketFinalTotal = (os: TicketLinks['os']) =>
  os ? Math.round((os.total + os.additionals.filter((a) => a.status === 'approved').reduce((s, a) => s + a.amount, 0)) * 100) / 100 : 0;
