import { useState } from 'react';
import { useToast } from '@/contexts/ToastContext';
import { onlyDigits } from '@/utils/formatters';

export type CnpjData = {
  legalName: string;
  tradeName: string;
  email: string;
  phone: string;
  /** Situação cadastral na Receita, ex.: ATIVA, BAIXADA. */
  status: string;
  address: { zip: string; street: string; number: string; district: string; city: string; state: string };
};

const zip = (v: unknown) => String(v ?? '').replace(/\D/g, '').replace(/^(\d{5})(\d{3})$/, '$1-$2');

/** Dados públicos da Receita: BrasilAPI (gratuita, sem chave) e, se ela falhar, CNPJá. */
export async function fetchCnpj(cnpj: string): Promise<CnpjData> {
  try {
    const res = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`);
    if (res.status === 404) throw new Error('CNPJ não encontrado na Receita.');
    if (res.ok) {
      const d = await res.json();
      return {
        legalName: d.razao_social ?? '',
        tradeName: d.nome_fantasia ?? '',
        email: (d.email ?? '').toLowerCase(),
        phone: d.ddd_telefone_1 ?? '',
        status: String(d.descricao_situacao_cadastral ?? '').toUpperCase(),
        address: {
          zip: zip(d.cep),
          street: [d.descricao_tipo_de_logradouro, d.logradouro].filter(Boolean).join(' '),
          number: d.numero ?? '',
          district: d.bairro ?? '',
          city: d.municipio ?? '',
          state: d.uf ?? '',
        },
      };
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('CNPJ não')) throw err;
    // BrasilAPI cai/limita com frequência (vira "Failed to fetch" sem CORS): tenta a CNPJá.
  }
  const res = await fetch(`https://open.cnpja.com/office/${cnpj}`).catch(() => null);
  if (!res?.ok) throw new Error(res?.status === 404 ? 'CNPJ não encontrado na Receita.' : 'Consulta de CNPJ indisponível agora. Preencha manualmente.');
  const d = await res.json();
  const phone = d.phones?.[0];
  return {
    legalName: d.company?.name ?? '',
    tradeName: d.alias ?? '',
    email: (d.emails?.[0]?.address ?? '').toLowerCase(),
    phone: phone ? `${phone.area}${phone.number}` : '',
    status: String(d.status?.text ?? '').toUpperCase(),
    address: {
      zip: zip(d.address?.zip),
      street: d.address?.street ?? '',
      number: d.address?.number ?? '',
      district: d.address?.district ?? '',
      city: d.address?.city ?? '',
      state: d.address?.state ?? '',
    },
  };
}

/**
 * Consulta o CNPJ assim que ele tem 14 dígitos e entrega os dados para o formulário preencher.
 * `current` lê o valor atual do campo: se o usuário mudou o número durante a consulta, nada é preenchido.
 */
export function useCnpjLookup() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const lookup = async (value: string, current: () => string, apply: (d: CnpjData) => void) => {
    const cnpj = onlyDigits(value);
    if (cnpj.length !== 14) return;
    setBusy(true);
    try {
      const d = await fetchCnpj(cnpj);
      if (onlyDigits(current()) !== cnpj) return;
      apply(d);
      if (d.status && d.status !== 'ATIVA') toast.error(`Atenção: CNPJ com situação ${d.status} na Receita.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao consultar CNPJ.');
    } finally {
      setBusy(false);
    }
  };

  return { busy, lookup };
}
