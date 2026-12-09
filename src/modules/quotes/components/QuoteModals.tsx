import { useEffect, useState } from 'react';
import { Check, Copy, Loader2, Mail, MessageCircle, OctagonAlert, Printer } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { QUOTE_SETTINGS } from '@/modules/quotes/services/quotesService';
import { isValidBrPhone } from '@/modules/quotes/approval';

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

export type SendChannel = 'whatsapp' | 'email';

export interface SendValues {
  channel: SendChannel;
  email: string;
  phone: string;
  message: string;
  justification: string;
}

/** Envio para aprovação do cliente: registra o envio e gera o link de aprovação. */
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
  const [values, setValues] = useState<SendValues>({ channel: 'whatsapp', email: '', phone: '', message: '', justification: '' });
  useEffect(() => {
    if (open) {
      setValues({ channel: 'whatsapp', email: defaultEmail, phone: '', message: 'Ficamos à disposição para qualquer ajuste.', justification: '' });
    }
  }, [open, defaultEmail]);
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim());
  const phoneOk = isValidBrPhone(values.phone);
  const contactOk = values.channel === 'email' ? emailOk : phoneOk;
  const blocked = !contactOk || (lowMargin && values.justification.trim().length < 10);

  const channelBtn = (c: SendChannel, label: string, Icon: typeof Mail) => (
    <button
      type="button"
      onClick={() => setValues({ ...values, channel: c })}
      aria-pressed={values.channel === c}
      className={`flex flex-1 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition ${
        values.channel === c
          ? 'border-brand-600 bg-brand-50 text-brand-800 dark:border-cyan-400 dark:bg-cyan-950/40 dark:text-cyan-200'
          : 'border-slate-200 text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:text-slate-300'
      }`}
    >
      <Icon className="h-4 w-4" />
      {label}
    </button>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Enviar para aprovação do cliente"
      description="O cliente recebe um link para ver a proposta e aprovar com foto do rosto. O orçamento fica bloqueado para edição."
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
        <div className="flex gap-2" role="group" aria-label="Canal de envio">
          {channelBtn('whatsapp', 'WhatsApp', MessageCircle)}
          {channelBtn('email', 'E-mail', Mail)}
        </div>
        {values.channel === 'whatsapp' ? (
          <div>
            <label className="erp-label" htmlFor="send-phone">WhatsApp do cliente *</label>
            <input
              id="send-phone"
              type="tel"
              inputMode="tel"
              placeholder="(41) 99999-9999"
              value={values.phone}
              onChange={(e) => setValues({ ...values, phone: e.target.value })}
              className="erp-input"
            />
            {values.phone && !phoneOk && <p className="mt-1 text-xs text-red-600">Informe DDD e número.</p>}
          </div>
        ) : (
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
        )}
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
          Na próxima tela você abre o {values.channel === 'whatsapp' ? 'WhatsApp' : 'e-mail'} com a mensagem e o link prontos. Se quiser anexar o PDF, use{' '}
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
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : values.channel === 'whatsapp' ? <MessageCircle className="h-4 w-4" /> : <Mail className="h-4 w-4" />}
            Gerar link de aprovação
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Link pronto: o próprio usuário abre o WhatsApp/e-mail (clique dele, sem bloqueio de pop-up). */
export function ApprovalLinkModal({
  open,
  link,
  expiresLabel,
  sendHref,
  channel,
  onClose,
}: {
  open: boolean;
  link: string;
  expiresLabel: string;
  sendHref: string | null;
  channel: SendChannel | null;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (open) setCopied(false);
  }, [open]);

  return (
    <Modal open={open} onClose={onClose} title="Link de aprovação pronto" description={`Uso único, válido até ${expiresLabel}.`}>
      <div className="space-y-4">
        <div className="flex gap-2">
          <input readOnly value={link} className="erp-input font-mono text-xs" aria-label="Link de aprovação" onFocus={(e) => e.target.select()} />
          <button
            type="button"
            className="erp-btn-secondary shrink-0"
            onClick={() => {
              void navigator.clipboard.writeText(link).then(() => setCopied(true));
            }}
          >
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copied ? 'Copiado' : 'Copiar'}
          </button>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          O cliente abre o link no celular, confere a proposta e aprova informando nome, CPF e uma foto do rosto tirada na hora. A resposta aparece aqui no orçamento.
        </p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="erp-btn-secondary">
            Fechar
          </button>
          {sendHref && (
            <a href={sendHref} target="_blank" rel="noopener noreferrer" className="erp-btn-primary bg-emerald-600 hover:bg-emerald-700">
              {channel === 'email' ? <Mail className="h-4 w-4" /> : <MessageCircle className="h-4 w-4" />}
              {channel === 'email' ? 'Abrir e-mail' : 'Abrir WhatsApp'}
            </a>
          )}
        </div>
      </div>
    </Modal>
  );
}
