import { DEMO_ENABLED } from '@/lib/demoAuth';
import { db, must, profileNames, type Row } from '@/lib/db';
import { localToday } from '@/modules/inventory/services/inventoryService';
import { KIND_LABEL, type FleetRecord, type RecordDraft, type Vehicle, type VehicleDraft } from '@/modules/fleet/types';

/**
 * Modo demonstração: veículos e lançamentos no localStorage. Conectado: tabelas da migração
 * 0009_fleet.sql (o hodômetro do veículo sobe pelo trigger fleet_records_apply).
 */

interface Store {
  vehicles: Vehicle[];
  records: FleetRecord[];
}

const storageKey = (companyId: string) => `elevatruck-demo-fleet:${companyId}`;
const uid = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const normalizePlate = (p: string) => p.toUpperCase().replace(/[^A-Z0-9]/g, '');
/** Placa antiga (ABC1234) ou Mercosul (ABC1D23). */
export const isValidPlate = (p: string) => /^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(normalizePlate(p));
/** Chassi (VIN): 17 letras e números; vazio é permitido onde o campo é opcional. */
export const normalizeChassis = normalizePlate;
export const isValidChassis = (c: string) => normalizeChassis(c).length === 17;
export const formatPlate = (p: string) => {
  const n = normalizePlate(p);
  return /^[A-Z]{3}\d{4}$/.test(n) ? `${n.slice(0, 3)}-${n.slice(3)}` : n;
};

function load(companyId: string): Store {
  const raw = localStorage.getItem(storageKey(companyId));
  if (raw) return JSON.parse(raw) as Store;
  // Dados de exemplo só no modo demonstração; conectado ao banco começa vazio.
  const seeded = DEMO_ENABLED ? seed() : { vehicles: [], records: [] };
  persist(companyId, seeded);
  return seeded;
}

function persist(companyId: string, store: Store) {
  localStorage.setItem(storageKey(companyId), JSON.stringify(store));
}

/** O hodômetro do veículo acompanha o maior km lançado. */
function bumpOdometer(store: Store, vehicleId: string, odometer: number | null) {
  const v = store.vehicles.find((x) => x.id === vehicleId);
  if (v && odometer != null && odometer > v.odometer) Object.assign(v, { odometer, updatedAt: nowIso() });
}

/* ---------- Validação (o banco repete estas regras via CHECK) ---------- */

function cleanVehicle(d: VehicleDraft): VehicleDraft {
  return {
    ...d,
    plate: normalizePlate(d.plate),
    brand: d.brand.trim(),
    model: d.model.trim(),
    year: d.year.trim(),
    driverName: d.driverName.trim(),
    renavam: d.renavam.replace(/\D/g, ''),
    chassis: d.chassis.toUpperCase().replace(/\s/g, ''),
    notes: d.notes.trim(),
    odometer: Math.round(Number(d.odometer)),
  };
}

function validateVehicle(d: VehicleDraft) {
  if (!isValidPlate(d.plate)) throw new Error('Placa inválida. Use o formato ABC1234 ou ABC1D23.');
  if (!d.brand || !d.model) throw new Error('Informe marca e modelo.');
  if (!/^\d{4}(\/\d{4})?$/.test(d.year)) throw new Error('Ano no formato 2022 ou 2021/2022.');
  if (!(d.odometer >= 0)) throw new Error('Quilometragem inválida.');
  if (d.renavam && d.renavam.length !== 11) throw new Error('O RENAVAM tem 11 dígitos.');
  if (d.chassis && d.chassis.length !== 17) throw new Error('O chassi tem 17 caracteres.');
}

function cleanRecord(d: RecordDraft): RecordDraft {
  const num = (v: number | null) => (v == null || Number.isNaN(Number(v)) ? null : Number(v));
  const kind = d.kind;
  return {
    ...d,
    amount: round2(Number(d.amount) || 0),
    odometer: num(d.odometer) == null ? null : Math.round(num(d.odometer)!),
    description: d.description.trim(),
    provider: d.provider.trim(),
    reference: d.reference.trim(),
    notes: d.notes.trim(),
    liters: kind === 'fuel' ? num(d.liters) : null,
    maintenanceType: kind === 'maintenance' ? d.maintenanceType : null,
    // Só manutenção (agendada) e multa (a pagar) ficam pendentes.
    status: kind === 'maintenance' || kind === 'fine' ? d.status : 'done',
    dueDate: ['maintenance', 'fine', 'insurance', 'document'].includes(kind) ? d.dueDate || null : null,
    dueKm: kind === 'maintenance' && d.status === 'pending' ? num(d.dueKm) : null,
  };
}

