import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Loader2, Plus, Search } from 'lucide-react';
import { useCompany } from '@/contexts/CompanyContext';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DEMO_ENABLED } from '@/lib/demoAuth';
import { formatPlate, normalizePlate } from '@/modules/fleet/services/fleetService';
import { ticketsService } from '@/modules/tickets/services/ticketsService';
import { TICKET_STATUS_LABEL, ticketFinalTotal, ticketStatus, type TicketStatus } from '@/modules/tickets/ticketStatus';
import type { Ticket } from '@/modules/tickets/types';
import { formatCurrencyBRL } from '@/utils/formatters';

const dateTime = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export const statusOf = (t: Ticket) => ticketStatus({ ...t, quotationCount: t.quotations.length });

const VARIANT: Partial<Record<TicketStatus, 'neutral' | 'success' | 'warning' | 'danger' | 'info'>> = {
  quote_rejected: 'danger',
  test_failed: 'danger',
  additional_rejected: 'danger',
  awaiting_client: 'warning',
  additional_requested: 'warning',
  additional_pending: 'warning',
  awaiting_parts: 'warning',
  awaiting_purchase: 'warning',
  awaiting_completion: 'warning',
  awaiting_payment: 'warning',
  finished: 'success',
  test_approved: 'success',
  released: 'success',
  cancelled: 'neutral',
};

export function TicketStatusBadge({ status }: { status: TicketStatus }) {
  return <Badge variant={VARIANT[status] ?? 'info'}>{TICKET_STATUS_LABEL[status]}</Badge>;
}

export function TicketsPage() {
  const { activeCompany, hasPermission } = useCompany();
  const companyId = activeCompany?.id ?? '';
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [technician, setTechnician] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const status = (params.get('status') ?? '') as TicketStatus | '';

  const { data: tickets = [], isLoading } = useQuery({
    queryKey: ['tickets', companyId],
    queryFn: () => ticketsService.listTickets(companyId),
    enabled: Boolean(companyId),
  });

  const withStatus = useMemo(() => tickets.map((t) => ({ t, s: statusOf(t) })), [tickets]);
  const technicians = useMemo(() => [...new Set(tickets.map((t) => t.technicianName).filter(Boolean))].sort(), [tickets]);
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    const plate = normalizePlate(search);
    return withStatus.filter(({ t, s }) => {
      if (status && s !== status) return false;
      if (technician && t.technicianName !== technician) return false;
      const day = t.receivedAt.slice(0, 10);
      if (from && day < from) return false;
      if (to && day > to) return false;
      if (!term) return true;
      return (
        `${t.number} ${t.customerName} ${t.vehicleBrand} ${t.vehicleModel} ${t.quote?.number ?? ''} ${t.os?.number ?? ''}`.toLowerCase().includes(term) ||
        (!!plate && t.vehiclePlate.includes(plate))
      );
    });
  }, [withStatus, status, technician, from, to, search]);

  const counts = useMemo(() => {
    const c = new Map<TicketStatus, number>();
    for (const { s } of withStatus) c.set(s, (c.get(s) ?? 0) + 1);
    return c;
  }, [withStatus]);

  const setStatus = (s: string) => setParams(s ? { status: s } : {});

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">Atendimentos</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Do checklist de entrada ao encerramento: orçamento, aprovação, compras, OS, teste, liberação e financeiro.
          </p>
        </div>
        {hasPermission('quotes', 'create') && !DEMO_ENABLED && (
          <Link to="/atendimentos/novo" className="erp-btn-primary">
            <Plus className="h-4 w-4" />
            Receber veículo
          </Link>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative lg:col-span-2">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Número, cliente, placa, veículo, OS…" aria-label="Buscar" className="erp-input pl-9" />
        </div>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status" className="erp-input">
          <option value="">Todos os status</option>
          {(Object.keys(TICKET_STATUS_LABEL) as TicketStatus[]).map((s) => (
            <option key={s} value={s}>
              {TICKET_STATUS_LABEL[s]} ({counts.get(s) ?? 0})
            </option>
          ))}
        </select>
        <select value={technician} onChange={(e) => setTechnician(e.target.value)} aria-label="Responsável" className="erp-input">
          <option value="">Todos os responsáveis</option>
          {technicians.map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
        <div className="flex gap-2">
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Recebido de" className="erp-input" />
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Recebido até" className="erp-input" />
        </div>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          title={tickets.length ? 'Nenhum atendimento encontrado' : 'Nenhum atendimento ainda'}
          description={DEMO_ENABLED ? 'Atendimentos exigem o banco de dados conectado.' : 'Use “Receber veículo” para abrir o checklist de entrada.'}
        />
      ) : (
        <div className="erp-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">Atendimento</th>
                  <th className="px-4 py-3">Veículo</th>
                  <th className="px-4 py-3">Cliente</th>
                  <th className="px-4 py-3">Entrada</th>
                  <th className="px-4 py-3">Responsável</th>
                  <th className="px-4 py-3 text-right">Valor</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map(({ t, s }) => (
                  <tr key={t.id} onClick={() => navigate(`/atendimentos/${t.id}`)} className="cursor-pointer hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <Link to={`/atendimentos/${t.id}`} onClick={(e) => e.stopPropagation()} className="font-mono text-xs font-semibold text-brand-700 hover:underline dark:text-cyan-400">
                        {t.number}
                      </Link>
                      <p className="text-xs text-slate-500">{[t.serviceType === 'preventive' && 'Preventiva', t.quote?.number, t.os?.number].filter(Boolean).join(' · ')}</p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-mono text-xs font-semibold text-slate-900 dark:text-white">{formatPlate(t.vehiclePlate) || '—'}</p>
                      <p className="text-xs text-slate-500">{[t.vehicleBrand, t.vehicleModel, t.vehicleYear].filter(Boolean).join(' ')}</p>
                    </td>
                    <td className="max-w-xs truncate px-4 py-3 text-slate-900 dark:text-white">{t.customerName}</td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{dateTime(t.receivedAt)}</td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{t.technicianName || '—'}</td>
                    <td className="px-4 py-3 text-right font-medium tabular-nums text-slate-900 dark:text-white">
                      {t.finalAmount ?? (t.os ? ticketFinalTotal(t.os) : null) ? formatCurrencyBRL(t.finalAmount ?? ticketFinalTotal(t.os)) : '—'}
                    </td>
                    <td className="px-4 py-3">
                      <TicketStatusBadge status={s} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
