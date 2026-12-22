import { useEffect, useState, type InputHTMLAttributes } from 'react';

import { parseDecimal } from '@/modules/quotes/quoteMath';

export { parseDecimal };
const show = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3, useGrouping: false });

/**
 * Campo numérico que aceita vírgula decimal (12,50) e estados intermediários ("12,") sem
 * perder o que foi digitado; o valor numérico só sobe quando é válido.
 */
export function NumInput({
  value,
  onChange,
  className = '',
  ...rest
}: { value: number; onChange: (v: number) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [text, setText] = useState(show(value));

  useEffect(() => {
    // Só ressincroniza quando o valor muda de fora (ex.: item trocado), sem apagar "12," em digitação.
    if (parseDecimal(text) !== value) setText(show(value));
  }, [value]);

  return (
    <input
      {...rest}
      inputMode="decimal"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = parseDecimal(e.target.value);
        if (e.target.value.trim() !== '' && Number.isFinite(n)) onChange(n);
      }}
      onBlur={(e) => {
        setText(show(value));
        rest.onBlur?.(e);
      }}
      className={`erp-input text-right tabular-nums ${className}`}
    />
  );
}