function validateRecord(d: RecordDraft) {
  const label = KIND_LABEL[d.kind];
  if (!d.vehicleId) throw new Error('Selecione o veículo.');
  if (!d.date) throw new Error('Informe a data.');
  if (d.date > localToday() && d.status === 'done') throw new Error('A data não pode ser futura para um lançamento já realizado.');
  if (d.amount < 0) throw new Error('O valor não pode ser negativo.');
  if (d.odometer != null && d.odometer < 0) throw new Error('Quilometragem inválida.');
  if (d.kind === 'fuel') {
    if (d.odometer == null) throw new Error('Informe o km do veículo no abastecimento (é ele que calcula o consumo).');
    if (!((d.liters ?? 0) > 0)) throw new Error('Informe os litros abastecidos.');
    if (!(d.amount > 0)) throw new Error('Informe o valor do abastecimento.');
  }
  if (d.kind === 'maintenance') {
    if (!d.maintenanceType) throw new Error('Escolha manutenção preventiva ou corretiva.');
    if (!d.description) throw new Error('Descreva o serviço.');
    if (d.status === 'pending' && !d.dueDate && d.dueKm == null) throw new Error('Informe a data ou o km previsto da manutenção.');
  }
  if ((d.kind === 'document' || d.kind === 'insurance') && !d.dueDate) throw new Error(`Informe o vencimento (${label}).`);
  if ((d.kind === 'document' || d.kind === 'insurance') && !d.description) throw new Error(d.kind === 'document' ? 'Informe o tipo de documento.' : 'Informe a seguradora.');
  if (d.kind === 'fine' && !d.description) throw new Error('Descreva a infração.');
  if (d.kind === 'fine' && d.status === 'pending' && !d.dueDate) throw new Error('Informe o vencimento da multa.');
  if (d.kind === 'tire' && !d.description) throw new Error('Descreva o serviço de pneu.');
}

/* ---------- API ---------- */

const localFleet = {
  async listVehicles(companyId: string): Promise<Vehicle[]> {
    return [...load(companyId).vehicles].sort((a, b) => a.plate.localeCompare(b.plate));
  },

  async saveVehicle(companyId: string, raw: VehicleDraft, id?: string): Promise<Vehicle> {
    const d = cleanVehicle(raw);
    validateVehicle(d);
    const store = load(companyId);
    if (store.vehicles.some((v) => v.plate === d.plate && v.id !== id)) throw new Error(`A placa ${formatPlate(d.plate)} já está cadastrada.`);
    const now = nowIso();
    if (!id) {
      const v: Vehicle = { ...d, id: uid(), createdAt: now, updatedAt: now };
      store.vehicles.push(v);
      persist(companyId, store);
      return v;
    }
    const v = store.vehicles.find((x) => x.id === id);
    if (!v) throw new Error('Veículo não encontrado.');
    Object.assign(v, d, { updatedAt: now });
    persist(companyId, store);
    return v;
  },

  async listRecords(companyId: string, vehicleId?: string): Promise<FleetRecord[]> {
    return load(companyId)
      .records.filter((r) => !vehicleId || r.vehicleId === vehicleId)
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  },

  async saveRecord(companyId: string, raw: RecordDraft, userName: string, id?: string): Promise<FleetRecord> {
    const d = cleanRecord(raw);
    validateRecord(d);
    const store = load(companyId);
    if (!store.vehicles.some((v) => v.id === d.vehicleId)) throw new Error('Veículo não encontrado.');
    let rec: FleetRecord;
    if (id) {
      rec = store.records.find((x) => x.id === id)!;
      if (!rec) throw new Error('Lançamento não encontrado.');
      Object.assign(rec, d);
    } else {
      rec = { ...d, id: uid(), createdAt: nowIso(), createdBy: userName };
      store.records.push(rec);
    }
    bumpOdometer(store, d.vehicleId, d.odometer);
    persist(companyId, store);
    return rec;
  },

  async deleteRecord(companyId: string, id: string): Promise<void> {
    const store = load(companyId);
    store.records = store.records.filter((r) => r.id !== id);
    persist(companyId, store);
  },
};

/* ---------- Banco (Supabase) ---------- */

