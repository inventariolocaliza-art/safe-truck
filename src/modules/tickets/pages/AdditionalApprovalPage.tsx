import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { ticketsService } from '@/modules/tickets/services/ticketsService';
import { formatCurrencyBRL } from '@/utils/formatters';

/** Página pública: o cliente aprova ou reprova um serviço adicional da OS pelo link. IP e nome ficam gravados no banco. */
export function AdditionalApprovalPage() {
  const { token = '' } = useParams();
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const { data, isLoading, refetch } = useQuery({ queryKey: ['additional-approval', token], queryFn: () => ticketsService.getAdditionalForApproval(token), retry: false });
  const respond = useMutation({
    mutationFn: (approve: boolean) => ticketsService.respondAdditional(token, approve, name, note),
    onSuccess: () => void refetch(),
  });

  return (
    <div className="min-h-screen bg-slate-100 px-4 py-6 text-slate-900 sm:py-10">
      <div className="mx-auto max-w-xl space-y-5">
        {isLoading ? (
          <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin" /></div>
        ) : !data ? (
          <div className="rounded-2xl bg-white p-6 text-center shadow-sm">Link inválido ou expirado.</div>
        ) : (
          <div className="space-y-4 rounded-2xl bg-white p-6 shadow-sm">
            <div>
              <p className="text-xs uppercase tracking-wide text-slate-500">{data.company}</p>
              <h1 className="mt-1 text-xl font-semibold">Serviço adicional · {data.os_number}</h1>
              <p className="text-sm text-slate-500">{[data.customer_name, data.plate, data.quote_number].filter(Boolean).join(' · ')}</p>
            </div>
            <div className="rounded-xl border border-slate-200 p-4">
              <p className="font-medium">{data.description}</p>
              {data.justification && <p className="mt-1 whitespace-pre-line text-sm text-slate-600">{data.justification}</p>}
              <p className="mt-3 text-2xl font-semibold tabular-nums">{formatCurrencyBRL(Number(data.amount))}</p>
              <p className="text-xs text-slate-500">Valor da OS aprovada: {formatCurrencyBRL(Number(data.os_total))}</p>
            </div>
            {data.status !== 'pending' ? (
              <div className={`flex items-center gap-2 rounded-xl p-4 text-sm font-medium ${data.status === 'approved' ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'}`}>
                {data.status === 'approved' ? <CheckCircle2 className="h-5 w-5" /> : <XCircle className="h-5 w-5" />}
                {data.status === 'approved' ? 'Adicional aprovado' : 'Adicional reprovado'}
                {data.client_name ? ` por ${data.client_name}` : ''}
                {data.decided_at ? ` em ${new Date(data.decided_at).toLocaleString('pt-BR')}` : ''}.
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <label htmlFor="ad-name" className="erp-label">Seu nome completo *</label>
                  <input id="ad-name" value={name} onChange={(e) => setName(e.target.value)} className="erp-input" autoComplete="name" />
                </div>
                <div>
                  <label htmlFor="ad-note" className="erp-label">Observação</label>
                  <textarea id="ad-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} className="erp-input" />
                </div>
                {respond.isError && (
                  <p role="alert" className="text-sm text-red-700">{respond.error instanceof Error ? respond.error.message : 'Não foi possível registrar.'}</p>
                )}
                <p className="text-xs text-slate-500">Ao responder, registramos seu nome, a data e o endereço IP como comprovante.</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={respond.isPending || name.trim().length < 3} onClick={() => respond.mutate(true)} className="erp-btn-primary bg-emerald-600 hover:bg-emerald-700">
                    <CheckCircle2 className="h-4 w-4" />
                    Aprovar adicional
                  </button>
                  <button type="button" disabled={respond.isPending || name.trim().length < 3} onClick={() => respond.mutate(false)} className="erp-btn-secondary text-red-700">
                    <XCircle className="h-4 w-4" />
                    Reprovar
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
