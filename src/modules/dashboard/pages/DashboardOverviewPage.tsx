import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowDownRight, ArrowRight, ArrowUpRight, ClipboardList, FileText, FlaskConical, Loader2, ShoppingCart } from 'lucide-react';
import { useCompany } from '@/contexts/CompanyContext';
import { getDashboardData } from '@/modules/dashboard/data/demoDashboard';
import { getLiveDashboardData } from '@/modules/dashboard/data/liveDashboard';
import { DEMO_ENABLED } from '@/lib/demoAuth';
import { TicketsDashboard } from '@/modules/tickets/components/TicketsDashboard';
import {
  AreaTrend,
  ChartCard,
  Delta,
  formatBRL,
  formatBRLCompact,
  GroupedColumns,
  MeterList,
  MetricCard,
  Pill,
  RankedBars,
  SegmentedBar,
  StatusBadge,
} from '@/modules/dashboard/components/charts';

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('pt-BR')} ${n === 1 ? one : many}`;

export function DashboardOverviewPage() {
  const { activeCompany } = useCompany();
  const { data: d, error } = useQuery({
    queryKey: ['dashboard', activeCompany?.id],
    queryFn: () => (DEMO_ENABLED ? getDashboardData(activeCompany?.id) : getLiveDashboardData(activeCompany!.id)),
    enabled: Boolean(activeCompany),
    staleTime: 0,
  });

  if (error) return <p className="text-sm text-red-600">Erro ao carregar o painel: {(error as Error).message}</p>;
  if (!d) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
      </div>
    );
  }

  const billing = d.monthlyBilling;
  const lastBilling = billing[billing.length - 1];
  const prevBilling = billing[billing.length - 2];
  const decided = d.quotes.approved + d.quotes.rejected;
  const approvalRate = decided ? Math.round((d.quotes.approved / decided) * 100) : 0;
  const cashIn = d.cashFlow.reduce((s, m) => s + m.inflow, 0);
  const cashOut = d.cashFlow.reduce((s, m) => s + m.outflow, 0);
  const fleetTotal = d.fleetCosts.reduce((s, c) => s + c.value, 0);
  const expensesTotal = d.employeeExpenses.reduce((s, c) => s + c.value, 0);
  const moneyRows = (rows: { label: string; value: number }[]) =>
    [...rows].sort((a, b) => b.value - a.value).map((r) => [r.label, formatBRL(r.value)]);

  const overduePct = d.receivables.total ? (d.receivables.overdue / d.receivables.total) * 100 : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Painel Geral — {activeCompany?.trade_name}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Indicadores operacionais, financeiros e de frota.</p>
        </div>
        {DEMO_ENABLED && (
          <span className="dash-pill dash-pill-neutral gap-1.5 px-3 py-1">
            <FlaskConical className="h-3.5 w-3.5" />
            Dados de demonstração
          </span>
        )}
      </div>

      {/* Indicadores principais */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <section className="dash-glass viz-root flex flex-col gap-5 p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100">Faturamento do mês</h2>
            <span className="dash-pill dash-pill-neutral px-2.5 py-1">BRL</span>
          </div>
          <div>
            <p className="text-4xl font-bold tracking-tight text-slate-900 tabular-nums sm:text-5xl dark:text-white">{formatBRL(lastBilling.value)}</p>
            <p className="mt-2 text-sm font-medium text-slate-600 dark:text-slate-300">
              <Delta current={lastBilling.value} previous={prevBilling.value} period={prevBilling.month} />
            </p>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Link to="/financeiro" className="dash-btn-dark">
              Ver financeiro
              <ArrowUpRight className="h-4 w-4" />
            </Link>
            <Link to="/faturamento" className="dash-btn-light">
              Ver faturamento
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
          <dl className="dash-glass-inner grid grid-cols-3 divide-x divide-slate-900/10 p-3 dark:divide-white/10">
            {[
              ['A receber', d.receivables.total],
              ['A pagar', d.payables.total],
              ['Estoque', d.inventory.value],
            ].map(([label, value]) => (
              <div key={label} className="px-3 first:pl-1">
                <dt className="text-xs text-slate-600 dark:text-slate-400">{label}</dt>
                <dd className="mt-1 text-sm font-bold tabular-nums text-slate-900 sm:text-base dark:text-white">{formatBRL(Number(value))}</dd>
              </div>
            ))}
          </dl>
        </section>

        <div className="dash-glass grid grid-cols-1 gap-3 p-3 sm:grid-cols-2">
          <MetricCard
            accent
            label="Compras no mês"
            value={formatBRLCompact(d.purchasesMonth.value)}
            icon={<ShoppingCart className="h-4 w-4" />}
            foot={<Delta current={d.purchasesMonth.value} previous={d.purchasesMonth.previousValue} onAccent period="mês anterior" />}
          />
          <MetricCard
            label="Orçamentos em andamento"
            value={d.quotes.inProgress.toLocaleString('pt-BR')}
            icon={<FileText className="h-4 w-4" />}
            foot={
              <span className="inline-flex flex-wrap items-center gap-2">
                <Pill tone="good">
                  {formatBRLCompact(d.quotes.inProgressValue)}
                </Pill>
                em negociação
              </span>
            }
          />
          <MetricCard
            label="A receber vencido"
            value={formatBRLCompact(d.receivables.overdue)}
            icon={<ArrowDownRight className="h-4 w-4" />}
            foot={
              <span className="inline-flex flex-wrap items-center gap-2">
                <Pill tone="bad">
                  {overduePct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%
                </Pill>
                do total a receber
              </span>
            }
          />
          <MetricCard
            label="OS em aberto / em execução"
            value={d.purchaseOrdersOpen.count.toLocaleString('pt-BR')}
            icon={<ClipboardList className="h-4 w-4" />}
            foot={`${formatBRLCompact(d.purchaseOrdersOpen.value)} a receber de fornecedores`}
          />
        </div>
      </div>

      {!DEMO_ENABLED && activeCompany && <TicketsDashboard companyId={activeCompany.id} />}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <ChartCard
          className="xl:col-span-2"
          title="Faturamento mensal"
          subtitle={`OS finalizadas e notas autorizadas · ${billing[0].month} a ${lastBilling.month}`}
          table={{ columns: ['Mês', 'Faturamento'], rows: billing.map((m) => [m.month, formatBRL(m.value)]) }}
        >
          <AreaTrend data={billing} />
        </ChartCard>

        <ChartCard
          title="Orçamentos aprovados e reprovados"
          subtitle="Orçamentos decididos nos últimos 90 dias"
          table={{
            columns: ['Situação', 'Quantidade'],
            rows: [
              ['Aprovados', d.quotes.approved],
              ['Reprovados', d.quotes.rejected],
              ['Em andamento', d.quotes.inProgress],
            ],
          }}
        >
          <div className="flex h-full flex-col justify-between gap-6">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Taxa de aprovação</p>
              <p className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">{approvalRate}%</p>
            </div>
            <SegmentedBar
              parts={[
                { label: `Aprovados (${d.quotes.approved})`, value: d.quotes.approved, tone: 'good' },
                { label: `Reprovados (${d.quotes.rejected})`, value: d.quotes.rejected, tone: 'critical' },
              ]}
            />
            <dl className="grid grid-cols-2 gap-3 border-t border-slate-200 pt-4 text-xs dark:border-slate-800">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Decididos</dt>
                <dd className="text-lg font-semibold text-slate-900 dark:text-white">{decided}</dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Em andamento</dt>
                <dd className="text-lg font-semibold text-slate-900 dark:text-white">{d.quotes.inProgress}</dd>
              </div>
            </dl>
          </div>
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <ChartCard
          className="xl:col-span-2"
          title="Fluxo de caixa"
          subtitle="Entradas e saídas dos últimos 6 meses"
          aside={
            <span className="text-right text-xs text-slate-500 dark:text-slate-400">
              Saldo do período
              <span className="block text-sm font-semibold text-slate-900 dark:text-white">{formatBRL(cashIn - cashOut)}</span>
            </span>
          }
          table={{
            columns: ['Mês', 'Entradas', 'Saídas', 'Saldo'],
            rows: d.cashFlow.map((m) => [m.month, formatBRL(m.inflow), formatBRL(m.outflow), formatBRL(m.inflow - m.outflow)]),
          }}
        >
          <GroupedColumns
            data={d.cashFlow.map((m) => ({ month: m.month, a: m.inflow, b: m.outflow }))}
            series={['Entradas', 'Saídas']}
          />
        </ChartCard>

        <ChartCard
          title="Produtos abaixo do estoque mínimo"
          subtitle={`${plural(d.lowStock.length, 'produto', 'produtos')} · saldo atual / mínimo`}
          table={{
            columns: ['Produto', 'Atual', 'Mínimo'],
            rows: d.lowStock.map((p) => [p.name, `${p.current} ${p.unit}`, `${p.minimum} ${p.unit}`]),
          }}
        >
          <MeterList items={d.lowStock} />
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard
          title="Custos da frota"
          subtitle={`Mês atual por categoria · total ${formatBRL(fleetTotal)}`}
          table={{ columns: ['Categoria', 'Valor'], rows: moneyRows(d.fleetCosts) }}
        >
          <RankedBars data={d.fleetCosts} />
        </ChartCard>

        <ChartCard
          title="Despesas dos funcionários"
          subtitle={`Mês atual por categoria · total ${formatBRL(expensesTotal)}`}
          aside={
            <StatusBadge level="warning">
              <span className="text-xs">{d.pendingExpenseApprovals.count} aguardando aprovação</span>
            </StatusBadge>
          }
          table={{ columns: ['Categoria', 'Valor'], rows: moneyRows(d.employeeExpenses) }}
        >
          <RankedBars data={d.employeeExpenses} />
        </ChartCard>
      </div>
    </div>
  );
}
