import type { CompanyRow } from '@/types/common';
import { getCompanyLogo } from '@/utils/companyBrand';
import { formatCnpj, formatCurrencyBRL, formatDateBR } from '@/utils/formatters';
import { formatPlate } from '@/modules/fleet/services/fleetService';
import type { quoteTotals } from '@/modules/quotes/quoteMath';
import type { ClientResponse, QuoteDraft } from '@/modules/quotes/types';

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
  clientResponse,
}: {
  company: CompanyRow | null;
  number: string;
  issuedAt: string;
  draft: QuoteDraft;
  totals: ReturnType<typeof quoteTotals>;
  clientResponse?: ClientResponse | null;
}) {
  const logo = getCompanyLogo(company);
  const contact = [company?.email, company?.phone].filter(Boolean).join('  ·  ');
  const accepted = clientResponse?.decision === 'approved' ? clientResponse : null;
  const hasTerms = draft.paymentTerms || draft.deliveryTerms || draft.notes;

  return (
    <div className="quote-print text-[11.5px] leading-relaxed text-slate-800">
      {/* Faixa de marca */}
      <div className="h-1.5 bg-[#1e3a8a]" />

      <header className="flex items-start justify-between px-10 pt-8">
        <div className="flex items-center gap-4">
          <img src={logo.src} alt={logo.alt} className="h-16 w-auto" />
          <div>
            <p className="text-[17px] font-bold text-slate-900">{company?.legal_name}</p>
            {company && <p className="text-slate-500">CNPJ {formatCnpj(company.cnpj)}</p>}
            {contact && <p className="text-slate-500">{contact}</p>}
          </div>
        </div>
        <div className="text-right">
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#1e3a8a]">Proposta comercial</p>
          <p className="mt-1 font-mono text-[20px] font-bold text-slate-900">{number}</p>
        </div>
      </header>

      <main className="px-10">
        {/* Cliente + datas */}
        <section className="mt-8 grid grid-cols-[1fr_auto] gap-6 rounded-lg bg-slate-50 px-5 py-4">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Preparado para</p>
            <p className="mt-0.5 text-[14px] font-semibold text-slate-900">{draft.customerName}</p>
            {draft.customerEmail && <p className="text-slate-600">{draft.customerEmail}</p>}
          </div>
          <div className="grid grid-cols-2 gap-6 text-right">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Emissão</p>
              <p className="mt-0.5 font-semibold text-slate-900">{formatDateBR(issuedAt)}</p>
            </div>
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Válida até</p>
              <p className="mt-0.5 font-semibold text-slate-900">{formatDateBR(`${draft.validUntil}T12:00:00`)}</p>
            </div>
          </div>
        </section>

        {draft.title && <h1 className="mt-7 text-[15px] font-bold text-slate-900">{draft.title}</h1>}
        {draft.plate && <p className="mt-1 text-[12px] text-slate-700">Placa: <span className="font-mono font-semibold">{formatPlate(draft.plate)}</span></p>}
        {draft.chassis && <p className="mt-1 text-[12px] text-slate-700">Chassi: <span className="font-mono font-semibold">{draft.chassis}</span></p>}
        {draft.clientOrder && <p className="mt-1 text-[12px] text-slate-700">Pedido do cliente: <span className="font-mono font-semibold">{draft.clientOrder}</span></p>}

        {/* Itens */}
        <table className="mt-3 w-full border-collapse">
          <thead>
            <tr className="bg-[#1e3a8a] text-left text-[10px] uppercase tracking-wider text-white">
              <th className="w-8 rounded-l-md px-3 py-2 font-semibold">#</th>
              <th className="px-3 py-2 font-semibold">Descrição</th>
              <th className="px-3 py-2 text-right font-semibold">Qtd</th>
              <th className="px-3 py-2 text-right font-semibold">Preço unit.</th>
              <th className="px-3 py-2 text-right font-semibold">Desc.</th>
              <th className="rounded-r-md px-3 py-2 text-right font-semibold">Total</th>
            </tr>
          </thead>
          <tbody>
            {draft.items.map((item, i) => (
              <tr key={item.id} className="border-b border-slate-200 even:bg-slate-50">
                <td className="px-3 py-2.5 text-slate-400">{String(i + 1).padStart(2, '0')}</td>
                <td className="px-3 py-2.5 font-medium text-slate-900">{item.description}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right">
                  {item.quantity.toLocaleString('pt-BR')} <span className="text-slate-500">{item.unit}</span>
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right">{formatCurrencyBRL(item.unitPrice)}</td>
                <td className="px-3 py-2.5 text-right text-slate-500">
                  {item.discountPct ? `${item.discountPct.toLocaleString('pt-BR')}%` : '—'}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold text-slate-900">
                  {formatCurrencyBRL(totals.lines[i]?.total ?? 0)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Totais */}
        <div className="ml-auto mt-4 w-72">
          <p className="flex justify-between px-3 py-1 text-slate-600">
            <span>Subtotal</span>
            <span>{formatCurrencyBRL(totals.subtotal)}</span>
          </p>
          {totals.globalDiscount > 0 && (
            <p className="flex justify-between px-3 py-1 text-slate-600">
              <span>Desconto ({draft.globalDiscountPct.toLocaleString('pt-BR')}%)</span>
              <span>− {formatCurrencyBRL(totals.globalDiscount)}</span>
            </p>
          )}
          <div className="mt-2 flex items-center justify-between rounded-lg bg-[#1e3a8a] px-4 py-3 text-white">
            <span className="text-[10px] font-semibold uppercase tracking-wider">Valor total</span>
            <span className="text-[18px] font-bold">{formatCurrencyBRL(totals.total)}</span>
          </div>
        </div>

        {/* Condições */}
        {hasTerms && (
          <section className="mt-8 break-inside-avoid border-l-4 border-[#1e3a8a] pl-4">
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Condições</p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
              {draft.paymentTerms && (
                <>
                  <dt className="font-semibold text-slate-900">Pagamento</dt>
                  <dd>{draft.paymentTerms}</dd>
                </>
              )}
              {draft.deliveryTerms && (
                <>
                  <dt className="font-semibold text-slate-900">Entrega</dt>
                  <dd>{draft.deliveryTerms}</dd>
                </>
              )}
              {draft.notes && (
                <>
                  <dt className="font-semibold text-slate-900">Observações</dt>
                  <dd className="whitespace-pre-line">{draft.notes}</dd>
                </>
              )}
            </dl>
          </section>
        )}

        {/* Assinaturas */}
        <section className="mt-20 grid break-inside-avoid grid-cols-2 items-end gap-16 text-center text-slate-600">
          <div className="border-t border-slate-400 pt-2">
            <p className="font-semibold text-slate-900">{company?.trade_name}</p>
            <p className="text-[10px]">Responsável comercial</p>
          </div>
          <div>
            {accepted?.signature && <img src={accepted.signature} alt={`Assinatura de ${accepted.signerName}`} className="mx-auto -mb-2 h-16 w-auto" />}
            <div className="border-t border-slate-400 pt-2">
              <p className="font-semibold text-slate-900">{accepted?.signerName ?? draft.customerName}</p>
              <p className="text-[10px]">
                {accepted ? `Aprovado eletronicamente em ${new Date(accepted.at).toLocaleString('pt-BR')}` : 'Aceite do cliente — data e assinatura'}
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="mt-12 px-10 pb-8 text-center text-[9.5px] text-slate-400">
        Proposta {number} · válida até {formatDateBR(`${draft.validUntil}T12:00:00`)} · valores em reais (R$)
      </footer>
    </div>
  );
}
