/* Regras da aprovação pelo cliente via link. Sem imports de app: roda no teste (approval.check.ts). */

export type ClientDecision = 'approved' | 'rejected';

export interface ClientResponseInput {
  decision: ClientDecision;
  signerName: string;
  signerCpf: string;
  /** Foto do rosto (data URL JPEG) tirada pela câmera no momento da aprovação. */
  selfie: string | null;
  consent: boolean;
  note: string;
}

export const CONSENT_TEXT =
  'Autorizo o registro da minha foto, nome e CPF exclusivamente como comprovação desta aprovação, ' +
  'conforme a Lei Geral de Proteção de Dados (Lei 13.709/2018).';

export const onlyDigits = (v: string) => v.replace(/\D/g, '');

export function isValidCpf(value: string) {
  const d = onlyDigits(value);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  for (const t of [9, 10]) {
    let sum = 0;
    for (let i = 0; i < t; i++) sum += Number(d[i]) * (t + 1 - i);
    if (((sum * 10) % 11) % 10 !== Number(d[t])) return false;
  }
  return true;
}

/** CPF parcialmente oculto para exibição: ***.456.789-** */
export const maskCpf = (value: string) => {
  const d = onlyDigits(value);
  return d.length === 11 ? `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**` : '—';
};

/** O link vale até o fim do dia de validade do orçamento. */
export const linkExpiresAt = (validUntil: string) => `${validUntil}T23:59:59`;
export const isLinkExpired = (expiresAt: string, now = new Date()) => now > new Date(expiresAt);

/** Devolve a primeira regra violada, ou null. */
export function validateClientResponse(input: ClientResponseInput): string | null {
  if (input.signerName.trim().split(/\s+/).length < 2) return 'Informe seu nome completo.';
  if (input.decision === 'rejected') {
    return input.note.trim().length < 3 ? 'Conte o motivo da recusa.' : null;
  }
  if (!isValidCpf(input.signerCpf)) return 'CPF inválido.';
  if (!input.selfie?.startsWith('data:image/')) return 'Tire a foto do rosto para confirmar a aprovação.';
  if (!input.consent) return 'É preciso autorizar o registro da foto para aprovar.';
  return null;
}

/** Link do WhatsApp; aceita número com ou sem DDI 55. */
export function whatsappUrl(phone: string, text: string) {
  const d = onlyDigits(phone);
  const full = d.length === 10 || d.length === 11 ? `55${d}` : d;
  return `https://wa.me/${full}?text=${encodeURIComponent(text)}`;
}

export const isValidBrPhone = (phone: string) => {
  const d = onlyDigits(phone);
  return d.length === 10 || d.length === 11 || ((d.length === 12 || d.length === 13) && d.startsWith('55'));
};