const toVehicle = (r: Row): Vehicle => ({
  id: r.id, plate: r.plate, brand: r.brand, model: r.model, year: r.year, odometer: r.odometer, driverName: r.driver_name,
  renavam: r.renavam, chassis: r.chassis, status: r.status, notes: r.notes, createdAt: r.created_at, updatedAt: r.updated_at,
});
const toRecord = (r: Row, names: Map<string, string>): FleetRecord => ({
  id: r.id, vehicleId: r.vehicle_id, kind: r.kind, date: r.date, amount: Number(r.amount), odometer: r.odometer,
  description: r.description, provider: r.provider, reference: r.reference, liters: r.liters === null ? null : Number(r.liters),
  maintenanceType: r.maintenance_type, status: r.status, dueDate: r.due_date, dueKm: r.due_km, notes: r.notes,
  createdAt: r.created_at, createdBy: names.get(r.created_by) ?? 'Usuário',
});

const dbFleet: typeof localFleet = {
  async listVehicles(companyId) {
    return (await must(db.from('vehicles').select('*').eq('company_id', companyId).order('plate'))).map(toVehicle);
  },

  async saveVehicle(companyId, raw, id) {
    const d = cleanVehicle(raw);
    validateVehicle(d);
    const row = {
      plate: d.plate, brand: d.brand, model: d.model, year: d.year, odometer: d.odometer, driver_name: d.driverName,
      renavam: d.renavam, chassis: d.chassis, status: d.status, notes: d.notes,
    };
    const q = id ? db.from('vehicles').update(row).eq('id', id).eq('company_id', companyId) : db.from('vehicles').insert({ ...row, company_id: companyId });
    try {
      return toVehicle(await must<Row>(q.select().single()));
    } catch (e) {
      if (e instanceof Error && /uq_vehicles_company_plate/.test(e.message)) throw new Error(`A placa ${formatPlate(d.plate)} já está cadastrada.`);
      throw e;
    }
  },

  async listRecords(companyId, vehicleId) {
    let q = db.from('fleet_records').select('*').eq('company_id', companyId);
    if (vehicleId) q = q.eq('vehicle_id', vehicleId);
    const rows = await must(q.order('date', { ascending: false }).order('created_at', { ascending: false }));
    const names = await profileNames(rows.map((r) => r.created_by));
    return rows.map((r) => toRecord(r, names));
  },

  async saveRecord(companyId, raw, _userName, id) {
    const d = cleanRecord(raw);
    validateRecord(d);
    const row = {
      vehicle_id: d.vehicleId, kind: d.kind, date: d.date, amount: d.amount, odometer: d.odometer, description: d.description,
      provider: d.provider, reference: d.reference, liters: d.liters, maintenance_type: d.maintenanceType, status: d.status,
      due_date: d.dueDate, due_km: d.dueKm, notes: d.notes,
    };
    const q = id ? db.from('fleet_records').update(row).eq('id', id).eq('company_id', companyId) : db.from('fleet_records').insert({ ...row, company_id: companyId });
    const r = await must<Row>(q.select().single());
    return toRecord(r, await profileNames([r.created_by]));
  },

  async deleteRecord(companyId, id) {
    await must(db.from('fleet_records').delete().eq('id', id).eq('company_id', companyId));
  },
};

export const fleetService: typeof localFleet = DEMO_ENABLED ? localFleet : dbFleet;

/* ---------- Dados de exemplo (modo demo) ---------- */

