import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useCompany } from '@/contexts/CompanyContext';
import { EmptyState } from '@/components/feedback/EmptyState';
import { localToday } from '@/modules/inventory/services/inventoryService';
import { AGING_BUCKETS, agingBucket, cashFlow, daysLate, displayStatus, expensesByCategory, inRange, round2 } from '@/modules/financial/financeMath';
import { financialService } from '@/modules/financial/services/financialService';
import { INVOICE_STATUS_LABEL, KIND_LABEL, STATUS_LABEL, type FinanceEntry, type Invoice } from '@/modules/financial/types';
import { ExportButton, StatCard } from '@/modules/financial/components/FinanceParts';
import { downloadExcel, type Cell } from '@/utils/exportExcel';
import { formatCurrencyBRL } from '@/utils/formatters';

type ColType = 'text' | 'date' | 'money' | 'int' | 'pct';
interface Col {
  label: string;
  type: ColType;
}
interface Report {
  cols: Col[];
  rows: Cell[][];
  /** Linha de total (mesmas colunas). */
  total?: Cell[];
  stats: { label: string; value: string; tone?: 'danger' | 'success' }[];
}

const REPORTS = {
  cashflow: 'Fluxo de caixa',
  paid: 'Contas pagas',
  pending: 'Contas pendentes',
  received: 'Contas recebidas',
  default: 'Inadimplência',
  billing: 'Faturamento',
  categories: 'Despesas por categoria',
} as const;
type ReportKey = keyof typeof REPORTS;

const T = (label: string): Col => ({ label, type: 'text' });
const D = (label: string): Col => ({ label, type: 'date' });
const M = (label: string): Col => ({ label, type: 'money' });
const brl = formatCurrencyBRL;
const total = (rows: Cell[][], i: number) => round2(rows.reduce((s, r) => s + Number(r[i] ?? 0), 0));

