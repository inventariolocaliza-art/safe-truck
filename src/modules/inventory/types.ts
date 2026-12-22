export type MovementType = 'in' | 'out' | 'adjust';

export type MovementOrigin =
  | 'purchase'
  | 'return'
  | 'initial'
  | 'service'
  | 'fleet'
  | 'consumption'
  | 'loss'
  | 'inventory'
  | 'other';

export interface StockCategory {
  id: string;
  name: string;
  isActive: boolean;
}

export interface StockProduct {
  id: string;
  code: string;
  name: string;
  categoryId: string | null;
  unit: string;
  minStock: number;
  unitCost: number;
  location: string;
  isActive: boolean;
  /** Data URL (nova) ou caminho no bucket "receipts". */
  photo?: string | null;
  createdAt: string;
}

export interface ProductWithBalance extends StockProduct {
  balance: number;
  lastMovementAt: string | null;
}

export interface StockMovement {
  id: string;
  productId: string;
  type: MovementType;
  origin: MovementOrigin;
  /** Documento de origem: NF, número do orçamento, placa do veículo… */
  reference: string;
  /** Variação com sinal: +entrada, −saída, ±ajuste. */
  quantity: number;
  balanceAfter: number;
  /** Data do fato (AAAA-MM-DD); createdAt é quando foi registrado. */
  date: string;
  reason: string;
  userName: string;
  createdAt: string;
}

export interface MovementInput {
  productId: string;
  type: MovementType;
  origin: MovementOrigin;
  reference: string;
  /** Entrada/saída: quantidade movimentada. Ajuste: quantidade contada. */
  quantity: number;
  date: string;
  reason: string;
}

export const TYPE_LABEL: Record<MovementType, string> = { in: 'Entrada', out: 'Saída', adjust: 'Ajuste' };

export const ORIGIN_LABEL: Record<MovementOrigin, string> = {
  purchase: 'Compra / nota fiscal',
  return: 'Devolução',
  initial: 'Saldo inicial',
  service: 'Serviço / orçamento',
  fleet: 'Manutenção de frota',
  consumption: 'Consumo interno',
  loss: 'Perda ou avaria',
  inventory: 'Contagem de inventário',
  other: 'Outro',
};

export const ORIGINS_BY_TYPE: Record<MovementType, MovementOrigin[]> = {
  in: ['purchase', 'return', 'initial', 'other'],
  out: ['service', 'fleet', 'consumption', 'loss', 'other'],
  adjust: ['inventory', 'loss', 'other'],
};
