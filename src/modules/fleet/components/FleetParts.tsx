import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CircleCheck, Pencil, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { EmptyState } from '@/components/feedback/EmptyState';
import { NumInput, parseDecimal } from '@/modules/quotes/components/NumInput';
import { Field, FormActions, dateBR } from '@/modules/financial/components/FinanceParts';
import { localToday } from '@/modules/inventory/services/inventoryService';
import type { Alert } from '@/modules/fleet/fleetMath';
import { formatPlate } from '@/modules/fleet/services/fleetService';
import {
  DOCUMENT_TYPES,
  KIND_LABEL,
  VEHICLE_STATUS_LABEL,
  type FleetRecord,
  type RecordDraft,
  type RecordKind,
  type Vehicle,
  type VehicleDraft,
  type VehicleStatus,
} from '@/modules/fleet/types';
import { formatCurrencyBRL } from '@/utils/formatters';

export const km = (n: number | null) => (n == null ? '—' : `${n.toLocaleString('pt-BR')} km`);
export const kmL = (n: number | null) => (n == null ? '—' : `${n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} km/L`);
export const perKm = (n: number | null) => (n == null ? '—' : `${n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 })}/km`);
/** "2026-12" → "dez/26" */
export const monthLabel = (ym: string) =>
  new Date(`${ym}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }).replace('. de ', '/').replace('.', '');

const STATUS_VARIANT: Record<VehicleStatus, 'success' | 'warning' | 'neutral'> = { active: 'success', maintenance: 'warning', inactive: 'neutral' };
export const VehicleStatusBadge = ({ status }: { status: VehicleStatus }) => <Badge variant={STATUS_VARIANT[status]}>{VEHICLE_STATUS_LABEL[status]}</Badge>;

export function RecordStatus({ record }: { record: FleetRecord }) {
  const today = localToday();
  if (record.status === 'pending') {
    const late = record.dueDate != null && record.dueDate < today;
    return <Badge variant={late ? 'danger' : 'warning'}>{record.kind === 'fine' ? (late ? 'Multa vencida' : 'A pagar') : late ? 'Atrasada' : 'Agendada'}</Badge>;
  }
  if ((record.kind === 'document' || record.kind === 'insurance') && record.dueDate) {
    return record.dueDate < today ? <Badge variant="danger">Vencido em {dateBR(record.dueDate)}</Badge> : <span className="text-xs text-slate-500">Válido até {dateBR(record.dueDate)}</span>;
  }
  return <span className="text-xs text-slate-500">{record.kind === 'fine' ? 'Paga' : 'Realizado'}</span>;
}

/* ---------- Veículo ---------- */

export function VehicleModal({ open, editing, pending, onClose, onSave }: { open: boolean; editing: Vehicle | null; pending: boolean; onClose: () => void; onSave: (d: VehicleDraft) => void }) {
  const blank: VehicleDraft = { plate: '', brand: '', model: '', year: '', odometer: 0, driverName: '', renavam: '', chassis: '', status: 'active', notes: '' };
  const [d, setD] = useState<VehicleDraft>(blank);
  useEffect(() => {
    if (open) setD(editing ? { ...editing, plate: formatPlate(editing.plate) } : blank);
  }, [open, editing]);
  const set = <K extends keyof VehicleDraft>(k: K, v: VehicleDraft[K]) => setD((x) => ({ ...x, [k]: v }));

  return (
    <Modal open={open} onClose={onClose} title={editing ? `Editar ${formatPlate(editing.plate)}` : 'Novo veículo'} maxWidthClass="max-w-2xl">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave(d);
        }}
        className="grid gap-4 sm:grid-cols-3"
      >
        <Field label="Placa *" htmlFor="vh-plate">
          <input id="vh-plate" value={d.plate} onChange={(e) => set('plate', e.target.value.toUpperCase())} placeholder="ABC1D23" className="erp-input font-mono uppercase" autoFocus />
        </Field>
        <Field label="Marca *" htmlFor="vh-brand">
          <input id="vh-brand" value={d.brand} onChange={(e) => set('brand', e.target.value)} className="erp-input" />
        </Field>
        <Field label="Modelo *" htmlFor="vh-model">
          <input id="vh-model" value={d.model} onChange={(e) => set('model', e.target.value)} className="erp-input" />
        </Field>
        <Field label="Ano *" htmlFor="vh-year">
          <input id="vh-year" value={d.year} onChange={(e) => set('year', e.target.value)} placeholder="2021/2022" className="erp-input" />
        </Field>
        <Field label="Quilometragem atual *" htmlFor="vh-odo">
          <NumInput id="vh-odo" value={d.odometer} onChange={(v) => set('odometer', v)} />
        </Field>
        <Field label="Status *" htmlFor="vh-status">
          <select id="vh-status" value={d.status} onChange={(e) => set('status', e.target.value as VehicleStatus)} className="erp-input">
            {Object.entries(VEHICLE_STATUS_LABEL).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Motorista responsável" htmlFor="vh-driver" className="sm:col-span-3">
          <input id="vh-driver" value={d.driverName} onChange={(e) => set('driverName', e.target.value)} className="erp-input" />
        </Field>
        <Field label="RENAVAM" htmlFor="vh-renavam">
          <input id="vh-renavam" inputMode="numeric" value={d.renavam} onChange={(e) => set('renavam', e.target.value)} className="erp-input" />
        </Field>
        <Field label="Chassi" htmlFor="vh-chassis" className="sm:col-span-2">
          <input id="vh-chassis" value={d.chassis} onChange={(e) => set('chassis', e.target.value.toUpperCase())} className="erp-input font-mono uppercase" />
        </Field>
        <Field label="Observações" htmlFor="vh-notes" className="sm:col-span-3">
          <textarea id="vh-notes" rows={2} value={d.notes} onChange={(e) => set('notes', e.target.value)} className="erp-input" />
        </Field>
        <div className="sm:col-span-3">
          <FormActions pending={pending} label="Salvar" onClose={onClose} />
        </div>
      </form>
    </Modal>
  );
}

/* ---------- Lançamento ---------- */

export const blankRecord = (vehicleId = '', kind: RecordKind = 'fuel'): RecordDraft => ({
  vehicleId,
  kind,
  date: localToday(),
  amount: 0,
  odometer: null,
  description: kind === 'fuel' ? 'Diesel S10' : '',
  provider: '',
  reference: '',
  liters: null,
  maintenanceType: kind === 'maintenance' ? 'preventive' : null,
  status: 'done',
  dueDate: null,
  dueKm: null,
  notes: '',
});

/** Campo numérico opcional: vazio = null; aceita vírgula decimal. */
function OptNum({ id, value, onChange }: { id: string; value: number | null; onChange: (v: number | null) => void }) {
  const [text, setText] = useState(value == null ? '' : value.toLocaleString('pt-BR', { maximumFractionDigits: 3, useGrouping: false }));
  return (
    <input
      id={id}
      inputMode="decimal"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = parseDecimal(e.target.value);
        onChange(e.target.value.trim() === '' ? null : Number.isFinite(n) ? n : value);
      }}
      className="erp-input text-right tabular-nums"
    />
  );
}

/** Formulário de lançamento; monta a cada abertura (draft != null). */
export function RecordModal(props: Omit<Parameters<typeof RecordForm>[0], 'draft'> & { draft: RecordDraft | null }) {
  return props.draft ? <RecordForm {...props} draft={props.draft} /> : null;
}

function RecordForm({
  draft: initial,
  editingId,
  vehicles,
  lockVehicle,
  pending,
  onClose,
  onSave,
}: {
  draft: RecordDraft;
  editingId?: string;
  vehicles: Vehicle[];
  lockVehicle?: boolean;
  pending: boolean;
  onClose: () => void;
  onSave: (d: RecordDraft) => void;
}) {
  const [d, setD] = useState<RecordDraft>(initial);
  const set = <K extends keyof RecordDraft>(k: K, v: RecordDraft[K]) => setD((x) => ({ ...x, [k]: v }));
  const k = d.kind;
  const pendingMaint = k === 'maintenance' && d.status === 'pending';
  const vehicle = vehicles.find((v) => v.id === d.vehicleId);

  const text = (label: string, key: 'description' | 'provider' | 'reference', opts: { list?: string; span?: boolean } = {}) => (
    <Field label={label} htmlFor={`rc-${key}`} className={opts.span ? 'sm:col-span-2' : ''}>
      <input id={`rc-${key}`} list={opts.list} value={d[key]} onChange={(e) => set(key, e.target.value)} className="erp-input" />
    </Field>
  );

  return (
    <Modal open onClose={onClose} title={editingId ? `Editar ${KIND_LABEL[k].toLowerCase()}` : 'Novo lançamento'} description={vehicle ? `${formatPlate(vehicle.plate)} · ${vehicle.model} · ${km(vehicle.odometer)}` : undefined} maxWidthClass="max-w-2xl">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave(d);
        }}
        key={k}
        className="grid gap-4 sm:grid-cols-2"
      >
        <Field label="Veículo *" htmlFor="rc-vehicle">
          <select id="rc-vehicle" value={d.vehicleId} disabled={lockVehicle} onChange={(e) => set('vehicleId', e.target.value)} className="erp-input">
            <option value="">Selecione...</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {formatPlate(v.plate)} — {v.brand} {v.model}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Tipo *" htmlFor="rc-kind">
          <select id="rc-kind" value={k} disabled={Boolean(editingId)} onChange={(e) => setD({ ...blankRecord(d.vehicleId, e.target.value as RecordKind), date: d.date })} className="erp-input">
            {Object.entries(KIND_LABEL).map(([key, l]) => (
              <option key={key} value={key}>
                {l}
              </option>
            ))}
          </select>
        </Field>

        {(k === 'maintenance' || k === 'fine') && (
          <Field label="Situação *" htmlFor="rc-status">
            <select id="rc-status" value={d.status} onChange={(e) => set('status', e.target.value as RecordDraft['status'])} className="erp-input">
              {k === 'maintenance' ? (
                <>
                  <option value="done">Realizada</option>
                  <option value="pending">Agendada (a fazer)</option>
                </>
              ) : (
                <>
                  <option value="pending">A pagar</option>
                  <option value="done">Paga</option>
                </>
              )}
            </select>
          </Field>
        )}
        {k === 'maintenance' && (
          <Field label="Manutenção *" htmlFor="rc-mtype">
            <select id="rc-mtype" value={d.maintenanceType ?? 'preventive'} onChange={(e) => set('maintenanceType', e.target.value as 'preventive' | 'corrective')} className="erp-input">
              <option value="preventive">Preventiva</option>
              <option value="corrective">Corretiva</option>
            </select>
          </Field>
        )}

        {k === 'fuel' && text('Combustível', 'description')}
        {k === 'maintenance' && text('Serviço *', 'description', { span: true })}
        {k === 'tire' && text('Serviço *', 'description', { span: true })}
        {k === 'toll' && text('Descrição', 'description')}
        {k === 'fine' && text('Infração *', 'description', { span: true })}
        {k === 'insurance' && text('Seguradora *', 'description')}
        {k === 'document' && (
          <>
            {text('Documento *', 'description', { list: 'rc-doc-types' })}
            <datalist id="rc-doc-types">
              {DOCUMENT_TYPES.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </>
        )}

        <Field label={k === 'insurance' ? 'Início da vigência *' : pendingMaint ? 'Data do agendamento *' : 'Data *'} htmlFor="rc-date">
          <input id="rc-date" type="date" value={d.date} onChange={(e) => set('date', e.target.value)} className="erp-input" />
        </Field>
        <Field label={pendingMaint ? 'Valor previsto (R$)' : k === 'document' ? 'Taxa paga (R$)' : k === 'insurance' ? 'Prêmio (R$)' : 'Valor (R$) *'} htmlFor="rc-amount">
          <NumInput id="rc-amount" value={d.amount} onChange={(v) => set('amount', v)} />
        </Field>

        {k === 'fuel' && (
          <Field label="Litros *" htmlFor="rc-liters">
            <OptNum id="rc-liters" value={d.liters} onChange={(v) => set('liters', v)} />
          </Field>
        )}
        {(k === 'fuel' || k === 'tire' || (k === 'maintenance' && !pendingMaint)) && (
          <Field label={`Km do veículo${k === 'fuel' ? ' *' : ''}`} htmlFor="rc-odo">
            <OptNum id="rc-odo" value={d.odometer} onChange={(v) => set('odometer', v)} />
          </Field>
        )}
        {pendingMaint && (
          <>
            <Field label="Fazer até (data)" htmlFor="rc-due">
              <input id="rc-due" type="date" value={d.dueDate ?? ''} onChange={(e) => set('dueDate', e.target.value || null)} className="erp-input" />
            </Field>
            <Field label="Ou até (km)" htmlFor="rc-duekm">
              <OptNum id="rc-duekm" value={d.dueKm} onChange={(v) => set('dueKm', v)} />
            </Field>
          </>
        )}
        {(k === 'insurance' || k === 'document' || k === 'fine') && (
          <Field label={k === 'fine' ? `Vencimento${d.status === 'pending' ? ' *' : ''}` : 'Vencimento *'} htmlFor="rc-due">
            <input id="rc-due" type="date" value={d.dueDate ?? ''} onChange={(e) => set('dueDate', e.target.value || null)} className="erp-input" />
          </Field>
        )}

        {k === 'fuel' && text('Posto', 'provider')}
        {k === 'maintenance' && text('Oficina', 'provider')}
        {k === 'tire' && (
          <>
            {text('Posição / eixo', 'reference')}
            {text('Fornecedor', 'provider')}
          </>
        )}
        {k === 'toll' && text('Operadora / praça', 'provider')}
        {k === 'fine' && (
          <>
            {text('Auto de infração (AIT)', 'reference')}
            {text('Órgão autuador', 'provider')}
          </>
        )}
        {k === 'insurance' && text('Nº da apólice', 'reference')}
        {k === 'document' && (
          <>
            {text('Número', 'reference')}
            {text('Órgão emissor', 'provider')}
          </>
        )}

        <Field label="Observações" htmlFor="rc-notes" className="sm:col-span-2">
          <textarea id="rc-notes" rows={2} value={d.notes} onChange={(e) => set('notes', e.target.value)} className="erp-input" />
        </Field>
        <div className="sm:col-span-2">
          <FormActions pending={pending} label="Salvar" onClose={onClose} />
        </div>
      </form>
    </Modal>
  );
}

/* ---------- Tabela de lançamentos (histórico) ---------- */

export function RecordsTable({
  records,
  vehicles,
  showVehicle,
  canEdit,
  canDelete,
  onEdit,
  onComplete,
  onDelete,
}: {
  records: FleetRecord[];
  vehicles: Vehicle[];
  showVehicle: boolean;
  canEdit: boolean;
  canDelete: boolean;
  onEdit: (r: FleetRecord) => void;
  /** Concluir manutenção agendada / pagar multa. */
  onComplete: (r: FleetRecord) => void;
  onDelete: (r: FleetRecord) => void;
}) {
  const byId = new Map(vehicles.map((v) => [v.id, v]));
  if (records.length === 0) return <EmptyState title="Nenhum lançamento" description="Ajuste os filtros ou registre um novo lançamento." />;
  return (
    <div className="erp-card overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
            <tr>
              <th className="px-4 py-3">Data</th>
              {showVehicle && <th className="px-4 py-3">Veículo</th>}
              <th className="px-4 py-3">Tipo</th>
              <th className="px-4 py-3">Descrição</th>
              <th className="px-4 py-3 text-right">Km</th>
              <th className="px-4 py-3 text-right">Valor</th>
              <th className="px-4 py-3">Situação</th>
              <th className="px-4 py-3 text-right">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
            {records.map((r) => {
              const v = byId.get(r.vehicleId);
              return (
                <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600 dark:text-slate-300">{dateBR(r.date)}</td>
                  {showVehicle && (
                    <td className="whitespace-nowrap px-4 py-3">
                      {v ? (
                        <Link to={`/frotas/${v.id}`} className="font-mono text-xs font-semibold text-brand-700 hover:underline dark:text-cyan-300">
                          {formatPlate(v.plate)}
                        </Link>
                      ) : (
                        '—'
                      )}
                    </td>
                  )}
                  <td className="whitespace-nowrap px-4 py-3 text-slate-700 dark:text-slate-200">
                    {KIND_LABEL[r.kind]}
                    {r.maintenanceType && <span className="block text-xs text-slate-500">{r.maintenanceType === 'preventive' ? 'Preventiva' : 'Corretiva'}</span>}
                  </td>
                  <td className="max-w-xs px-4 py-3">
                    <p className="truncate font-medium text-slate-900 dark:text-white">{r.description || KIND_LABEL[r.kind]}</p>
                    <p className="truncate text-xs text-slate-500">
                      {[r.provider, r.reference, r.liters ? `${r.liters.toLocaleString('pt-BR')} L` : '', r.status === 'pending' && r.dueKm != null ? `até ${km(r.dueKm)}` : '', r.status === 'pending' && r.dueDate && r.kind === 'maintenance' ? `até ${dateBR(r.dueDate)}` : '']
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right text-slate-600 dark:text-slate-300">{r.odometer != null ? r.odometer.toLocaleString('pt-BR') : '—'}</td>
                  <td className={`whitespace-nowrap px-4 py-3 text-right font-medium ${r.kind === 'maintenance' && r.status === 'pending' ? 'text-slate-400' : 'text-slate-900 dark:text-white'}`}>
                    {formatCurrencyBRL(r.amount)}
                  </td>
                  <td className="px-4 py-3">
                    <RecordStatus record={r} />
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      {r.status === 'pending' && canEdit && (
                        <button type="button" onClick={() => onComplete(r)} className="rounded-lg px-2 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-950/40">
                          <CircleCheck className="mr-1 inline h-3.5 w-3.5" />
                          {r.kind === 'fine' ? 'Pagar' : 'Concluir'}
                        </button>
                      )}
                      {canEdit && (
                        <button type="button" title="Editar" aria-label="Editar" onClick={() => onEdit(r)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200">
                          <Pencil className="h-4 w-4" />
                        </button>
                      )}
                      {canDelete && (
                        <button type="button" title="Excluir" aria-label="Excluir" onClick={() => onDelete(r)} className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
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

/** Lista de manutenções pendentes ou vencimentos, com link para o veículo. */
export function AlertList({ alerts, empty, showVehicle = true }: { alerts: Alert[]; empty: string; showVehicle?: boolean }) {
  if (alerts.length === 0) return <p className="py-6 text-center text-sm text-slate-500">{empty}</p>;
  return (
    <ul className="divide-y divide-slate-100 dark:divide-slate-800">
      {alerts.map((a) => (
        <li key={a.record.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
          <div className="min-w-0">
            <p className="truncate font-medium text-slate-900 dark:text-white">
              {showVehicle && (
                <Link to={`/frotas/${a.vehicle.id}`} className="mr-2 font-mono text-xs font-semibold text-brand-700 hover:underline dark:text-cyan-300">
                  {formatPlate(a.vehicle.plate)}
                </Link>
              )}
              {a.record.description || KIND_LABEL[a.record.kind]}
            </p>
            <p className="truncate text-xs text-slate-500">
              {KIND_LABEL[a.record.kind]}
              {a.record.reference && ` · ${a.record.reference}`}
            </p>
          </div>
          <Badge variant={a.overdue ? 'danger' : 'warning'}>{a.when}</Badge>
        </li>
      ))}
    </ul>
  );
}
