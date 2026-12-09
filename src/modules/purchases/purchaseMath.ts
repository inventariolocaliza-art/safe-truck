/* Cálculos de compra e consulta de estoque. Sem imports de app: roda no teste (purchaseMath.check.ts). */
import { round2 } from '../quotes/quoteMath.ts';

export interface StockInput {
  onHand: number;
  reserved: number;
  minStock: number;
}

/**
 * Disponível = saldo − reservado (pode ficar negativo quando há mais reserva que saldo).
 * Sugerido = o que falta para atender o necessário e ainda manter o estoque mínimo.
 */
export function stockCheck(stock: StockInput, neededQty: number) {
  const available = round2(stock.onHand - stock.reserved);
  const gap = neededQty + stock.minStock - available;
  // Arredonda para cima, tolerando erro de ponto flutuante (3,0000001 não vira 4).
  const suggested = gap > 0 ? Math.ceil(round2(gap) - 1e-9) : 0;
  return { available, reserved: stock.reserved, needed: neededQty, suggested };
}

export const lineTotal = (item: { quantity: number; unitCost: number }) => round2(item.quantity * item.unitCost);

export const purchaseTotal = (items: { quantity: number; unitCost: number }[]) =>
  round2(items.reduce((s, i) => s + lineTotal(i), 0));

/** Status depois de um recebimento: tudo conferido → recebida; senão parcial. */
export const statusAfterReceipt = (items: { quantity: number; receivedQty: number }[]) =>
  items.every((i) => i.receivedQty >= i.quantity) ? ('received' as const) : ('partial' as const);
