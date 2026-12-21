import { useState, type FormEvent, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCircle2, Clock, Loader2, ShieldCheck, XCircle } from 'lucide-react';
import { quotesService } from '@/modules/quotes/services/quotesService';
import { lineTotals, quoteTotals } from '@/modules/quotes/quoteMath';
import { CONSENT_TEXT, isLinkExpired, validateClientResponse, type ClientDecision } from '@/modules/quotes/approval';
import { SignaturePad } from '@/modules/quotes/components/SignaturePad';
import { QuotePhotos } from '@/modules/quotes/components/QuotePhotos';
import { loadDemoMemberships } from '@/lib/demoAuth';
import { getCompanyLogo } from '@/utils/companyBrand';
import { formatCpfCnpj, formatCurrencyBRL, formatDateBR } from '@/utils/formatters';

const qty = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });

function Shell({ children, company }: { children: ReactNode; company?: { name: string; logo: string } }) {
  return (
    <div className="min-h-screen bg-slate-100 px-4 py-6 text-slate-900 sm:py-10">
      <div className="mx-auto max-w-2xl space-y-5">
        {company && (
          <header className="flex items-center gap-3">
            <img src={company.logo} alt="" className="h-10 w-10 rounded-lg bg-white object-contain p-1 shadow-sm" />
            <p className="text-lg font-semibold">{company.name}</p>
          </header>
        )}
        {children}
      </div>
    </div>
  );
}

function Notice({ icon: Icon, tone, title, text }: { icon: typeof Clock; tone: string; title: string; text: string }) {
  return (
    <div className="rounded-2xl bg-white p-6 text-center shadow-sm">
      <Icon className={`mx-auto h-10 w-10 ${tone}`} aria-hidden="true" />
      <h1 className="mt-3 text-lg font-semibold">{title}</h1>
      <p className="mt-1 text-sm text-slate-600">{text}</p>
    </div>
  );
}

