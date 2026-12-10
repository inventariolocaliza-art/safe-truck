/* Teste dos indicadores de frota. Rodar: node src/modules/fleet/fleetMath.check.ts */
import assert from 'node:assert/strict';
import { avgConsumption, fleetConsumption, kmDriven, maintenanceDueSoon, monthlyCosts, pendingMaintenance, upcomingExpirations, vehicleStats } from './fleetMath.ts';
import type { FleetRecord, Vehicle } from './types.ts';

const today = '2026-12-10';
const v = (id: string, odometer: number, status: Vehicle['status'] = 'active') => ({ id, plate: id, odometer, status }) as Vehicle;
let n = 0;
const r = (p: Partial<FleetRecord>): FleetRecord =>
  ({ id: `r${++n}`, vehicleId: 'A', kind: 'toll', date: today, amount: 0, odometer: null, description: '', provider: '', reference: '', liters: null, maintenanceType: null, status: 'done', dueDate: null, dueKm: null, notes: '', createdAt: '', createdBy: '', ...p }) as FleetRecord;

// Consumo: 1000 → 1600 km com 200 L abastecidos depois do 1º = 3 km/L (os 150 L do 1º não contam)
const fuel = [
  r({ kind: 'fuel', odometer: 1300, liters: 100, amount: 600 }),
  r({ kind: 'fuel', odometer: 1000, liters: 150, amount: 900 }),
  r({ kind: 'fuel', odometer: 1600, liters: 100, amount: 600 }),
];
assert.equal(avgConsumption(fuel), 3);
assert.equal(avgConsumption(fuel.slice(0, 1)), null);
assert.equal(kmDriven([...fuel, r({ odometer: null })]), 600);
// Frota: (600 km + 100 km) / (200 L + 50 L) = 2,8 — não a média de 3 e 2
assert.equal(fleetConsumption([fuel, [r({ kind: 'fuel', odometer: 0, liters: 10 }), r({ kind: 'fuel', odometer: 100, liters: 50 })]]), 2.8);

// Custo por km: (900+600+600+300) / 600 km = 4
assert.deepEqual(vehicleStats([...fuel, r({ amount: 300 }), r({ kind: 'maintenance', status: 'pending', amount: 999 })]), { cost: 2400, km: 600, costPerKm: 4, consumption: 3 });
assert.equal(vehicleStats([r({ amount: 50 })]).costPerKm, null);

// Meses vazios aparecem com zero; fora da janela não entra
assert.deepEqual(monthlyCosts([r({ date: '2026-12-01', amount: 10 }), r({ date: '2026-10-05', amount: 5 }), r({ date: '2025-01-01', amount: 99 })], today, 3), [
  { month: '2026-10', value: 5 },
  { month: '2026-11', value: 0 },
  { month: '2026-12', value: 10 },
]);

// Manutenção: atrasada por km, por data, próxima; feita e veículo inativo não entram
const vehicles = [v('A', 50_000), v('B', 10_000), v('C', 0, 'inactive')];
const pm = pendingMaintenance(
  vehicles,
  [
    r({ kind: 'maintenance', status: 'pending', dueKm: 49_800 }),
    r({ kind: 'maintenance', status: 'pending', vehicleId: 'B', dueDate: '2026-12-08' }),
    r({ kind: 'maintenance', status: 'pending', vehicleId: 'B', dueDate: '2027-02-01' }),
    r({ kind: 'maintenance', status: 'done', dueDate: '2026-01-01' }),
    r({ kind: 'maintenance', status: 'pending', vehicleId: 'C', dueDate: '2026-01-01' }),
  ],
  today,
);
assert.equal(pm.length, 3);
assert.deepEqual(pm.map((a) => a.overdue), [true, true, false]);
assert.equal(pm.find((a) => a.record.dueKm)!.when, 'passou 200 km');
assert.equal(pm[2].when, 'vence em 53 dias');
assert.equal(maintenanceDueSoon(pm[2]), false);

// Vencimentos: só o documento mais recente de cada tipo conta (renovado não alerta)
const ex = upcomingExpirations(
  vehicles,
  [
    r({ kind: 'document', description: 'IPVA', dueDate: '2026-01-31' }),
    r({ kind: 'document', description: 'ipva ', dueDate: '2027-01-31' }), // renovado
    r({ kind: 'document', description: 'CRLV / Licenciamento', dueDate: '2026-12-20' }),
    r({ kind: 'insurance', description: 'Porto Seguro', dueDate: '2026-12-05' }),
    r({ kind: 'fine', status: 'pending', dueDate: '2026-12-11' }),
    r({ kind: 'fine', status: 'done', dueDate: '2026-12-11' }),
  ],
  today,
);
assert.deepEqual(ex.map((a) => [a.record.description || a.record.kind, a.when]), [
  ['Porto Seguro', 'venceu há 5 dias'],
  ['fine', 'vence em 1 dia'],
  ['CRLV / Licenciamento', 'vence em 10 dias'],
]);

console.log('fleetMath: todos os testes passaram');
