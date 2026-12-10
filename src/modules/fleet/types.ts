export type VehicleStatus = 'active' | 'maintenance' | 'inactive';

export interface Vehicle {
  id: string;
  plate: string;
  brand: string;
  model: string;
  /** Ano de fabricação/modelo, ex.: "2021/2022". */
  year: string;
  /** Hodômetro atual (km); sobe sozinho com lançamentos de km maior. */
  odometer: number;
  driverName: string;
  renavam: string;
  chassis: string;
  status: VehicleStatus;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export type VehicleDraft = Pick<Vehicle, 'plate' | 'brand' | 'model' | 'year' | 'odometer' | 'driverName' | 'renavam' | 'chassis' | 'status' | 'notes'>;

export type RecordKind = 'fuel' | 'maintenance' | 'tire' | 'toll' | 'fine' | 'insurance' | 'document';

/**
 * Lançamento operacional de um veículo. Um só formato para todos os tipos; os campos opcionais valem
 * conforme o tipo (litros no abastecimento, vencimento em documento/seguro/multa/manutenção agendada).
 */
export interface FleetRecord {
  id: string;
  vehicleId: string;
  kind: RecordKind;
  /** AAAA-MM-DD — data do gasto/serviço. */
  date: string;
  amount: number;
  /** Km do veículo no lançamento (obrigatório no abastecimento). */
  odometer: number | null;
  /** O que foi feito; em documento é o tipo (CRLV, IPVA…), em seguro a seguradora. */
  description: string;
  /** Posto, oficina, seguradora, órgão autuador… */
  provider: string;
  /** Nº da apólice, do documento, do auto de infração ou posição do pneu. */
  reference: string;
  liters: number | null;
  maintenanceType: 'preventive' | 'corrective' | null;
  /** 'pending' = manutenção agendada ainda não feita, ou multa a pagar. */
  status: 'done' | 'pending';
  /** AAAA-MM-DD — vencimento do documento/seguro/multa ou data agendada da manutenção. */
  dueDate: string | null;
  /** Km previsto da manutenção preventiva. */
  dueKm: number | null;
  notes: string;
  createdAt: string;
  createdBy: string;
}

export type RecordDraft = Omit<FleetRecord, 'id' | 'createdAt' | 'createdBy'>;

export const VEHICLE_STATUS_LABEL: Record<VehicleStatus, string> = {
  active: 'Em operação',
  maintenance: 'Em manutenção',
  inactive: 'Inativo',
};

export const KIND_LABEL: Record<RecordKind, string> = {
  fuel: 'Abastecimento',
  maintenance: 'Manutenção',
  tire: 'Pneus',
  toll: 'Pedágio',
  fine: 'Multa',
  insurance: 'Seguro',
  document: 'Documentação',
};

export const DOCUMENT_TYPES = ['CRLV / Licenciamento', 'IPVA', 'RNTRC (ANTT)', 'Cronotacógrafo', 'AET', 'Laudo de opacidade'];
