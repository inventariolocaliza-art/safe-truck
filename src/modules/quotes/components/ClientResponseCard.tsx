import { CheckCircle2, ShieldCheck, XCircle } from 'lucide-react';
import { maskCpf } from '@/modules/quotes/approval';
import type { ClientResponse } from '@/modules/quotes/types';

const device = (ua: string) =>
  /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : 'Outro';

/** Evidência da resposta do cliente dada pelo link (foto, assinatura, nome, CPF, data e aparelho). */
export function ClientResponseCard({ response }: { response: ClientResponse }) {
  const approved = response.decision === 'approved';
  const Icon = approved ? CheckCircle2 : XCircle;
  return (
    <section className="erp-card p-5">
      <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
        <ShieldCheck className="h-4 w-4 text-slate-400" />
        Resposta do cliente pelo link
      </h2>
      <div className="flex flex-col gap-4 sm:flex-row">
        {response.selfie && (
          <img
            src={response.selfie}
            alt={`Foto de ${response.signerName} no momento da aprovação`}
            className="h-40 w-32 shrink-0 rounded-lg border border-slate-200 object-cover dark:border-slate-700"
          />
        )}
        <dl className="grid flex-1 grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <div className="sm:col-span-2">
            <dt className="text-xs text-slate-500">Decisão</dt>
            <dd className={`flex items-center gap-1.5 font-medium ${approved ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
              <Icon className="h-4 w-4" />
              {approved ? 'Aprovado pelo cliente' : 'Recusado pelo cliente'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Nome informado</dt>
            <dd className="text-slate-900 dark:text-white">{response.signerName}</dd>
          </div>
          {approved && (
            <div>
              <dt className="text-xs text-slate-500">CPF</dt>
              <dd className="tabular-nums text-slate-900 dark:text-white">{maskCpf(response.signerCpf)}</dd>
            </div>
          )}
          <div>
            <dt className="text-xs text-slate-500">Data e hora</dt>
            <dd className="text-slate-900 dark:text-white">{new Date(response.at).toLocaleString('pt-BR')}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Aparelho</dt>
            <dd className="text-slate-900 dark:text-white" title={response.userAgent}>{device(response.userAgent)}</dd>
          </div>
          {response.signature && (
            <div className="sm:col-span-2">
              <dt className="text-xs text-slate-500">Assinatura</dt>
              <dd>
                <img src={response.signature} alt={`Assinatura de ${response.signerName}`} className="mt-1 h-20 w-auto max-w-full rounded-lg border border-slate-200 bg-white p-1 dark:border-slate-700" />
              </dd>
            </div>
          )}
          {response.note && (
            <div className="sm:col-span-2">
              <dt className="text-xs text-slate-500">{approved ? 'Comentário' : 'Motivo da recusa'}</dt>
              <dd className="text-slate-900 dark:text-white">{response.note}</dd>
            </div>
          )}
        </dl>
      </div>
      {approved && (
        <p className="mt-4 text-[11px] text-slate-500 dark:text-slate-400">
          A foto é um registro de quem aprovou, não uma verificação automática de identidade. Confira com o contato do cliente quando necessário.
        </p>
      )}
    </section>
  );
}
