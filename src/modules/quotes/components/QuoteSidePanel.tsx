import { CheckCircle2, History, OctagonAlert } from 'lucide-react';
import { NumInput } from '@/modules/quotes/components/NumInput';
import { QUOTE_SETTINGS } from '@/modules/quotes/services/quotesService';
import type { quoteTotals } from '@/modules/quotes/quoteMath';
import type { QuoteHistoryEntry } from '@/modules/quotes/types';
import { formatCurrencyBRL } from '@/utils/formatters';

type Totals = ReturnType<typeof quoteTotals>;

const pct = (v: number) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;

function Row({ label, value, muted = false }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 text-sm">
      <dt className="text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className={`tabular-nums ${muted ? 'text-slate-500 dark:text-slate-400' : 'font-medium text-slate-900 dark:text-white'}`}>{value}</dd>
    </div>
  );
}

export function QuoteSummary({
  totals,
  globalDiscountPct,
  editable,
  onDiscountChange,
}: {
  totals: Totals;
  globalDiscountPct: number;
  editable: boolean;
  onDiscountChange: (v: number) => void;
}) {
  const min = QUOTE_SETTINGS.minMarginPct;
  const low = totals.total > 0 && totals.marginPct < min;
  // Medidor de 0% a 2× a margem mínima; a marca indica o mínimo.
  const scaleMax = min * 2;
  const fill = Math.max(0, Math.min(100, (totals.marginPct / scaleMax) * 100));

  return (
    <section className="erp-card p-5">
      <h2 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">Resumo</h2>
      <dl className="divide-y divide-slate-100 dark:divide-slate-800">
        <Row label="Valor bruto" value={formatCurrencyBRL(totals.gross)} />
        <Row label="Descontos nos itens" value={`− ${formatCurrencyBRL(totals.itemDiscounts)}`} muted />
        <Row label="Subtotal" value={formatCurrencyBRL(totals.subtotal)} />
        <div className="flex items-center justify-between gap-3 py-1.5 text-sm">
          <dt className="text-slate-500 dark:text-slate-400">
            <label htmlFor="global-discount">Desconto geral</label>
          </dt>
          <dd className="flex items-center gap-2">
            {editable ? (
              <span className="flex items-center gap-1">
                <NumInput id="global-discount" value={globalDiscountPct} onChange={onDiscountChange} className="w-20 py-1.5" />
                <span className="text-slate-400">%</span>
              </span>
            ) : (
              <span className="text-slate-500">{pct(globalDiscountPct)}</span>
            )}
            <span className="tabular-nums text-slate-500 dark:text-slate-400">− {formatCurrencyBRL(totals.globalDiscount)}</span>
          </dd>
        </div>
      </dl>

      <div className="mt-3 rounded-xl bg-slate-50 p-4 dark:bg-slate-800/50">
        <p className="text-xs text-slate-500 dark:text-slate-400">Total do orçamento</p>
        <p className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">{formatCurrencyBRL(totals.total)}</p>
      </div>

      <div className="mt-4 border-t border-slate-200 pt-4 dark:border-slate-800">
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-400">Controle de margem</h3>
        <dl>
          <Row label="Custo total" value={formatCurrencyBRL(totals.cost)} />
          <Row label="Margem bruta" value={`${formatCurrencyBRL(totals.margin)} · ${pct(totals.marginPct)}`} />
        </dl>
        <div className="relative mt-2 h-2 rounded-full bg-slate-100 dark:bg-slate-800" role="img" aria-label={`Margem de ${pct(totals.marginPct)}; mínimo ${pct(min)}`}>
          <div className={`h-full rounded-full ${low ? 'viz-fill-critical' : 'viz-fill-good'}`} style={{ width: `${fill}%` }} />
          <span className="absolute -top-1 h-4 w-0.5 rounded bg-slate-500 dark:bg-slate-400" style={{ left: '50%' }} title={`Mínimo ${pct(min)}`} />
        </div>
        <p className="mt-2 flex items-start gap-1.5 text-xs">
          {low ? (
            <>
              <OctagonAlert className="mt-px h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400" />
              <span className="text-red-700 dark:text-red-400">
                Margem abaixo do mínimo de {pct(min)}. O envio ao cliente exigirá uma justificativa.
              </span>
            </>
          ) : (
            <>
              <CheckCircle2 className="mt-px h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span className="text-slate-600 dark:text-slate-300">Margem dentro do mínimo de {pct(min)}.</span>
            </>
          )}
        </p>
      </div>
    </section>
  );
}

// action como string: o mesmo histórico serve às compras (action 'received').
export function QuoteHistory({ history }: { history: Array<Omit<QuoteHistoryEntry, 'action'> & { action: string }> }) {
  return (
    <section className="erp-card p-5">
      <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
        <History className="h-4 w-4 text-slate-400" />
        Histórico de alterações
      </h2>
      {history.length === 0 ? (
        <p className="text-xs text-slate-500">O histórico começa quando o orçamento é salvo.</p>
      ) : (
        <ol className="relative space-y-4 border-l border-slate-200 pl-4 dark:border-slate-800">
          {[...history].reverse().map((h) => (
            <li key={h.id} className="relative">
              <span
                className={`absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full ring-4 ring-white dark:ring-slate-900 ${
                  h.action === 'sent' ? 'bg-brand-500' : h.action === 'status' ? 'bg-amber-500' : 'bg-slate-400'
                }`}
              />
              <p className="text-sm font-medium text-slate-900 dark:text-white">{h.summary}</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {h.userName} · {new Date(h.at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
              </p>
              {h.details.length > 0 && (
                <ul className="mt-1.5 space-y-0.5 text-xs text-slate-600 dark:text-slate-300">
                  {h.details.map((d, i) => (
                    <li key={i} className="break-words">• {d}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
