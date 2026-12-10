import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AreaTrend, ChartCard, RankedBars } from '@/modules/dashboard/components/charts';
import { ExportButton, StatCard } from '@/modules/financial/components/FinanceParts';
import { localToday } from '@/modules/inventory/services/inventoryService';
import { fleetConsumption, isCost, maintenanceDueSoon, monthlyCosts, pendingMaintenance, upcomingExpirations, vehicleStats } from '@/modules/fleet/fleetMath';
import { formatPlate } from '@/modules/fleet/services/fleetService';
import { AlertList, VehicleStatusBadge, km, kmL, monthLabel, perKm } from '@/modules/fleet/components/FleetParts';
import { KIND_LABEL, VEHICLE_STATUS_LABEL, type FleetRecord, type Vehicle } from '@/modules/fleet/types';
import { downloadExcel } from '@/utils/exportExcel';
import { formatCurrencyBRL } from '@/utils/formatters';

const PERIODS = [
  [30, 'Últimos 30 dias'],
  [90, 'Últimos 90 dias'],
  [180, 'Últimos 6 meses'],
  [365, 'Últimos 12 meses'],
] as const;

export function IndicatorsTab({ vehicles, records, canExport }: { vehicles: Vehicle[]; records: FleetRecord[]; canExport: boolean }) {
  const today = localToday();
  const [days, setDays] = useState<number>(90);
  const from = useMemo(() => {
    const d = new Date(`${today}T12:00:00`);
    d.setDate(d.getDate() - days);
    return d.toLocaleDateString('sv-SE');
  }, [today, days]);

  const period = records.filter((r) => r.date >= from && r.date <= today);
  const rows = vehicles.map((v) => {
    const recs = period.filter((r) => r.vehicleId === v.id);
    return { vehicle: v, recs, ...vehicleStats(recs) };
  });
  const totalCost = rows.reduce((s, r) => s + r.cost, 0);
  const totalKm = rows.reduce((s, r) => s + r.km, 0);
  const consumption = fleetConsumption(rows.map((r) => r.recs));
  const maint = pendingMaintenance(vehicles, records, today);
  const maintSoon = maint.filter(maintenanceDueSoon);
  const expiring = upcomingExpirations(vehicles, records, today);
  const monthly = monthlyCosts(records, today, 12).map((m) => ({ month: monthLabel(m.month), value: m.value }));
  const byKind = (Object.keys(KIND_LABEL) as FleetRecord['kind'][])
    .map((k) => ({ label: KIND_LABEL[k], value: period.filter((r) => r.kind === k && isCost(r)).reduce((s, r) => s + r.amount, 0) }))
    .filter((x) => x.value > 0);

  const exportRows = () =>
    downloadExcel(
      `frota-custo-por-veiculo-${from}_a_${today}`,
      ['Placa', 'Marca', 'Modelo', 'Motorista', 'Status', 'Km rodados', 'Gasto (R$)', 'Custo por km (R$)', 'Consumo (km/L)'],
      rows.map((r) => [formatPlate(r.vehicle.plate), r.vehicle.brand, r.vehicle.model, r.vehicle.driverName, VEHICLE_STATUS_LABEL[r.vehicle.status], String(r.km), r.cost, r.costPerKm, r.consumption]),
    );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <select aria-label="Período" value={days} onChange={(e) => setDays(Number(e.target.value))} className="erp-input w-auto">
          {PERIODS.map(([d, l]) => (
            <option key={d} value={d}>
              {l}
            </option>
          ))}
        </select>
        {canExport && <ExportButton onClick={exportRows} disabled={!rows.length} />}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard label="Gasto no período" value={formatCurrencyBRL(totalCost)} hint={`${km(totalKm)} rodados`} />
        <StatCard label="Custo por km" value={totalKm ? perKm(totalCost / totalKm) : '—'} hint="Toda a frota" />
        <StatCard label="Consumo médio" value={kmL(consumption)} hint="Diesel, toda a frota" />
        <StatCard label="Manutenções pendentes" value={String(maint.length)} hint={`${maint.filter((a) => a.overdue).length} atrasadas · ${maintSoon.length} pedem atenção`} tone={maint.some((a) => a.overdue) ? 'danger' : 'default'} />
        <StatCard label="Vencimentos próximos" value={String(expiring.length)} hint={`${expiring.filter((a) => a.overdue).length} já vencidos · próximos 30 dias`} tone={expiring.some((a) => a.overdue) ? 'danger' : 'default'} />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <ChartCard className="xl:col-span-2" title="Gastos mensais" subtitle="Últimos 12 meses · toda a frota" table={{ columns: ['Mês', 'Gasto'], rows: monthly.map((m) => [m.month, formatCurrencyBRL(m.value)]) }}>
          <AreaTrend data={monthly} />
        </ChartCard>
        <ChartCard title="Gastos por tipo" subtitle={PERIODS.find(([d]) => d === days)![1]} table={{ columns: ['Tipo', 'Gasto'], rows: byKind.map((b) => [b.label, formatCurrencyBRL(b.value)]) }}>
          {byKind.length ? <RankedBars data={byKind} /> : <p className="py-6 text-center text-sm text-slate-500">Sem gastos no período.</p>}
        </ChartCard>
      </div>

      <section className="erp-card overflow-hidden">
        <h2 className="border-b border-slate-200 px-4 py-3 text-sm font-semibold text-slate-900 dark:border-slate-800 dark:text-white">Custo por veículo</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-900/60 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Veículo</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Km rodados</th>
                <th className="px-4 py-3 text-right">Gasto</th>
                <th className="px-4 py-3 text-right">Custo por km</th>
                <th className="px-4 py-3 text-right">Consumo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
              {[...rows]
                .sort((a, b) => b.cost - a.cost)
                .map((r) => (
                  <tr key={r.vehicle.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <Link to={`/frotas/${r.vehicle.id}`} className="font-mono text-xs font-semibold text-brand-700 hover:underline dark:text-cyan-300">
                        {formatPlate(r.vehicle.plate)}
                      </Link>
                      <p className="text-xs text-slate-500">
                        {r.vehicle.brand} {r.vehicle.model}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <VehicleStatusBadge status={r.vehicle.status} />
                    </td>
                    <td className="px-4 py-3 text-right text-slate-600 dark:text-slate-300">{km(r.km)}</td>
                    <td className="px-4 py-3 text-right font-medium text-slate-900 dark:text-white">{formatCurrencyBRL(r.cost)}</td>
                    <td className="px-4 py-3 text-right text-slate-700 dark:text-slate-200">{perKm(r.costPerKm)}</td>
                    <td className="px-4 py-3 text-right text-slate-700 dark:text-slate-200">{kmL(r.consumption)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="erp-card p-4">
          <h2 className="mb-2 text-sm font-semibold text-slate-900 dark:text-white">Manutenções pendentes</h2>
          <AlertList alerts={maint} empty="Nenhuma manutenção agendada." />
        </section>
        <section className="erp-card p-4">
          <h2 className="mb-2 text-sm font-semibold text-slate-900 dark:text-white">Vencimentos próximos (30 dias)</h2>
          <AlertList alerts={expiring} empty="Nada vencendo nos próximos 30 dias." />
        </section>
      </div>
    </div>
  );
}
