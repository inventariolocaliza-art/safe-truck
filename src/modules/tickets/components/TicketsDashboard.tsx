import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { ticketsService } from '@/modules/tickets/services/ticketsService';
import { TICKET_STATUS_LABEL, ticketFinalTotal, type TicketStatus } from '@/modules/tickets/ticketStatus';
import { statusOf } from '@/modules/tickets/pages/TicketsPage';
import { localToday } from '@/modules/inventory/services/inventoryService';
import { formatCurrencyBRL } from '@/utils/formatters';

/** Atendimentos por etapa, no painel geral. Cada número abre a lista filtrada. */
const GROUPS: { label: string; statuses: TicketStatus[] }[] = [
  { label: 'Orçamento', statuses: ['checklist', 'quoting', 'quotation', 'quote_approved', 'quote_rejected'] },
  { label: 'Aguardando cliente', statuses: ['awaiting_client', 'additional_requested', 'additional_pending'] },
  { label: 'Peças', statuses: ['awaiting_purchase', 'awaiting_parts'] },
  { label: 'Em execução', statuses: ['os_open', 'os_running', 'additional_approved', 'additional_rejected', 'awaiting_completion', 'test_failed'] },
  { label: 'Teste e liberação', statuses: ['awaiting_test', 'test_approved', 'released'] },
  { label: 'Financeiro', statuses: ['awaiting_finance', 'boleto_issued', 'invoice_issued', 'awaiting_payment'] },
];

export function TicketsDashboard({ companyId }: { companyId: string }) {
  const { data: tickets = [] } = useQuery({ queryKey: ['tickets', companyId], queryFn: () => ticketsService.listTickets(companyId) });
  const stats = useMemo(() => {
    const open = tickets.filter((t) => !t.finishedAt && !t.cancelledAt);
    const statuses = open.map(statusOf);
    const today = localToday();
    return {
      open: open.length,
      late: open.filter((t) => t.dueDate && !t.releasedAt && t.dueDate < today).length,
      value: open.reduce((s, t) => s + (t.os ? ticketFinalTotal(t.os) : 0), 0),
      statuses,
    };
  }, [tickets]);

  if (tickets.length === 0) return null;
  return (
    <section className="erp-card p-5" aria-label="Atendimentos">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Atendimentos em andamento: {stats.open}</h2>
          <p className="text-xs text-slate-500">
            {formatCurrencyBRL(stats.value)} em OS abertas · {stats.late} com prazo vencido
          </p>
        </div>
        <Link to="/atendimentos" className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline dark:text-cyan-400">
          Ver todos <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {GROUPS.map((g) => {
          const count = stats.statuses.filter((s) => g.statuses.includes(s)).length;
          const top = g.statuses.find((s) => stats.statuses.includes(s));
          return (
            <Link key={g.label} to={top ? `/atendimentos?status=${top}` : '/atendimentos'} className="rounded-lg border border-slate-200 p-3 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/40">
              <dt className="text-xs text-slate-500">{g.label}</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums text-slate-900 dark:text-white">{count}</dd>
              {top && <dd className="truncate text-[11px] text-slate-500">{TICKET_STATUS_LABEL[top]}</dd>}
            </Link>
          );
        })}
      </dl>
    </section>
  );
}