function show(v: Cell, type: ColType) {
  if (v == null || v === '') return '—';
  if (type === 'money') return brl(Number(v));
  if (type === 'pct') return `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
  if (type === 'date') return String(v).split('-').reverse().join('/');
  return String(v);
}

function build(key: ReportKey, entries: FinanceEntry[], invoices: Invoice[], from: string, to: string, projected: boolean, today: string): Report {
  const settledIn = (kind: FinanceEntry['kind']) => entries.filter((e) => e.kind === kind && e.status === 'paid' && inRange(e.settledAt, from, to));

  switch (key) {
    case 'cashflow': {
      const cf = cashFlow(entries, from, to, projected);
      const rows: Cell[][] = cf.rows.map((r) => [r.date, r.inflow, r.outflow, r.net, r.balance]);
      return {
        cols: [D('Data'), M('Entradas'), M('Saídas'), M('Resultado do dia'), M('Saldo acumulado')],
        rows,
        total: ['Total', total(rows, 1), total(rows, 2), total(rows, 3), cf.closing],
        stats: [
          { label: 'Saldo inicial', value: brl(cf.opening) },
          { label: 'Entradas', value: brl(total(rows, 1)), tone: 'success' },
          { label: 'Saídas', value: brl(total(rows, 2)), tone: 'danger' },
          { label: projected ? 'Saldo final previsto' : 'Saldo final', value: brl(cf.closing) },
        ],
      };
    }
    case 'paid':
    case 'received': {
      const kind = key === 'paid' ? 'payable' : 'receivable';
      const list = settledIn(kind).sort((a, b) => a.settledAt!.localeCompare(b.settledAt!));
      const rows: Cell[][] = list.map((e) => [e.settledAt, e.description, e.partyName, e.categoryName, e.dueDate, e.amount, e.settledAmount, round2((e.settledAmount ?? e.amount) - e.amount), e.paymentMethod]);
      return {
        cols: [D('Data da baixa'), T('Descrição'), T(KIND_LABEL[kind].party), T('Categoria'), D('Vencimento'), M('Valor do título'), M('Valor baixado'), M('Juros (+) / desconto (−)'), T('Forma')],
        rows,
        total: ['Total', '', '', '', '', total(rows, 5), total(rows, 6), total(rows, 7), ''],
        stats: [
          { label: `Total ${key === 'paid' ? 'pago' : 'recebido'}`, value: brl(total(rows, 6)), tone: key === 'paid' ? 'danger' : 'success' },
          { label: 'Baixas', value: String(rows.length) },
        ],
      };
    }
    case 'pending': {
      // Tudo o que está em aberto e vence até o fim do período (inclui atrasados de antes).
      const list = entries.filter((e) => e.status === 'open' && e.dueDate <= to).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
      const rows: Cell[][] = list.map((e) => {
        const s = displayStatus(e, today);
        return [e.dueDate, e.kind === 'payable' ? 'A pagar' : 'A receber', e.description, e.partyName, e.categoryName, STATUS_LABEL[e.kind][s], s === 'overdue' ? daysLate(e.dueDate, today) : null, e.amount];
      });
      const pay = round2(list.filter((e) => e.kind === 'payable').reduce((s, e) => s + e.amount, 0));
      const rec = round2(list.filter((e) => e.kind === 'receivable').reduce((s, e) => s + e.amount, 0));
      return {
        cols: [D('Vencimento'), T('Tipo'), T('Descrição'), T('Fornecedor / cliente'), T('Categoria'), T('Situação'), { label: 'Dias em atraso', type: 'int' }, M('Valor')],
        rows,
        stats: [
          { label: 'A pagar pendente', value: brl(pay), tone: 'danger' },
          { label: 'A receber pendente', value: brl(rec), tone: 'success' },
          { label: 'Saldo pendente', value: brl(round2(rec - pay)) },
        ],
      };
    }
    case 'default': {
      // Posição de hoje: o período não se aplica (inadimplência é o que já venceu e não entrou).
      const list = entries
        .filter((e) => e.kind === 'receivable' && displayStatus(e, today) === 'overdue')
        .map((e) => ({ e, days: daysLate(e.dueDate, today) }))
        .sort((a, b) => b.days - a.days);
      const rows: Cell[][] = list.map(({ e, days }) => [e.partyName, e.description, e.document, e.dueDate, days, agingBucket(days), e.amount]);
      const byBucket = AGING_BUCKETS.map((b) => ({ label: b, value: brl(round2(list.filter((x) => agingBucket(x.days) === b).reduce((s, x) => s + x.e.amount, 0))) }));
      return {
        cols: [T('Cliente'), T('Descrição'), T('Documento'), D('Vencimento'), { label: 'Dias em atraso', type: 'int' }, T('Faixa'), M('Valor')],
        rows,
        total: ['Total', '', '', '', '', '', total(rows, 6)],
        stats: byBucket.map((b) => ({ ...b, tone: 'danger' as const })),
      };
    }
    case 'billing': {
      const list = invoices.filter((i) => inRange(i.issueDate, from, to)).sort((a, b) => a.issueDate.localeCompare(b.issueDate));
      const rows: Cell[][] = list.map((i) => [i.issueDate, i.model === 'nfe' ? 'NF-e' : 'NFS-e', i.number, i.series, i.customerName, i.description, i.source === 'api' ? 'Emitida pelo sistema' : 'Emitida externamente', INVOICE_STATUS_LABEL[i.status], i.amount]);
      const authorized = round2(list.filter((i) => i.status === 'authorized').reduce((s, i) => s + i.amount, 0));
      return {
        cols: [D('Emissão'), T('Modelo'), T('Número'), T('Série'), T('Cliente'), T('Descrição'), T('Origem'), T('Situação'), M('Valor')],
        rows,
        stats: [
          { label: 'Faturado (autorizadas)', value: brl(authorized), tone: 'success' },
          { label: 'Notas autorizadas', value: String(list.filter((i) => i.status === 'authorized').length) },
          { label: 'Canceladas / rejeitadas', value: String(list.filter((i) => i.status === 'cancelled' || i.status === 'rejected').length) },
        ],
      };
    }
    case 'categories': {
      const cats = expensesByCategory(entries, from, to);
      const rows: Cell[][] = cats.map((c) => [c.category, c.paid, c.open, c.total, c.share]);
      return {
        cols: [T('Categoria'), M('Pago'), M('Em aberto'), M('Total'), { label: '% do total', type: 'pct' }],
        rows,
        total: ['Total', total(rows, 1), total(rows, 2), total(rows, 3), rows.length ? 100 : 0],
        stats: [{ label: 'Despesas no período (por vencimento)', value: brl(total(rows, 3)), tone: 'danger' }],
      };
    }
  }
}

export function ReportsTab() {
  const { activeCompany, hasPermission } = useCompany();
  const companyId = activeCompany?.id ?? '';
  const today = localToday();
  const [key, setKey] = useState<ReportKey>('cashflow');
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const [projected, setProjected] = useState(false);

  const { data: entries = [], isLoading } = useQuery({
    queryKey: ['financial-entries', companyId, 'all'],
    queryFn: () => financialService.listEntries(companyId),
    enabled: Boolean(companyId),
  });
  const { data: invoices = [] } = useQuery({
    queryKey: ['invoices', companyId],
    queryFn: () => financialService.listInvoices(companyId),
    enabled: Boolean(companyId),
  });

  const report = useMemo(() => build(key, entries, invoices, from, to, projected, today), [key, entries, invoices, from, to, projected, today]);
  const usesPeriod = key !== 'default';
  const badPeriod = usesPeriod && (!from || !to || from > to);

  const exportReport = () =>
    downloadExcel(
      `${REPORTS[key].toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '-')}-${usesPeriod ? `${from}_a_${to}` : today}`,
      report.cols.map((c) => c.label),
      report.total ? [...report.rows, report.total] : report.rows,
    );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2" role="tablist">
        {(Object.keys(REPORTS) as ReportKey[]).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={key === k}
            onClick={() => setKey(k)}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
              key === k
                ? 'border-brand-600 bg-brand-600 text-white'
                : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            {REPORTS[k]}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3">
        {usesPeriod ? (
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="erp-label" htmlFor="rp-from">
                De
              </label>
              <input id="rp-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="erp-input" />
            </div>
            <div>
              <label className="erp-label" htmlFor="rp-to">
                Até
              </label>
              <input id="rp-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="erp-input" />
            </div>
            {key === 'cashflow' && (
              <label className="flex items-center gap-2 pb-2.5 text-sm text-slate-700 dark:text-slate-300">
                <input type="checkbox" checked={projected} onChange={(e) => setProjected(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
                Incluir previstos (títulos em aberto)
              </label>
            )}
          </div>
        ) : (
          <p className="text-sm text-slate-500 dark:text-slate-400">Posição de hoje: recebimentos vencidos e não baixados.</p>
        )}
        {hasPermission('financial', 'export') && <ExportButton onClick={exportReport} disabled={badPeriod || !report.rows.length} />}
      </div>

      {badPeriod ? (
        <EmptyState title="Período inválido" description="Informe as duas datas, com o início antes do fim." />
      ) : isLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
        </div>
      ) : (
        <>
          <div className={`grid gap-3 sm:grid-cols-2 ${report.stats.length > 3 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
            {report.stats.map((s) => (
              <StatCard key={s.label} label={s.label} value={s.value} tone={s.tone} />
            ))}
          </div>
          {report.rows.length === 0 ? (
            <EmptyState title="Nada neste período" description="Não há movimentos para os filtros escolhidos." />
          ) : (
            <div className="erp-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                    <tr>
                      {report.cols.map((c) => (
                        <th key={c.label} className={`whitespace-nowrap px-4 py-3 ${c.type === 'text' || c.type === 'date' ? '' : 'text-right'}`}>
                          {c.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
                    {report.rows.map((r, i) => (
                      <tr key={i} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        {r.map((v, j) => (
                          <td
                            key={j}
                            className={`px-4 py-2.5 ${report.cols[j].type === 'text' ? 'text-slate-700 dark:text-slate-200' : report.cols[j].type === 'date' ? 'whitespace-nowrap text-slate-600 dark:text-slate-300' : 'whitespace-nowrap text-right text-slate-900 dark:text-white'} ${
                              report.cols[j].type === 'money' && Number(v) < 0 ? 'text-red-600 dark:text-red-400' : ''
                            }`}
                          >
                            {show(v, report.cols[j].type)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                  {report.total && (
                    <tfoot className="border-t-2 border-slate-200 font-semibold dark:border-slate-700">
                      <tr>
                        {report.total.map((v, j) => (
                          <td key={j} className={`whitespace-nowrap px-4 py-3 text-slate-900 dark:text-white ${j > 0 && report.cols[j].type !== 'text' && report.cols[j].type !== 'date' ? 'text-right' : ''}`}>
                            {j === 0 ? v : v === '' ? '' : show(v, report.cols[j].type)}
                          </td>
                        ))}
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
