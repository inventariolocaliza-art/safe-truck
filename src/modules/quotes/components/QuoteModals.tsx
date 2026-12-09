import { useEffect, useState } from 'react';
import { Loader2, Mail, OctagonAlert, Printer } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { QUOTE_SETTINGS } from '@/modules/quotes/services/quotesService';

/** Confirmação genérica com observação opcional ou obrigatória. */
export function ActionModal({
  open,
  title,
  description,
  confirmLabel,
  noteLabel,
  requireNote = false,
  danger = false,
  pending,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  noteLabel?: string;
  requireNote?: boolean;
  danger?: boolean;
  pending: boolean;
  onClose: () => void;
  onConfirm: (note: string) => void;
}) {
  const [note, setNote] = useState('');
  useEffect(() => {
    if (open) setNote('');
  }, [open]);
  const blocked = requireNote && note.trim().length < 3;

  return (
    <Modal open={open} onClose={onClose} title={title} description={description}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!blocked) onConfirm(note);
        }}
        className="space-y-4"
      >
        {noteLabel && (
          <div>
            <label className="erp-label" htmlFor="action-note">
              {noteLabel}
              {requireNote && ' *'}
            </label>
            <textarea id="action-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} className="erp-input" />
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="erp-btn-secondary">
            Voltar
          </button>
          <button
            type="submit"
            disabled={blocked || pending}
            className={danger ? 'erp-btn-primary bg-red-600 hover:bg-red-700' : 'erp-btn-primary'}
          >
            {pending && <Loader2 className="h-4 w-4 animate-spin" />}
            {confirmLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export interface SendValues {
  email: string;
  message: string;
  justification: string;
}

/** Envio para aprovação do cliente: registra o envio e abre o e-mail com a proposta resumida. */
export function SendModal({
  open,
  defaultEmail,
  lowMargin,
  marginLabel,
  pending,
  onClose,
  onPrint,
  onConfirm,
}: {
  open: boolean;
  defaultEmail: string;
  lowMargin: boolean;
  marginLabel: string;
  pending: boolean;
  onClose: () => void;
  onPrint: () => void;
  onConfirm: (v: SendValues) => void;
}) {
  const [values, setValues] = useState<SendValues>({ email: '', message: '', justification: '' });
  useEffect(() => {
    if (open) setValues({ email: defaultEmail, message: 'Ficamos à disposição para qualquer ajuste.', justification: '' });
  }, [open, defaultEmail]);
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim());
  const blocked = !emailOk || (lowMargin && values.justification.trim().length < 10);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Enviar para aprovação do cliente"
      description="O orçamento fica bloqueado para edição e passa a aguardar a resposta do cliente."
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!blocked) onConfirm(values);
        }}
        className="space-y-4"
      >
        {lowMargin && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
            <p className="flex items-center gap-1.5 font-semibold">
              <OctagonAlert className="h-4 w-4" />
              Margem de {marginLabel}, abaixo do mínimo de {QUOTE_SETTINGS.minMarginPct}%
            </p>
            <label htmlFor="send-justification" className="mt-2 block">
              Justificativa (fica registrada no histórico) *
            </label>
            <textarea
              id="send-justification"
              rows={2}
              value={values.justification}
              onChange={(e) => setValues({ ...values, justification: e.target.value })}
              className="erp-input mt-1"
              placeholder="Ex.: preço estratégico para entrar no cliente."
            />
          </div>
        )}
        <div>
          <label className="erp-label" htmlFor="send-email">E-mail do cliente *</label>
          <input
            id="send-email"
            type="email"
            value={values.email}
            onChange={(e) => setValues({ ...values, email: e.target.value })}
            className="erp-input"
          />
          {values.email && !emailOk && <p className="mt-1 text-xs text-red-600">E-mail inválido.</p>}
        </div>
        <div>
          <label className="erp-label" htmlFor="send-message">Mensagem</label>
          <textarea
            id="send-message"
            rows={3}
            value={values.message}
            onChange={(e) => setValues({ ...values, message: e.target.value })}
            className="erp-input"
          />
        </div>
        <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
          Ao confirmar, seu programa de e-mail abre com a proposta resumida. Para anexar o PDF, use{' '}
          <button type="button" onClick={onPrint} className="inline-flex items-center gap-1 font-semibold text-brand-700 underline dark:text-cyan-300">
            <Printer className="h-3 w-3" />
            Imprimir proposta
          </button>{' '}
          e escolha “Salvar como PDF”.
        </p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="erp-btn-secondary">
            Voltar
          </button>
          <button type="submit" disabled={blocked || pending} className="erp-btn-primary">
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
            Enviar ao cliente
          </button>
        </div>
      </form>
    </Modal>
  );
}
