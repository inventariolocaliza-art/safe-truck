import type { MovementType } from './types';

export const round3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;

/** Variação de saldo. No ajuste, `quantity` é a quantidade contada. */
export function movementDelta(type: MovementType, balance: number, quantity: number) {
  if (type === 'in') return round3(quantity);
  if (type === 'out') return round3(-quantity);
  return round3(quantity - balance);
}

/** Regras de quantidade; devolve a mensagem de erro ou null. */
export function validateQuantity(type: MovementType, balance: number, quantity: number, allowNegative = false) {
  if (!Number.isFinite(quantity)) return 'Informe uma quantidade válida.';
  if (type === 'adjust') {
    if (quantity < 0) return 'A quantidade contada não pode ser negativa.';
    if (round3(quantity) === round3(balance)) return 'A contagem é igual ao saldo atual; não há o que ajustar.';
    return null;
  }
  if (quantity <= 0) return 'A quantidade deve ser maior que zero.';
  if (type === 'out' && !allowNegative && round3(balance - quantity) < 0) {
    return `Saldo insuficiente: disponível ${fmtQty(balance)}.`;
  }
  return null;
}

export type StockLevel = 'ok' | 'low' | 'zero';

export function stockLevel(balance: number, minStock: number): StockLevel {
  if (balance <= 0) return 'zero';
  if (balance < minStock) return 'low';
  return 'ok';
}

export const fmtQty = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
