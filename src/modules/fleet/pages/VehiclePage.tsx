import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Loader2, Pencil, Plus } from 'lucide-react';
import { EmptyState } from '@/components/feedback/EmptyState';
import { StatCard, dateBR } from '@/modules/financial/components/FinanceParts';
import { localToday } from '@/modules/inventory/services/inventoryService';
import { pendingMaintenance, upcomingExpirations, vehicleStats } from '@/modules/fleet/fleetMath';
import { formatPlate } from '@/modules/fleet/services/fleetService';
import { AlertList, RecordStatus, RecordsTable, VehicleStatusBadge, km, kmL, perKm } from '@/modules/fleet/components/FleetParts';
import { useFleet } from '@/modules/fleet/useFleet';
import { KIND_LABEL, type FleetRecord, type RecordKind } from '@/modules/fleet/types';
import { formatCurrencyBRL } from '@/utils/formatters';

export function VehiclePage() {
  const { id = '' } = useParams();
  const fleet = useFleet();
  const [kind, setKind] = useState<RecordKind | 'all'>('all');
  const today = localToday();

  if (fleet.isLoading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
      </div>
    );
  }
  const v = fleet.vehicles.find((x) => x.id === id);
  if (!v) return <EmptyState title="Veículo não encontrado" description="Ele pode ter sido removido ou o link está incompleto." action={<Link to="/frotas" className="erp-btn-secondary">Voltar para Frotas</Link>} />;

  const records = fleet.records.filter((r) => r.vehicleId === id);
  const stats = vehicleStats(records);
  const alerts = [...pendingMaintenance([v], records, today), ...upcomingExpirations([v], records, today)];
  // Documentação em vigor: o lançamento mais recente de cada documento/seguro.
  const docs = [
    ...records
      .filter((r) => r.kind === 'document' || r.kind === 'insurance')
      .reduce((m, r) => {
        const key = `${r.kind}|${r.description.trim().toLowerCase()}`;
        if (!m.has(key) || (m.get(key)!.dueDate ?? '') < (r.dueDate ?? '')) m.set(key, r);
        return m;
      }, new Map<string, FleetRecord>())
      .values(),
  ].sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''));
  const shown = kind === 'all' ? records : records.filter((r) => r.kind === kind);

  return (
    <div className="space-y-5">
      <Link to="/frotas" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">
        <ArrowLeft className="h-4 w-4" />
        Frotas
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-mono text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{formatPlate(v.plate)}</h1>
            <VehicleStatusBadge status={v.status} />
          </div>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            {v.brand} {v.model} · {v.year} · {km(v.odometer)}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            Motorista: {v.driverName || '—'}
            {v.renavam && ` · RENAVAM ${v.renavam}`}
            {v.chassis && ` · Chassi ${v.chassis}`}
          </p>
          {v.notes && <p className="mt-1 text-xs text-slate-500">{v.notes}</p>}
        </div>
        <div className="flex gap-2">
          {fleet.can.update && (
            <button type="button" onClick={() => fleet.editVehicle(v)} className="erp-btn-secondary">
              <Pencil className="h-4 w-4" />
              Editar veículo
            </button>
          )}
          {fleet.can.create && (
            <button type="button" onClick={() => fleet.newRecord(v.id)} className="erp-btn-primary">
              <Plus className="h-4 w-4" />
              Novo lançamento
            </button>
          )}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Gasto total" value={formatCurrencyBRL(stats.cost)} hint="Todos os lançamentos" />
        <StatCard label="Custo por km" value={perKm(stats.costPerKm)} hint={`${km(stats.km)} registrados`} />
        <StatCard label="Consumo médio" value={kmL(stats.consumption)} />
        <StatCard label="Pendências" value={String(alerts.length)} hint={`${alerts.filter((a) => a.overdue).length} atrasadas`} tone={alerts.some((a) => a.overdue) ? 'danger' : 'default'} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="erp-card p-4">
          <h2 className="mb-2 text-sm font-semibold text-slate-900 dark:text-white">Manutenções e vencimentos</h2>
          <AlertList alerts={alerts} showVehicle={false} empty="Nada pendente para este veículo." />
        </section>
        <section className="erp-card p-4">
          <h2 className="mb-2 text-sm font-semibold text-slate-900 dark:text-white">Documentação e seguro</h2>
          {docs.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">Nenhum documento lançado.</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {docs.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-slate-900 dark:text-white">{d.description}</p>
                    <p className="truncate text-xs text-slate-500">
                      {KIND_LABEL[d.kind]}
                      {d.reference && ` · ${d.reference}`}
                      {d.kind === 'insurance' && ` · desde ${dateBR(d.date)}`}
                    </p>
                  </div>
                  <RecordStatus record={d} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Histórico do veículo</h2>
          <div className="flex flex-wrap gap-2">
            {(['all', ...Object.keys(KIND_LABEL)] as (RecordKind | 'all')[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                aria-pressed={kind === k}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                  kind === k
                    ? 'border-brand-600 bg-brand-600 text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                {k === 'all' ? 'Tudo' : KIND_LABEL[k]} <span className="opacity-70">({k === 'all' ? records.length : records.filter((r) => r.kind === k).length})</span>
              </button>
            ))}
          </div>
        </div>
        <RecordsTable
          records={shown}
          vehicles={fleet.vehicles}
          showVehicle={false}
          canEdit={fleet.can.update}
          canDelete={fleet.can.delete}
          onEdit={fleet.editRecord}
          onComplete={fleet.completeRecord}
          onDelete={fleet.deleteRecord}
        />
      </section>
      {fleet.modals}
    </div>
  );
}
