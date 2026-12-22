/* Cálculos de orçamento. Sem imports de app: roda também no teste (quoteMath.check.ts). */

export interface LineInput {
  quantity: number;
  unitCost: number;
  unitPrice: number;
  discountPct: number;
}

/** Arredonda para centavos (evita 0,1 + 0,2 = 0,30000000000000004). */
export const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

const clampPct = (v: number) => Math.min(100, Math.max(0, Number.isFinite(v) ? v : 0));

export function lineTotals(item: LineInput) {
  const gross = round2(item.quantity * item.unitPrice);
  const discount = round2((gross * clampPct(item.discountPct)) / 100);
  const total = round2(gross - discount);
  const cost = round2(item.quantity * item.unitCost);
  const margin = round2(total - cost);
  return { gross, discount, total, cost, margin, marginPct: total > 0 ? (margin / total) * 100 : 0 };
}

export function quoteTotals(items: LineInput[], globalDiscountPct: number) {
  const lines = items.map(lineTotals);
  const gross = round2(lines.reduce((s, l) => s + l.gross, 0));
  const itemDiscounts = round2(lines.reduce((s, l) => s + l.discount, 0));
  const subtotal = round2(lines.reduce((s, l) => s + l.total, 0));
  const globalDiscount = round2((subtotal * clampPct(globalDiscountPct)) / 100);
  const total = round2(subtotal - globalDiscount);
  const cost = round2(lines.reduce((s, l) => s + l.cost, 0));
  const margin = round2(total - cost);
  return {
    lines,
    gross,
    itemDiscounts,
    subtotal,
    globalDiscount,
    total,
    cost,
    margin,
    /** Margem sobre o preço de venda. */
    marginPct: total > 0 ? (margin / total) * 100 : 0,
  };
}

/** Margem de um item de catálogo (preço x custo), em %. */
export const priceMarginPct = (unitCost: number, unitPrice: number) =>
  unitPrice > 0 ? ((unitPrice - unitCost) / unitPrice) * 100 : 0;

/**
 * Número digitado no padrão brasileiro: "1.234,5" → 1234.5 · "12,5" → 12.5 · "1.500" → 1500 (milhar) · "12.5" → 12.5.
 * Sem vírgula, o ponto só é milhar quando separa grupos de 3 dígitos.
 */
export const parseDecimal = (text: string) => {
  const t = text.trim();
  if (t.includes(',')) return Number(t.replace(/\./g, '').replace(',', '.'));
  return Number(/^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t);
};
