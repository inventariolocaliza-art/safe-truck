import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, BarChart3, OctagonAlert, Table2 } from 'lucide-react';

/* Cores dos gráficos vêm de variáveis CSS (.viz-root em index.css), com tema claro e escuro. */

export const formatBRL = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(v);
export const formatBRLCompact = (v: number) =>
  new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(v);
const formatAxis = (v: number) =>
  new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(v);

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Ticks "redondos" de 0 até acima do máximo. */
function niceTicks(max: number, count = 4) {
  if (!(max > 0)) return [0, 1]; // tudo zerado: eixo mínimo em vez de NaN
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}

/** Retângulo com topo arredondado (4px) e base reta na linha de base. */
function columnPath(x: number, y: number, w: number, h: number) {
  const r = Math.min(4, h, w / 2);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/* ---------- Estrutura ---------- */

interface TableData {
  columns: string[];
  rows: (string | number)[][];
}

export function ChartCard({
  title,
  subtitle,
  table,
  aside,
  className = '',
  children,
}: {
  title: string;
  subtitle?: string;
  table?: TableData;
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const [showTable, setShowTable] = useState(false);
  return (
    <section className={`dash-glass viz-root flex flex-col p-5 ${className}`}>
      <header className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {aside}
          {table && (
            <button
              type="button"
              onClick={() => setShowTable((v) => !v)}
              aria-pressed={showTable}
              title={showTable ? 'Ver gráfico' : 'Ver tabela'}
              aria-label={showTable ? 'Ver gráfico' : 'Ver tabela'}
              className="dash-icon-btn"
            >
              {showTable ? <BarChart3 className="h-4 w-4" /> : <Table2 className="h-4 w-4" />}
            </button>
          )}
        </div>
      </header>
      {showTable && table ? <DataTable {...table} /> : <div className="flex-1">{children}</div>}
    </section>
  );
}

function DataTable({ columns, rows }: TableData) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead>
          <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
            {columns.map((c, i) => (
              <th key={c} className={`py-2 font-medium ${i > 0 ? 'text-right' : ''}`}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="tabular-nums text-slate-700 dark:text-slate-300">
          {rows.map((row, r) => (
            <tr key={r} className="border-b border-slate-100 last:border-0 dark:border-slate-800/60">
              {row.map((cell, i) => (
                <td key={i} className={`py-2 ${i > 0 ? 'text-right' : ''}`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Card de métrica no estilo vidro; `accent` é o card de destaque (verde). */
export function MetricCard({
  label,
  value,
  icon,
  foot,
  accent = false,
}: {
  label: string;
  value: string;
  icon: ReactNode;
  foot?: ReactNode;
  accent?: boolean;
}) {
  return (
    <div className={`${accent ? 'dash-accent' : 'dash-glass-inner'} viz-root flex min-h-[148px] flex-col gap-2 p-4`}>
      <div className="flex items-start justify-between gap-2">
        <p className={`text-sm font-semibold leading-tight ${accent ? 'text-white' : 'text-slate-800 dark:text-slate-100'}`}>{label}</p>
        <span className={accent ? 'dash-icon-btn-accent' : 'dash-icon-btn'} aria-hidden="true">
          {icon}
        </span>
      </div>
      <p className={`text-2xl font-bold tracking-tight tabular-nums ${accent ? 'text-white' : 'text-slate-900 dark:text-white'}`}>{value}</p>
      {foot && <div className={`mt-auto text-xs font-medium ${accent ? 'text-emerald-50' : 'text-slate-600 dark:text-slate-300'}`}>{foot}</div>}
    </div>
  );
}

/** Pílula colorida com seta (verde = bom, vermelho = ruim); texto sempre junto, nunca só cor. */
export function Pill({ tone, up, children }: { tone: 'good' | 'bad' | 'neutral' | 'onAccent'; up?: boolean; children: ReactNode }) {
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`dash-pill dash-pill-${tone}`}>
      {up !== undefined && <Icon className="h-3.5 w-3.5" aria-hidden="true" />}
      {children}
    </span>
  );
}

/** Variação assinada vs período anterior; a cor diz se subir é bom. */
export function Delta({
  current,
  previous,
  upIsGood = true,
  neutral = false,
  onAccent = false,
  period,
}: {
  current: number;
  previous: number;
  upIsGood?: boolean;
  /** Sem juízo de bom/ruim (ex.: volume de compras). */
  neutral?: boolean;
  /** Dentro do card de destaque verde. */
  onAccent?: boolean;
  period: string;
}) {
  const pct = previous ? ((current - previous) / previous) * 100 : 0;
  const tone = onAccent ? 'onAccent' : neutral ? 'neutral' : pct >= 0 === upIsGood ? 'good' : 'bad';
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Pill tone={tone} up={pct >= 0}>
        {pct >= 0 ? '+' : '−'}
        {Math.abs(pct).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%
      </Pill>
      <span>vs {period}</span>
    </span>
  );
}

/** Status sempre com ícone + texto, nunca só cor. */
export function StatusBadge({ level, children }: { level: 'critical' | 'warning'; children: ReactNode }) {
  const Icon = level === 'critical' ? OctagonAlert : AlertTriangle;
  return (
    <span className={`inline-flex items-center gap-1 font-medium viz-status-${level}`}>
      <Icon className="h-3.5 w-3.5" />
      {children}
    </span>
  );
}

/* ---------- Tooltip ---------- */

function Tooltip({ x, y, width, title, rows }: { x: number; y: number; width: number; title: string; rows: { key: 'series-1' | 'series-2' | null; label: string; value: string }[] }) {
  const left = Math.min(Math.max(x, 70), width - 70);
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg dark:border-slate-700 dark:bg-slate-800"
      style={{ left, top: y - 10 }}
    >
      <p className="mb-1 text-slate-500 dark:text-slate-400">{title}</p>
      {rows.map((r) => (
        <p key={r.label} className="flex items-center gap-2">
          {r.key && <span className="h-0.5 w-3 rounded-full" style={{ background: `var(--${r.key})` }} />}
          <span className="font-semibold text-slate-900 dark:text-white">{r.value}</span>
          <span className="text-slate-500 dark:text-slate-400">{r.label}</span>
        </p>
      ))}
    </div>
  );
}

const PAD = { top: 12, right: 16, bottom: 28, left: 56 };

function moveIndex(e: KeyboardEvent, index: number | null, length: number, set: (i: number | null) => void) {
  if (e.key === 'ArrowRight') set(Math.min(length - 1, (index ?? -1) + 1));
  else if (e.key === 'ArrowLeft') set(Math.max(0, (index ?? length) - 1));
  else if (e.key === 'Escape') set(null);
  else return;
  e.preventDefault();
}

/* ---------- Área (série única ao longo do tempo) ---------- */

export function AreaTrend({ data, height = 220 }: { data: { month: string; value: number }[]; height?: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const ticks = niceTicks(Math.max(...data.map((d) => d.value)));
  const yMax = ticks[ticks.length - 1];
  const plotW = Math.max(0, width - PAD.left - PAD.right);
  const plotH = height - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (data.length === 1 ? plotW / 2 : (i / (data.length - 1)) * plotW);
  const y = (v: number) => PAD.top + plotH - (v / yMax) * plotH;
  const line = data.map((d, i) => `${i ? 'L' : 'M'}${x(i)},${y(d.value)}`).join('');
  const area = `${line}L${x(data.length - 1)},${PAD.top + plotH}L${x(0)},${PAD.top + plotH}Z`;
  const last = data.length - 1;

  return (
    <div ref={ref} className="relative" style={{ height }}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`Faturamento mensal de ${data[0].month} a ${data[last].month}`}
          tabIndex={0}
          className="outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40"
          onPointerMove={(e) => {
            const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
            setHover(Math.round(((px - PAD.left) / plotW) * last));
          }}
          onPointerLeave={() => setHover(null)}
          onKeyDown={(e) => moveIndex(e, hover, data.length, setHover)}
          onBlur={() => setHover(null)}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} className={t === 0 ? 'viz-baseline' : 'viz-grid'} />
              <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="viz-tick">
                {formatAxis(t)}
              </text>
            </g>
          ))}
          {data.map((d, i) =>
            i % 2 === last % 2 ? (
              <text key={d.month} x={x(i)} y={height - 8} textAnchor={i === last ? 'end' : 'middle'} className="viz-tick">
                {d.month}
              </text>
            ) : null,
          )}
          <path d={area} className="viz-area" />
          <path d={line} className="viz-line" />
          {hover !== null && hover >= 0 && hover <= last && (
            <>
              <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + plotH} className="viz-crosshair" />
              <circle cx={x(hover)} cy={y(data[hover].value)} r={5} className="viz-dot" />
            </>
          )}
          {/* Marcador do mês mais recente (o valor está no número grande do cartão) */}
          <circle cx={x(last)} cy={y(data[last].value)} r={4.5} className="viz-dot" />
        </svg>
      )}
      {hover !== null && hover >= 0 && hover <= last && (
        <Tooltip
          x={x(hover)}
          y={y(data[hover].value)}
          width={width}
          title={data[hover].month}
          rows={[{ key: null, label: 'faturado', value: formatBRL(data[hover].value) }]}
        />
      )}
    </div>
  );
}

/* ---------- Colunas agrupadas (entradas x saídas) ---------- */

export function GroupedColumns({
  data,
  series,
  height = 240,
}: {
  data: { month: string; a: number; b: number }[];
  series: [string, string];
  height?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const ticks = niceTicks(Math.max(...data.flatMap((d) => [d.a, d.b])));
  const yMax = ticks[ticks.length - 1];
  const plotW = Math.max(0, width - PAD.left - PAD.right);
  const plotH = height - PAD.top - PAD.bottom;
  const band = plotW / data.length;
  const barW = Math.min(24, (band * 0.6 - 2) / 2);
  const y = (v: number) => PAD.top + plotH - (v / yMax) * plotH;
  const base = PAD.top + plotH;

  return (
    <div>
      <div ref={ref} className="relative" style={{ height }}>
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={`${series[0]} e ${series[1]} por mês`}
            tabIndex={0}
            className="outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40"
            onKeyDown={(e) => moveIndex(e, hover, data.length, setHover)}
            onBlur={() => setHover(null)}
            onPointerLeave={() => setHover(null)}
          >
            {ticks.map((t) => (
              <g key={t}>
                <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} className={t === 0 ? 'viz-baseline' : 'viz-grid'} />
                <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="viz-tick">
                  {formatAxis(t)}
                </text>
              </g>
            ))}
            {data.map((d, i) => {
              const cx = PAD.left + band * i + band / 2;
              const dim = hover !== null && hover !== i;
              return (
                <g key={d.month} opacity={dim ? 0.45 : 1} onPointerEnter={() => setHover(i)}>
                  {/* Área de hover = a faixa inteira do mês */}
                  <rect x={cx - band / 2} y={PAD.top} width={band} height={plotH} fill="transparent" />
                  <path d={columnPath(cx - barW - 1, y(d.a), barW, base - y(d.a))} style={{ fill: 'var(--series-1)' }} />
                  <path d={columnPath(cx + 1, y(d.b), barW, base - y(d.b))} style={{ fill: 'var(--series-2)' }} />
                  <text x={cx} y={height - 8} textAnchor="middle" className="viz-tick">
                    {d.month}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
        {hover !== null && (
          <Tooltip
            x={PAD.left + band * hover + band / 2}
            y={y(Math.max(data[hover].a, data[hover].b))}
            width={width}
            title={data[hover].month}
            rows={[
              { key: 'series-1', label: series[0], value: formatBRL(data[hover].a) },
              { key: 'series-2', label: series[1], value: formatBRL(data[hover].b) },
              { key: null, label: 'saldo', value: formatBRL(data[hover].a - data[hover].b) },
            ]}
          />
        )}
      </div>
      <Legend items={[{ key: 'series-1', label: series[0] }, { key: 'series-2', label: series[1] }]} />
    </div>
  );
}

function Legend({ items }: { items: { key: string; label: string }[] }) {
  return (
    <ul className="mt-2 flex flex-wrap gap-4 text-xs text-slate-500 dark:text-slate-400">
      {items.map((it) => (
        <li key={it.label} className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: `var(--${it.key})` }} />
          {it.label}
        </li>
      ))}
    </ul>
  );
}

/* ---------- Barras horizontais ranqueadas (parte do todo, uma cor) ---------- */

export function RankedBars({ data }: { data: { label: string; value: number }[] }) {
  const sorted = [...data].sort((a, b) => b.value - a.value);
  const max = sorted[0]?.value || 1;
  const total = sorted.reduce((s, d) => s + d.value, 0);
  if (!sorted.length) return <EmptyChart text="Nenhum lançamento no período." />;
  return (
    <ul className="space-y-3">
      {sorted.map((d) => (
        <li
          key={d.label}
          className="group grid grid-cols-[96px_1fr] items-center gap-3 text-xs"
          title={`${d.label}: ${formatBRL(d.value)} (${((d.value / total) * 100).toFixed(0)}% do total)`}
        >
          <span className="truncate text-slate-600 dark:text-slate-300">{d.label}</span>
          <span className="flex items-center gap-2">
            <span
              className="h-3 rounded-r transition-opacity group-hover:opacity-80"
              style={{ width: `${(d.value / max) * 78}%`, background: 'var(--series-1)', minWidth: 2 }}
            />
            <span className="whitespace-nowrap tabular-nums font-medium text-slate-700 dark:text-slate-200">
              {formatBRLCompact(d.value)}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/* ---------- Barra segmentada alta (um todo em partes) ---------- */

export function SegmentedBar({ parts }: { parts: { label: string; value: number; tone: 'good' | 'critical' }[] }) {
  const total = parts.reduce((s, p) => s + p.value, 0) || 1;
  return (
    <div>
      <div
        className="flex h-7 gap-0.5"
        role="img"
        aria-label={parts.map((p) => `${p.label}: ${p.value} (${Math.round((p.value / total) * 100)}%)`).join(', ')}
      >
        {parts
          .filter((p) => p.value > 0)
          .map((p) => {
            const pct = (p.value / total) * 100;
            return (
              <div
                key={p.label}
                title={`${p.label}: ${p.value} (${Math.round(pct)}%)`}
                className={`flex items-center rounded px-2 text-xs font-semibold viz-fill-${p.tone}`}
                style={{ width: `${pct}%` }}
              >
                {pct >= 14 && `${Math.round(pct)}%`}
              </div>
            );
          })}
      </div>
      <ul className="mt-2 flex flex-wrap gap-4 text-xs text-slate-500 dark:text-slate-400">
        {parts.map((p) => (
          <li key={p.label} className="flex items-center gap-1.5">
            <span className={`h-2.5 w-2.5 rounded-sm viz-fill-${p.tone}`} />
            {p.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------- Lista de medidores (estoque atual x mínimo) ---------- */

export function MeterList({ items }: { items: { name: string; unit: string; current: number; minimum: number }[] }) {
  if (!items.length) return <EmptyChart text="Nenhum produto abaixo do mínimo." />;
  return (
    <ul className="space-y-3.5">
      {items.map((it) => {
        const ratio = Math.min(1, it.current / it.minimum);
        const critical = ratio < 0.35;
        return (
          <li key={it.name} className="text-xs">
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="truncate font-medium text-slate-700 dark:text-slate-200">{it.name}</span>
              <span className="shrink-0 tabular-nums text-slate-500 dark:text-slate-400">
                {it.current} / {it.minimum} {it.unit}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <div className="viz-meter-track h-2 flex-1 overflow-hidden rounded-full">
                <div
                  className={`h-full rounded-full ${critical ? 'viz-fill-critical' : 'viz-fill-warning'}`}
                  style={{ width: `${Math.max(ratio * 100, 3)}%` }}
                />
              </div>
              <span className="w-16 shrink-0 text-right">
                <StatusBadge level={critical ? 'critical' : 'warning'}>{critical ? 'Crítico' : 'Baixo'}</StatusBadge>
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function EmptyChart({ text }: { text: string }) {
  return <p className="flex h-full min-h-24 items-center justify-center text-sm text-slate-500 dark:text-slate-400">{text}</p>;
}
