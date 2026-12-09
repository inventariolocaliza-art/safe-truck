import { Badge } from '@/components/ui/Badge';
import { STATUS_LABEL, type Quote } from '@/modules/quotes/types';

const VARIANT = {
  draft: 'neutral',
  sent: 'info',
  approved: 'success',
  rejected: 'danger',
  cancelled: 'neutral',
} as const;

/** Enviado e com a validade vencida, sem resposta do cliente. */
export const isExpired = (q: Pick<Quote, 'status' | 'validUntil'>) =>
  q.status === 'sent' && q.validUntil < new Date().toISOString().slice(0, 10);

export function QuoteStatusBadge({ quote }: { quote: Pick<Quote, 'status' | 'validUntil'> }) {
  if (isExpired(quote)) return <Badge variant="warning">Vencido</Badge>;
  return <Badge variant={VARIANT[quote.status]}>{STATUS_LABEL[quote.status]}</Badge>;
}
