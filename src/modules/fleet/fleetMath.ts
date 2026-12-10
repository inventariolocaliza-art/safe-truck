import type { FleetRecord, Vehicle } from './types.ts';

/* Indicadores de frota, puros (sem React nem storage). Datas AAAA-MM-DD. Teste: fleetMath.check.ts */

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const EXPIRY_WINDOW_DAYS = 30;
const MAINT_WINDOW_DAYS = 15;
const MAINT_WINDOW_KM = 1000;

export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
}

type Odo = Pick<FleetRecord, 'odometer'>;

/** Gasto já realizado: manutenção agendada (pendente) ainda não custou nada; multa a pagar já é dívida. */
export const isCost = (r: Pick<FleetRecord, 'kind' | 'status'>) => !(r.kind === 'maintenance' && r.status === 'pending');

/** Km rodados = maior − menor hodômetro registrado. */
export function kmDriven(records: Odo[]) {
  const odos = records.map((r) => r.odometer).filter((o): o is number => o != null);
  return odos.length < 2 ? 0 : Math.max(...odos) - Math.min(...odos);
}

/**
 * Consumo médio (km/L): km entre o primeiro e o último abastecimento ÷ litros abastecidos depois do
 * primeiro (o litro do primeiro abastecimento foi gasto antes do período medido).
 */
export function avgConsumption(fuel: Pick<FleetRecord, 'odometer' | 'liters'>[]): number | null {
  const { km, liters } = fuelBase(fuel);
  return km > 0 && liters > 0 ? round2(km / liters) : null;
}

function fuelBase(fuel: Pick<FleetRecord, 'odometer' | 'liters'>[]) {
  const fills = fuel.filter((f) => f.odometer != null && (f.liters ?? 0) > 0).sort((a, b) => a.odometer! - b.odometer!);
  if (fills.length < 2) return { km: 0, liters: 0 };
  return { km: fills[fills.length - 1].odometer! - fills[0].odometer!, liters: fills.slice(1).reduce((s, f) => s + f.liters!, 0) };
}

/** Consumo da frota: soma os km e os litros de cada veículo (média de médias distorceria). */
export function fleetConsumption(recordsByVehicle: Pick<FleetRecord, 'kind' | 'odometer' | 'liters'>[][]): number | null {
  let km = 0;
  let liters = 0;
  for (const recs of recordsByVehicle) {
    const b = fuelBase(recs.filter((r) => r.kind === 'fuel'));
    km += b.km;
    liters += b.liters;
  }
  return km > 0 && liters > 0 ? round2(km / liters) : null;
}

export interface VehicleStats {
  cost: number;
  km: number;
  costPerKm: number | null;
  consumption: number | null;
}

export function vehicleStats(records: FleetRecord[]): VehicleStats {
  const cost = round2(records.filter(isCost).reduce((s, r) => s + r.amount, 0));
  const km = kmDriven(records);
  return { cost, km, costPerKm: km > 0 ? round2(cost / km) : null, consumption: avgConsumption(records.filter((r) => r.kind === 'fuel')) };
}

/** Gasto por mês (AAAA-MM) dos últimos `months` meses até `today`, inclusive os sem gasto. */
export function monthlyCosts(records: Pick<FleetRecord, 'date' | 'amount' | 'kind' | 'status'>[], today: string, months: number) {
  const [y, m] = today.split('-').map(Number);
  const keys = Array.from({ length: months }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (months - 1 - i), 1));
    return d.toISOString().slice(0, 7);
  });
  const sums = new Map(keys.map((k) => [k, 0]));
  for (const r of records.filter(isCost)) {
    const k = r.date.slice(0, 7);
    if (sums.has(k)) sums.set(k, sums.get(k)! + r.amount);
  }
  return keys.map((month) => ({ month, value: round2(sums.get(month)!) }));
}

export interface Alert {
  record: FleetRecord;
  vehicle: Vehicle;
  overdue: boolean;
  /** Texto curto: "vence em 5 dias", "venceu há 2 dias", "faltam 300 km"… */
  when: string;
  /** Para ordenar: dias até o vencimento (negativo = atrasado). */
  sortKey: number;
}

const whenText = (days: number) =>
  days < 0 ? `venceu há ${-days} ${-days === 1 ? 'dia' : 'dias'}` : days === 0 ? 'vence hoje' : `vence em ${days} ${days === 1 ? 'dia' : 'dias'}`;

/** Manutenções agendadas e não feitas: atrasadas (data ou km passados) e próximas. */
export function pendingMaintenance(vehicles: Vehicle[], records: FleetRecord[], today: string): Alert[] {
  const byId = new Map(vehicles.map((v) => [v.id, v]));
  const out: Alert[] = [];
  for (const r of records) {
    const vehicle = byId.get(r.vehicleId);
    if (r.kind !== 'maintenance' || r.status !== 'pending' || !vehicle || vehicle.status === 'inactive') continue;
    const days = r.dueDate ? daysBetween(today, r.dueDate) : null;
    const kmLeft = r.dueKm != null ? r.dueKm - vehicle.odometer : null;
    const overdue = (days != null && days < 0) || (kmLeft != null && kmLeft <= 0);
    const parts = [days != null ? whenText(days) : '', kmLeft != null ? (kmLeft <= 0 ? `passou ${-kmLeft} km` : `faltam ${kmLeft} km`) : ''].filter(Boolean);
    out.push({ record: r, vehicle, overdue, when: parts.join(' · ') || 'sem data', sortKey: Math.min(days ?? Infinity, kmLeft != null ? kmLeft / 100 : Infinity) });
  }
  return out.sort((a, b) => a.sortKey - b.sortKey);
}

/** Pede atenção: atrasada, ou vence em até 15 dias / 1000 km. */
export const maintenanceDueSoon = (a: Alert) =>
  a.overdue || a.sortKey <= MAINT_WINDOW_DAYS || (a.record.dueKm != null && a.record.dueKm - a.vehicle.odometer <= MAINT_WINDOW_KM);

/**
 * Vencimentos nos próximos 30 dias (ou já vencidos): documentos e seguros — só o mais recente de cada
 * tipo por veículo, pois renovar lança um novo — e multas a pagar.
 */
export function upcomingExpirations(vehicles: Vehicle[], records: FleetRecord[], today: string): Alert[] {
  const byId = new Map(vehicles.map((v) => [v.id, v]));
  const latest = new Map<string, FleetRecord>();
  const fines: FleetRecord[] = [];
  for (const r of records) {
    if (!r.dueDate) continue;
    if (r.kind === 'fine' && r.status === 'pending') fines.push(r);
    if (r.kind !== 'document' && r.kind !== 'insurance') continue;
    const key = `${r.vehicleId}|${r.kind}|${r.description.trim().toLowerCase()}`;
    if (!latest.has(key) || latest.get(key)!.dueDate! < r.dueDate) latest.set(key, r);
  }
  const out: Alert[] = [];
  for (const r of [...latest.values(), ...fines]) {
    const vehicle = byId.get(r.vehicleId);
    if (!vehicle || vehicle.status === 'inactive') continue;
    const days = daysBetween(today, r.dueDate!);
    if (days <= EXPIRY_WINDOW_DAYS) out.push({ record: r, vehicle, overdue: days < 0, when: whenText(days), sortKey: days });
  }
  return out.sort((a, b) => a.sortKey - b.sortKey);
}
