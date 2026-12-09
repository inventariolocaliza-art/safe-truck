import type { CompanyRow } from '@/types/common';
import { getCompanyLogo } from '@/utils/companyBrand';
import { formatCnpj, formatCurrencyBRL, formatDateBR } from '@/utils/formatters';
import type { quoteTotals } from '@/modules/quotes/quoteMath';
import type { QuoteDraft } from '@/modules/quotes/types';

/**
 * Proposta para o cliente (impressão / "Salvar como PDF"). Fica oculta na tela e é a única
 * coisa impressa (regras .quote-print em index.css). Não mostra custos nem margens.
 */
export function QuotePrint({
  company,
  number,
  issuedAt,
  draft,
  totals,
}: {
  company: CompanyRow | null;
  number: string;
  issuedAt: string;
  draft: QuoteDraft;
  totals: ReturnType<typeof quoteTotals>;
}) {
  const logo = getCompanyLogo(company);
  return (
    <div className="quote-print text-[12px] text-black">
      <header className="flex items-start justify-between border-b-2 border-black pb-4">
        <div className="flex items-center gap-4">
          <img src={logo.src} alt={logo.alt} className="h-14 w-auto" />
          <div>
            <p className="text-base font-bold">{company?.legal_name}</p>
            {company && <p>CNPJ {formatCnpj(company.cnpj)}</p>}
            {company?.email && <p>{company.email}</p>}
          </div>
        </div>
        <div className="text-right">
          <p className="text-lg font-bold">Proposta comercial</p>
          <p className="font-mono">{number}</p>
          <p>Emissão: {formatDateBR(issuedAt)}</p>
          <p>Validade: {formatDateBR(`${draft.validUntil}T12:00:00`)}</p>
        </div>
      </header>

      <section className="mt-4">
        <p>
          <strong>Cliente:</strong> {draft.customerName}
        </p>
        {draft.customerEmail && (
          <p>
            <strong>E-mail:</strong> {draft.customerEmail}
          </p>
        )}
        <p className="mt-2 text-sm font-semibold">{draft.title}</p>
      </section>

      <table className="mt-4 w-full border-collapse">
        <thead>
          <tr className="border-b border-black text-left">
            <th className="py-1.5">#</th>
            <th className="py-1.5">Descrição</th>
            <th className="py-1.5 text-right">Qtd</th>
            <th className="py-1.5">Unid.</th>
            <th className="py-1.5 text-right">Preço unit.</th>
            <th className="py-1.5 text-right">Desc.</th>
            <th className="py-1.5 text-right">Total</th>
          </tr>
        </thead>
        <tbody>
          {draft.items.map((item, i) => (
            <tr key={item.id} className="border-b border-gray-300">
              <td className="py-1.5">{i + 1}</td>
              <td className="py-1.5">{item.description}</td>
              <td className="py-1.5 text-right">{item.quantity.toLocaleString('pt-BR')}</td>
              <td className="py-1.5">{item.unit}</td>
              <td className="py-1.5 text-right">{formatCurrencyBRL(item.unitPrice)}</td>
              <td className="py-1.5 text-right">{item.discountPct ? `${item.discountPct.toLocaleString('pt-BR')}%` : '—'}</td>
              <td className="py-1.5 text-right">{formatCurrencyBRL(totals.lines[i]?.total ?? 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="ml-auto mt-3 w-64">
        <p className="flex justify-between">
          <span>Subtotal</span>
          <span>{formatCurrencyBRL(totals.subtotal)}</span>
        </p>
        {totals.globalDiscount > 0 && (
          <p className="flex justify-between">
            <span>Desconto ({draft.globalDiscountPct.toLocaleString('pt-BR')}%)</span>
            <span>− {formatCurrencyBRL(totals.globalDiscount)}</span>
          </p>
        )}
        <p className="mt-1 flex justify-between border-t border-black pt-1 text-sm font-bold">
          <span>Total</span>
          <span>{formatCurrencyBRL(totals.total)}</span>
        </p>
      </div>

      <section className="mt-6 space-y-1">
        {draft.paymentTerms && (
          <p>
            <strong>Condições de pagamento:</strong> {draft.paymentTerms}
          </p>
        )}
        {draft.deliveryTerms && (
          <p>
            <strong>Prazo de entrega:</strong> {draft.deliveryTerms}
          </p>
        )}
        {draft.notes && (
          <p className="whitespace-pre-line">
            <strong>Observações:</strong> {draft.notes}
          </p>
        )}
      </section>

      <footer className="mt-16 grid grid-cols-2 gap-12 text-center">
        <div className="border-t border-black pt-1">{company?.trade_name}</div>
        <div className="border-t border-black pt-1">Aceite do cliente — data e assinatura</div>
      </footer>
    </div>
  );
}
