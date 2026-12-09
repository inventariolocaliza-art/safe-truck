/**
 * Indicadores do Dashboard — DADOS DE DEMONSTRAÇÃO.
 * shortcut: valores fixos enquanto não há banco; trocar getDashboardData por consultas
 * ao Supabase quando os módulos (Orçamentos, Compras, Estoque, Financeiro, Frotas, Despesas) existirem.
 */

export interface LowStockItem {
  name: string;
  unit: string;
  current: number;
  minimum: number;
}

export interface DashboardData {
  quotes: { inProgress: number; inProgressValue: number; approved: number; rejected: number };
  purchaseOrdersOpen: { count: number; value: number };
  purchasesMonth: { value: number; invoices: number; previousValue: number };
  monthlyBilling: { month: string; value: number }[];
  receivables: { total: number; overdue: number };
  payables: { total: number; dueIn7Days: number };
  cashFlow: { month: string; inflow: number; outflow: number }[];
  inventory: { value: number; items: number };
  lowStock: LowStockItem[];
  fleetCosts: { label: string; value: number }[];
  employeeExpenses: { label: string; value: number }[];
  pendingExpenseApprovals: { count: number; value: number };
}

/** Rótulos dos últimos `count` meses completos, do mais antigo ao mais recente (ex.: "nov/26"). */
function lastMonths(count: number): string[] {
  const now = new Date();
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - count + i, 1);
    return d.toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }).replace('. de ', '/').replace('.', '');
  });
}

const BILLING = [820, 760, 910, 980, 1040, 990, 1120, 1180, 1090, 1230, 1310, 1245];
const INFLOW = [1050, 980, 1150, 1210, 1290, 1260];
const OUTFLOW = [940, 1010, 1030, 1080, 1120, 1170];

function buildBase(): DashboardData {
  const months12 = lastMonths(12);
  const months6 = months12.slice(-6);
  return {
    quotes: { inProgress: 18, inProgressValue: 642_300, approved: 46, rejected: 14 },
    purchaseOrdersOpen: { count: 12, value: 186_450 },
    purchasesMonth: { value: 412_800, invoices: 37, previousValue: 380_800 },
    monthlyBilling: months12.map((month, i) => ({ month, value: BILLING[i] * 1000 })),
    receivables: { total: 865_200, overdue: 74_300 },
    payables: { total: 538_900, dueIn7Days: 121_400 },
    cashFlow: months6.map((month, i) => ({ month, inflow: INFLOW[i] * 1000, outflow: OUTFLOW[i] * 1000 })),
    inventory: { value: 1_284_600, items: 1342 },
    lowStock: [
      { name: 'Pino de lança 50mm', unit: 'un', current: 1, minimum: 4 },
      { name: 'Mangueira hidráulica 1/2"', unit: 'un', current: 3, minimum: 8 },
      { name: 'Filtro de óleo hidráulico', unit: 'un', current: 4, minimum: 10 },
      { name: 'Cabo de aço 12mm', unit: 'm', current: 8, minimum: 20 },
      { name: 'Óleo hidráulico ISO 68', unit: 'L', current: 40, minimum: 100 },
      { name: 'Pastilha de freio', unit: 'jg', current: 6, minimum: 12 },
    ],
    fleetCosts: [
      { label: 'Combustível', value: 98_400 },
      { label: 'Manutenção', value: 46_200 },
      { label: 'Pneus', value: 21_800 },
      { label: 'Pedágios', value: 12_300 },
      { label: 'Seguro', value: 9_600 },
      { label: 'Outros', value: 4_100 },
    ],
    employeeExpenses: [
      { label: 'Alimentação', value: 18_900 },
      { label: 'Hospedagem', value: 14_200 },
      { label: 'Combustível', value: 11_600 },
      { label: 'Pedágio', value: 4_300 },
      { label: 'Outros', value: 2_100 },
    ],
    pendingExpenseApprovals: { count: 9, value: 6_840 },
  };
}

/** A Safe Truck usa a mesma forma de dados em outra escala, para a troca de empresa ser visível. */
function scale(data: DashboardData, f: number): DashboardData {
  const money = (v: number) => Math.round((v * f) / 100) * 100;
  const count = (v: number) => Math.max(1, Math.round(v * f));
  return {
    quotes: {
      inProgress: count(data.quotes.inProgress),
      inProgressValue: money(data.quotes.inProgressValue),
      approved: count(data.quotes.approved),
      rejected: count(data.quotes.rejected),
    },
    purchaseOrdersOpen: { count: count(data.purchaseOrdersOpen.count), value: money(data.purchaseOrdersOpen.value) },
    purchasesMonth: {
      value: money(data.purchasesMonth.value),
      invoices: count(data.purchasesMonth.invoices),
      previousValue: money(data.purchasesMonth.previousValue * 1.12),
    },
    monthlyBilling: data.monthlyBilling.map((p) => ({ ...p, value: money(p.value) })),
    receivables: { total: money(data.receivables.total), overdue: money(data.receivables.overdue * 0.6) },
    payables: { total: money(data.payables.total), dueIn7Days: money(data.payables.dueIn7Days) },
    cashFlow: data.cashFlow.map((p) => ({ ...p, inflow: money(p.inflow), outflow: money(p.outflow * 0.97) })),
    inventory: { value: money(data.inventory.value), items: count(data.inventory.items) },
    lowStock: data.lowStock.slice(2),
    fleetCosts: data.fleetCosts.map((c) => ({ ...c, value: money(c.value) })),
    employeeExpenses: data.employeeExpenses.map((c) => ({ ...c, value: money(c.value) })),
    pendingExpenseApprovals: {
      count: count(data.pendingExpenseApprovals.count),
      value: money(data.pendingExpenseApprovals.value),
    },
  };
}

export function getDashboardData(companyId: string | undefined): DashboardData {
  const base = buildBase();
  return companyId === 'demo-safe' ? scale(base, 0.58) : base;
}