/** Página pública (sem login) em que o cliente vê a proposta e aprova com nome, CPF e assinatura. */
export function ClientApprovalPage() {
  const { token = '' } = useParams();
  const [mode, setMode] = useState<ClientDecision | null>(null);
  const [name, setName] = useState('');
  const [cpf, setCpf] = useState('');
  const selfie = null; // foto do rosto não é mais pedida (0014)
  const [signature, setSignature] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['client-approval', token],
    queryFn: () => quotesService.getByApprovalToken(token),
    retry: false,
  });

  const respond = useMutation({
    mutationFn: () =>
      quotesService.respondByToken(token, { decision: mode!, signerName: name, signerCpf: cpf, selfie, signature, consent, note }, navigator.userAgent),
    onSuccess: () => void refetch(),
    onError: (err) => setError(err instanceof Error ? err.message : 'Não foi possível registrar sua resposta.'),
  });

  if (isLoading) {
    return (
      <Shell>
        <div className="flex justify-center py-20">
          <Loader2 className="h-6 w-6 animate-spin text-slate-500" />
        </div>
      </Shell>
    );
  }
  if (isError || !data) {
    return (
      <Shell>
        <Notice icon={XCircle} tone="text-slate-400" title="Link inválido" text="Confira se o link foi copiado inteiro ou peça um novo link a quem enviou a proposta." />
      </Shell>
    );
  }

  const { quote, companyId } = data;
  // Com o banco, nome e logo vêm da função get_quote_for_approval; no modo demonstração, das empresas de exemplo.
  const company = data.company ?? loadDemoMemberships().find((m) => m.company_id === companyId)?.company;
  const brand = { name: company?.trade_name ?? 'Proposta comercial', logo: getCompanyLogo(company).src };
  const response = quote.clientResponse;

  if (quote.approvalLink?.usedAt || quote.status !== 'sent') {
    const approved = response?.decision === 'approved' || (!response && quote.status === 'approved');
    return (
      <Shell company={brand}>
        <Notice
          icon={approved ? CheckCircle2 : quote.status === 'rejected' ? XCircle : Clock}
          tone={approved ? 'text-emerald-600' : 'text-slate-400'}
          title={response ? (approved ? 'Proposta aprovada. Obrigado!' : 'Resposta registrada') : 'Esta proposta não está mais disponível'}
          text={
            response
              ? `Recebemos a resposta de ${response.signerName} em ${new Date(response.at).toLocaleString('pt-BR')}. ${brand.name} vai entrar em contato com os próximos passos.`
              : 'Ela já foi respondida ou foi atualizada. Fale com quem enviou a proposta.'
          }
        />
      </Shell>
    );
  }
  if (!quote.approvalLink || isLinkExpired(quote.approvalLink.expiresAt)) {
    return (
      <Shell company={brand}>
        <Notice icon={Clock} tone="text-amber-600" title="O prazo desta proposta terminou" text="Peça uma proposta atualizada a quem enviou o link." />
      </Shell>
    );
  }

  const totals = quoteTotals(quote.items, quote.globalDiscountPct);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const problem = validateClientResponse({ decision: mode!, signerName: name, signerCpf: cpf, selfie, signature, consent, note });
    setError(problem);
    if (!problem) respond.mutate();
  };

  return (
    <Shell company={brand}>
      <section className="rounded-2xl bg-white p-5 shadow-sm sm:p-6">
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Proposta {quote.number}</p>
        <h1 className="mt-1 text-xl font-semibold">{quote.title}</h1>
        <p className="mt-1 text-sm text-slate-600">
          Para {quote.customerName} · válida até {formatDateBR(`${quote.validUntil}T12:00:00`)}
        </p>

        <ul className="mt-5 divide-y divide-slate-100 border-y border-slate-100">
          {quote.items.map((i) => (
            <li key={i.id} className="flex items-start justify-between gap-4 py-3 text-sm">
              <div>
                <p className="font-medium">{i.description}</p>
                <p className="text-xs text-slate-500">
                  {qty(i.quantity)} {i.unit} × {formatCurrencyBRL(i.unitPrice)}
                  {i.discountPct > 0 && ` · desconto ${qty(i.discountPct)}%`}
                </p>
              </div>
              <p className="shrink-0 font-medium tabular-nums">{formatCurrencyBRL(lineTotals(i).total)}</p>
            </li>
          ))}
        </ul>

        <dl className="mt-4 space-y-1 text-sm tabular-nums">
          {totals.globalDiscount > 0 && (
            <div className="flex justify-between text-slate-600">
              <dt>Desconto ({qty(quote.globalDiscountPct)}%)</dt>
              <dd>− {formatCurrencyBRL(totals.globalDiscount)}</dd>
            </div>
          )}
          <div className="flex justify-between text-lg font-semibold">
            <dt>Total</dt>
            <dd>{formatCurrencyBRL(totals.total)}</dd>
          </div>
        </dl>

        {(quote.paymentTerms || quote.deliveryTerms || quote.notes) && (
          <dl className="mt-4 space-y-2 rounded-xl bg-slate-50 p-4 text-sm">
            {quote.paymentTerms && (
              <div>
                <dt className="text-xs text-slate-500">Pagamento</dt>
                <dd>{quote.paymentTerms}</dd>
              </div>
            )}
            {quote.deliveryTerms && (
              <div>
                <dt className="text-xs text-slate-500">Prazo de entrega / execução</dt>
                <dd>{quote.deliveryTerms}</dd>
              </div>
            )}
            {quote.notes && (
              <div>
                <dt className="text-xs text-slate-500">Observações</dt>
                <dd className="whitespace-pre-line">{quote.notes}</dd>
              </div>
            )}
          </dl>
        )}

        {!!quote.photos?.length && (
          <div className="mt-4">
            <p className="mb-2 text-xs text-slate-500">Fotos</p>
            <QuotePhotos photos={quote.photos} editable={false} onChange={() => {}} />
          </div>
        )}
      </section>

      {!mode ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <button type="button" onClick={() => setMode('approved')} className="erp-btn-primary justify-center bg-emerald-600 py-3 text-base hover:bg-emerald-700">
            <CheckCircle2 className="h-5 w-5" />
            Aprovar proposta
          </button>
          <button type="button" onClick={() => setMode('rejected')} className="erp-btn-secondary justify-center bg-white py-3 text-base">
            <XCircle className="h-5 w-5" />
            Recusar
          </button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4 rounded-2xl bg-white p-5 shadow-sm sm:p-6" noValidate>
          <h2 className="flex items-center gap-2 text-base font-semibold">
            {mode === 'approved' ? <ShieldCheck className="h-5 w-5 text-emerald-600" /> : <XCircle className="h-5 w-5 text-slate-400" />}
            {mode === 'approved' ? 'Confirme sua aprovação' : 'Recusar proposta'}
          </h2>

          <div>
            <label className="erp-label" htmlFor="ap-name">Nome completo *</label>
            <input id="ap-name" autoComplete="name" className="erp-input" value={name} onChange={(e) => setName(e.target.value)} />
          </div>

          {mode === 'approved' ? (
            <>
              <div>
                <label className="erp-label" htmlFor="ap-cpf">CPF *</label>
                <input
                  id="ap-cpf"
                  inputMode="numeric"
                  className="erp-input"
                  placeholder="000.000.000-00"
                  value={cpf}
                  onChange={(e) => setCpf(formatCpfCnpj(e.target.value).slice(0, 14))}
                />
              </div>
              <div>
                <p className="erp-label">Assinatura *</p>
                <SignaturePad value={signature} onChange={setSignature} />
              </div>
              <label className="flex items-start gap-2 text-xs text-slate-600">
                <input type="checkbox" className="mt-0.5 rounded border-slate-300" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                <span>{CONSENT_TEXT}</span>
              </label>
            </>
          ) : (
            <div>
              <label className="erp-label" htmlFor="ap-note">Motivo da recusa *</label>
              <textarea id="ap-note" rows={3} className="erp-input" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          )}

          {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p>}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" onClick={() => { setMode(null); setError(null); }} className="erp-btn-secondary justify-center">
              Voltar
            </button>
            <button
              type="submit"
              disabled={respond.isPending}
              className={`erp-btn-primary justify-center ${mode === 'approved' ? 'bg-emerald-600 hover:bg-emerald-700' : ''}`}
            >
              {respond.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {mode === 'approved' ? 'Aprovar proposta' : 'Enviar recusa'}
            </button>
          </div>
        </form>
      )}

      <p className="text-center text-[11px] text-slate-500">
        Seus dados são usados somente para registrar esta resposta à proposta.
      </p>
    </Shell>
  );
}
