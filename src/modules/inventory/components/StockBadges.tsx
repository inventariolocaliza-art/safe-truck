import { AlertTriangle, ArrowDownToLine, ArrowUpFromLine, CheckCircle2, SlidersHorizontal, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { stockLevel } from '@/modules/inventory/stockMath';
import { TYPE_LABEL, type MovementType } from '@/modules/inventory/types';

const LEVEL = {
  ok: { variant: 'success', icon: CheckCircle2, label: 'Normal' },
  low: { variant: 'warning', icon: AlertTriangle, label: 'Abaixo do mínimo' },
  zero: { variant: 'danger', icon: XCircle, label: 'Sem saldo' },
} as const;

export function StockLevelBadge({ balance, minStock }: { balance: number; minStock: number }) {
  const { variant, icon: Icon, label } = LEVEL[stockLevel(balance, minStock)];
  return (
    <Badge variant={variant}>
      <Icon className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </Badge>
  );
}

export const TYPE_ICON = { in: ArrowDownToLine, out: ArrowUpFromLine, adjust: SlidersHorizontal } as const;
const TYPE_VARIANT = { in: 'success', out: 'info', adjust: 'neutral' } as const;

export function MovementTypeBadge({ type }: { type: MovementType }) {
  const Icon = TYPE_ICON[type];
  return (
    <Badge variant={TYPE_VARIANT[type]}>
      <Icon className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
      {TYPE_LABEL[type]}
    </Badge>
  );
}
