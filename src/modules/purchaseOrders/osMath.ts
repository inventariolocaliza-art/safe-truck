import type { PurchaseOrder } from './types.ts';

const round2 = (n: number) => Math.round(n * 100) / 100;

export const approvedAdditionals = (o: Pick<PurchaseOrder, 'additionals'>) =>
  round2((o.additionals ?? []).filter((a) => a.status === 'approved').reduce((s, a) => s + a.amount, 0));

/** Total final da OS: valor aprovado no orçamento + adicionais aprovados na 2ª aprovação. */
export const finalTotal = (o: Pick<PurchaseOrder, 'total' | 'additionals'>) => round2(o.total + approvedAdditionals(o));

export const pendingAdditionals = (o: Pick<PurchaseOrder, 'additionals'>) => (o.additionals ?? []).filter((a) => a.status === 'pending');

/** Só finaliza em execução e sem adicional aguardando a 2ª aprovação. */
export const canFinish = (o: Pick<PurchaseOrder, 'status' | 'additionals'>) => o.status === 'in_progress' && pendingAdditionals(o).length === 0;