function seed(): Store {
  const today = localToday();
  const day = (offset: number) => {
    const d = new Date(`${today}T12:00:00`);
    d.setDate(d.getDate() + offset);
    return d.toLocaleDateString('sv-SE');
  };
  const now = nowIso();
  const vehicle = (plate: string, brand: string, model: string, year: string, odometer: number, driverName: string, status: Vehicle['status'] = 'active'): Vehicle => ({
    id: uid(), plate, brand, model, year, odometer, driverName, renavam: '', chassis: '', status, notes: '', createdAt: now, updatedAt: now,
  });
  const fleet = [
    vehicle('RTA4B21', 'Scania', 'R 450 6x2', '2021/2022', 0, 'Marcos Almeida'),
    vehicle('QWE7C88', 'Volvo', 'FH 540 6x4', '2020/2020', 0, 'José Ribeiro'),
    vehicle('MKT3012', 'Mercedes-Benz', 'Atego 2430', '2018/2019', 0, 'Paulo Henrique', 'maintenance'),
    vehicle('SHG2E45', 'Volkswagen', 'Delivery 11.180', '2023/2023', 0, 'Ana Costa'),
  ];
  const records: FleetRecord[] = [];
  const add = (v: Vehicle, p: Partial<FleetRecord> & Pick<FleetRecord, 'kind' | 'date' | 'amount'>) =>
    records.push({ id: uid(), vehicleId: v.id, odometer: null, description: '', provider: '', reference: '', liters: null, maintenanceType: null, status: 'done', dueDate: null, dueKm: null, notes: '', createdAt: now, createdBy: 'Sistema (exemplo)', ...p });

  // Abastecimentos a cada ~9 dias nos últimos 6 meses; consumo e km/dia diferentes por veículo.
  const profiles = [
    { start: 182_000, kmDay: 420, kmL: 2.6, tank: 520 },
    { start: 241_500, kmDay: 480, kmL: 2.3, tank: 600 },
    { start: 318_200, kmDay: 260, kmL: 3.4, tank: 240 },
    { start: 41_300, kmDay: 180, kmL: 6.1, tank: 150 },
  ];
  fleet.forEach((v, i) => {
    const p = profiles[i];
    let odo = p.start;
    for (let d = -180; d <= -2; d += 9) {
      const km = p.kmDay * 9 * (0.85 + ((d * 7 + i * 13) % 30) / 100);
      odo += Math.round(km);
      const liters = round2(km / p.kmL);
      add(v, { kind: 'fuel', date: day(d), odometer: odo, liters, amount: round2(liters * 6.19), description: 'Diesel S10', provider: i % 2 ? 'Posto Graal BR-116' : 'Posto Ipiranga Rodoanel' });
      if (d % 27 === 0) add(v, { kind: 'toll', date: day(d), amount: round2(180 + i * 45), description: 'Pedágios da viagem', provider: 'Sem Parar' });
    }
    v.odometer = odo;
  });
  const [a, b, c, d] = fleet;

  add(a, { kind: 'maintenance', maintenanceType: 'preventive', date: day(-120), odometer: a.odometer - 38_000, amount: 2_850, description: 'Troca de óleo e filtros', provider: 'Oficina Diesel Center' });
  add(a, { kind: 'maintenance', maintenanceType: 'preventive', status: 'pending', date: day(-120), dueKm: a.odometer - 300, amount: 2_900, description: 'Troca de óleo e filtros (próxima)', provider: 'Oficina Diesel Center' });
  add(b, { kind: 'maintenance', maintenanceType: 'corrective', date: day(-64), odometer: b.odometer - 26_000, amount: 6_420, description: 'Troca de embreagem', provider: 'Volvo Truck Center' });
  add(b, { kind: 'maintenance', maintenanceType: 'preventive', status: 'pending', date: day(-10), dueDate: day(9), amount: 1_600, description: 'Revisão do sistema de freios', provider: 'Volvo Truck Center' });
  add(c, { kind: 'maintenance', maintenanceType: 'corrective', date: day(-3), odometer: c.odometer, amount: 4_180, description: 'Reparo na bomba injetora', provider: 'Bosch Diesel Service', notes: 'Veículo parado aguardando peça' });
  add(d, { kind: 'maintenance', maintenanceType: 'preventive', status: 'pending', date: day(-30), dueDate: day(48), dueKm: d.odometer + 4_000, amount: 900, description: 'Revisão 50.000 km', provider: 'Concessionária VW' });

  add(a, { kind: 'tire', date: day(-95), odometer: a.odometer - 30_000, amount: 7_960, description: '4 pneus novos 295/80 R22.5', reference: 'Eixo de tração', provider: 'Pneus Rodovia' });
  add(b, { kind: 'tire', date: day(-40), amount: 1_480, description: 'Recapagem de 2 pneus', reference: 'Eixo traseiro', provider: 'Recap Sul' });

  add(b, { kind: 'fine', status: 'pending', date: day(-18), dueDate: day(6), amount: 195.23, description: 'Excesso de velocidade até 20%', reference: 'AIT T123456789', provider: 'PRF' });
  add(c, { kind: 'fine', date: day(-70), amount: 293.47, description: 'Estacionar em local proibido', reference: 'AIT E998877', provider: 'DETRAN-SP' });

  fleet.forEach((v, i) => {
    add(v, { kind: 'insurance', date: day(-345 + i * 40), dueDate: day(20 + i * 40), amount: [14_800, 16_200, 9_900, 6_300][i], description: ['Porto Seguro', 'Tokio Marine', 'Porto Seguro', 'HDI'][i], reference: `APL-${2026_00 + i}` });
    add(v, { kind: 'document', date: day(-200), dueDate: day(i === 2 ? -4 : 160 + i * 20), amount: [312, 312, 298, 289][i], description: 'CRLV / Licenciamento', provider: 'DETRAN' });
  });
  add(d, { kind: 'document', date: day(-300), dueDate: day(14), amount: 0, description: 'Cronotacógrafo', reference: 'Aferição INMETRO' });

  return { vehicles: fleet, records };
}
