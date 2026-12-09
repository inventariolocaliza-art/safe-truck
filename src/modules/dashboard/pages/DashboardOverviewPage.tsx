import { useMemo } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  ClipboardList,
  FileText,
  FlaskConical,
  Package,
  ShoppingCart,
} from 'lucide-react';
import { useCompany } from '@/contexts/CompanyContext';
import { getDashboardData } from '@/modules/dashboard/data/demoDashboard';
import {
  AreaTrend,
  ChartCard,
  Delta,
  formatBRL,
  formatBRLCompact,
  GroupedColumns,
  MeterList,
  RankedBars,
  SegmentedBar,
  StatTile,
  StatusBadge,
} from '@/modules/dashboard/components/charts';

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('pt-BR')} ${n === 1 ? one : many}`;

export function DashboardOverviewPage() {
  const { activeCompany } = useCompany();
  const d = useMemo(() => getDashboardData(activeCompany?.id), [activeCompany?.id]);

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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Painel Geral — {activeCompany?.trade_name}
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Indicadores operacionais, financeiros e de frota.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
          <FlaskConical className="h-3.5 w-3.5" />
          Dados de demonstração
        </span>
      </div>

      {/* Indicadores principais */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
        <StatTile
          label="Orçamentos em andamento"
          value={plural(d.quotes.inProgress, 'orçamento', 'orçamentos')}
          icon={<FileText className="h-4 w-4" />}
          foot={`${formatBRL(d.quotes.inProgressValue)} em negociação`}
        />
        <StatTile
          label="Pedidos de compra em aberto"
          value={plural(d.purchaseOrdersOpen.count, 'pedido', 'pedidos')}
          icon={<ClipboardList className="h-4 w-4" />}
          foot={`${formatBRL(d.purchaseOrdersOpen.value)} a receber de fornecedores`}
        />
        <StatTile
          label="Compras realizadas no mês"
          value={formatBRLCompact(d.purchasesMonth.value)}
          icon={<ShoppingCart className="h-4 w-4" />}
          foot={
            <>
              {plural(d.purchasesMonth.invoices, 'nota', 'notas')} ·{' '}
              <Delta current={d.purchasesMonth.value} previous={d.purchasesMonth.previousValue} neutral period="mês anterior" />
            </>
          }
        />
        <StatTile
          label="Contas a receber"
          value={formatBRLCompact(d.receivables.total)}
          icon={<ArrowDownCircle className="h-4 w-4" />}
          foot={<StatusBadge level="critical">{formatBRL(d.receivables.overdue)} vencidas</StatusBadge>}
        />
        <StatTile
          label="Contas a pagar"
          value={formatBRLCompact(d.payables.total)}
          icon={<ArrowUpCircle className="h-4 w-4" />}
          foot={<StatusBadge level="warning">{formatBRL(d.payables.dueIn7Days)} vencem em 7 dias</StatusBadge>}
        />
        <StatTile
          label="Saldo de estoque"
          value={formatBRLCompact(d.inventory.value)}
          icon={<Package className="h-4 w-4" />}
          foot={`${plural(d.inventory.items, 'item', 'itens')} em estoque`}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <ChartCard
          className="xl:col-span-2"
          title="Faturamento mensal"
          subtitle={`Últimos 12 meses · ${billing[0].month} a ${lastBilling.month}`}
          table={{ columns: ['Mês', 'Faturamento'], rows: billing.map((m) => [m.month, formatBRL(m.value)]) }}
        >
          <div className="mb-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">Faturado em {lastBilling.month}</p>
            <p className="text-5xl font-semibold tracking-tight text-slate-900 dark:text-white">
              {formatBRLCompact(lastBilling.value)}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              <Delta current={lastBilling.value} previous={prevBilling.value} period={prevBilling.month} />
            </p>
          </div>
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
