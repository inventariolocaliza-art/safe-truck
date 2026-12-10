import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Loader2, Plus, Search } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ExportButton } from '@/modules/financial/components/FinanceParts';
import { localToday } from '@/modules/inventory/services/inventoryService';
import { pendingMaintenance, upcomingExpirations } from '@/modules/fleet/fleetMath';
import { formatPlate } from '@/modules/fleet/services/fleetService';
import { IndicatorsTab } from '@/modules/fleet/components/IndicatorsTab';
import { RecordsTable, VehicleStatusBadge, km } from '@/modules/fleet/components/FleetParts';
import { useFleet } from '@/modules/fleet/useFleet';
import { KIND_LABEL, type FleetRecord, type RecordKind } from '@/modules/fleet/types';
import { downloadExcel } from '@/utils/exportExcel';

const TABS = [
  ['indicators', 'Indicadores'],
  ['vehicles', 'Veículos'],
  ['records', 'Lançamentos'],
] as const;

export function FleetPage() {
  const fleet = useFleet();
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('indicators');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">Controle de Frotas</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Veículos, abastecimentos, manutenções, documentos e custos.</p>
        </div>
        <div className="flex gap-2">
          {fleet.can.create && (
            <button type="button" onClick={fleet.newVehicle} className="erp-btn-secondary">
              <Plus className="h-4 w-4" />
              Novo veículo
            </button>
          )}
          {fleet.can.create && fleet.vehicles.length > 0 && (
            <button type="button" onClick={() => fleet.newRecord()} className="erp-btn-primary">
              <Plus className="h-4 w-4" />
              Novo lançamento
            </button>
          )}
        </div>
      </div>

      <div className="flex gap-1 border-b border-slate-200 dark:border-slate-800" role="tablist">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`-mb-px border-b-2 px-4 py-2.5 text-sm font-medium transition ${
              tab === key
                ? 'border-brand-600 text-brand-700 dark:border-cyan-400 dark:text-white'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {fleet.isLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
        </div>
      ) : fleet.vehicles.length === 0 ? (
        <EmptyState title="Nenhum veículo cadastrado" description="Cadastre o primeiro veículo para começar a lançar abastecimentos, manutenções e documentos." />
      ) : tab === 'indicators' ? (
        <IndicatorsTab vehicles={fleet.vehicles} records={fleet.records} canExport={fleet.can.export} />
      ) : tab === 'vehicles' ? (
        <VehiclesTab fleet={fleet} />
      ) : (
        <RecordsTab fleet={fleet} />
      )}
      {fleet.modals}
    </div>
  );
}

function VehiclesTab({ fleet }: { fleet: ReturnType<typeof useFleet> }) {
  const navigate = useNavigate();
  const today = localToday();
  const alerts = [...pendingMaintenance(fleet.vehicles, fleet.records, today), ...upcomingExpirations(fleet.vehicles, fleet.records, today)];
  return (
    <div className="erp-card overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
            <tr>
              <th className="px-4 py-3">Placa</th>
              <th className="px-4 py-3">Veículo</th>
              <th className="px-4 py-3 text-right">Quilometragem</th>
              <th className="px-4 py-3">Motorista</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Pendências</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
            {fleet.vehicles.map((v) => {
              const mine = alerts.filter((a) => a.vehicle.id === v.id);
              const late = mine.filter((a) => a.overdue).length;
              return (
                <tr key={v.id} onClick={() => navigate(`/frotas/${v.id}`)} className="cursor-pointer hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3">
                    <Link to={`/frotas/${v.id}`} onClick={(e) => e.stopPropagation()} className="font-mono text-sm font-semibold text-brand-700 hover:underline dark:text-cyan-300">
                      {formatPlate(v.plate)}
                    </Link>
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-medium text-slate-900 dark:text-white">
                      {v.brand} {v.model}
                    </p>
                    <p className="text-xs text-slate-500">{v.year}</p>
                  </td>
                  <td className="px-4 py-3 text-right text-slate-700 dark:text-slate-200">{km(v.odometer)}</td>
                  <td className="px-4 py-3 text-slate-700 dark:text-slate-200">{v.driverName || '—'}</td>
                  <td className="px-4 py-3">
                    <VehicleStatusBadge status={v.status} />
                  </td>
                  <td className="px-4 py-3">
                    {mine.length === 0 ? (
                      <span className="text-xs text-slate-400">Em dia</span>
                    ) : (
                      <Badge variant={late ? 'danger' : 'warning'}>{late ? `${late} atrasada${late > 1 ? 's' : ''}` : `${mine.length} próxima${mine.length > 1 ? 's' : ''}`}</Badge>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RecordsTab({ fleet }: { fleet: ReturnType<typeof useFleet> }) {
  const [vehicleId, setVehicleId] = useState('');
  const [kind, setKind] = useState<RecordKind | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return fleet.records
      .filter((r) => !vehicleId || r.vehicleId === vehicleId)
      .filter((r) => !kind || r.kind === kind)
      .filter((r) => (!from || r.date >= from) && (!to || r.date <= to))
      .filter((r) => !term || `${r.description} ${r.provider} ${r.reference} ${r.notes}`.toLowerCase().includes(term));
  }, [fleet.records, vehicleId, kind, from, to, search]);

  const plateOf = new Map(fleet.vehicles.map((v) => [v.id, formatPlate(v.plate)]));
  const exportRows = () =>
    downloadExcel(
      `frota-lancamentos-${localToday()}`,
      ['Data', 'Placa', 'Tipo', 'Manutenção', 'Descrição', 'Fornecedor / órgão', 'Referência', 'Km', 'Litros', 'Valor (R$)', 'Situação', 'Vencimento'],
      rows.map((r: FleetRecord) => [
        r.date,
        plateOf.get(r.vehicleId) ?? '',
        KIND_LABEL[r.kind],
        r.maintenanceType === 'preventive' ? 'Preventiva' : r.maintenanceType === 'corrective' ? 'Corretiva' : '',
        r.description,
        r.provider,
        r.reference,
        r.odometer != null ? String(r.odometer) : '',
        r.liters,
        r.amount,
        r.status === 'pending' ? (r.kind === 'fine' ? 'A pagar' : 'Agendada') : 'Realizado',
        r.dueDate,
      ]),
    );

  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
        <select aria-label="Veículo" value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} className="erp-input">
          <option value="">Todos os veículos</option>
          {fleet.vehicles.map((v) => (
            <option key={v.id} value={v.id}>
              {formatPlate(v.plate)} — {v.model}
            </option>
          ))}
        </select>
        <select aria-label="Tipo" value={kind} onChange={(e) => setKind(e.target.value as RecordKind | '')} className="erp-input">
          <option value="">Todos os tipos</option>
          {Object.entries(KIND_LABEL).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <input type="date" aria-label="De" title="De" value={from} onChange={(e) => setFrom(e.target.value)} className="erp-input" />
        <input type="date" aria-label="Até" title="Até" value={to} onChange={(e) => setTo(e.target.value)} className="erp-input" />
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
          <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar..." className="erp-input pl-9" />
        </div>
        {fleet.can.export && <ExportButton onClick={exportRows} disabled={!rows.length} />}
      </div>
      <RecordsTable
        records={rows}
        vehicles={fleet.vehicles}
        showVehicle
        canEdit={fleet.can.update}
        canDelete={fleet.can.delete}
        onEdit={fleet.editRecord}
        onComplete={fleet.completeRecord}
        onDelete={fleet.deleteRecord}
      />
    </div>
  );
}
