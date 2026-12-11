import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileKey2, Loader2, Save, Upload } from 'lucide-react';
import { useCompany } from '@/contexts/CompanyContext';
import { useToast } from '@/contexts/ToastContext';
import { Badge } from '@/components/ui/Badge';
import { settingsService, type CompanySettingsRow } from '@/modules/settings/services/settingsService';
import { formatCnpj, formatDateBR, onlyDigits } from '@/utils/formatters';

type Regime = NonNullable<CompanySettingsRow['tax_regime']>;

interface FiscalForm {
  fiscal_provider: 'external' | 'direct';
  fiscal_environment: 'homologation' | 'production';
  tax_regime: Regime | '';
  city_ibge_code: string;
  nfse_service_code: string;
  nfse_iss_rate: string;
  nfse_simples_rate: string;
  nfse_series: string;
  nfse_next_number: string;
  nfse_note_text: string;
  nfe_series: string;
  nfe_next_number: string;
}

const fromRow = (s: CompanySettingsRow): FiscalForm => ({
  // valores antigos (focusnfe, plugnotas…) nunca chegaram a emitir: contam como registro manual
  fiscal_provider: s.fiscal_provider === 'direct' ? 'direct' : 'external',
  fiscal_environment: s.fiscal_environment,
  tax_regime: s.tax_regime ?? '',
  city_ibge_code: s.city_ibge_code ?? '',
  nfse_service_code: s.nfse_service_code ?? '',
  nfse_iss_rate: s.nfse_iss_rate?.toString() ?? '',
  nfse_simples_rate: s.nfse_simples_rate?.toString() ?? '',
  nfse_series: String(s.nfse_series),
  nfse_next_number: String(s.nfse_next_number),
  nfse_note_text: s.nfse_note_text ?? '',
  nfe_series: String(s.nfe_series),
  nfe_next_number: String(s.nfe_next_number),
});

const rate = (v: string, label: string) => {
  if (!v.trim()) return null;
  const n = Number(v.replace(',', '.'));
  if (!(n >= 0 && n <= 100)) throw new Error(`${label}: informe um percentual entre 0 e 100.`);
  return n;
};
const positiveInt = (v: string, label: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${label}: informe um número inteiro a partir de 1.`);
  return n;
};

/** Converte a tela no que vai para company_settings, com as mesmas regras dos CHECKs da migração 0012. */
export function toPayload(f: FiscalForm) {
  const ibge = onlyDigits(f.city_ibge_code);
  if (ibge && ibge.length !== 7) throw new Error('O código IBGE do município tem 7 dígitos.');
  const service = onlyDigits(f.nfse_service_code);
  if (service && service.length !== 6 && service.length !== 9) {
    throw new Error('O código do serviço da NFS-e tem 6 ou 9 dígitos (ex.: 14.01.01 ou 14.01.01.000).');
  }
  return {
    fiscal_provider: f.fiscal_provider,
    fiscal_environment: f.fiscal_environment,
    tax_regime: f.tax_regime || null,
    city_ibge_code: ibge || null,
    nfse_service_code: service || null,
    nfse_iss_rate: rate(f.nfse_iss_rate, 'Alíquota do ISS'),
    nfse_simples_rate: rate(f.nfse_simples_rate, 'Tributos do Simples'),
    nfse_series: positiveInt(f.nfse_series, 'Série da NFS-e'),
    nfse_next_number: positiveInt(f.nfse_next_number, 'Próximo número da NFS-e'),
    nfse_note_text: f.nfse_note_text.trim() || null,
    nfe_series: positiveInt(f.nfe_series, 'Série da NF-e'),
    nfe_next_number: positiveInt(f.nfe_next_number, 'Próximo número da NF-e'),
  };
}

const daysUntil = (iso: string) => Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000);

export function FiscalTab() {
  const { activeCompany, hasPermission } = useCompany();
  const toast = useToast();
  const qc = useQueryClient();
  const canUpdate = hasPermission('settings', 'update');
  const companyId = activeCompany?.id;

  const [f, setF] = useState<FiscalForm | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState('');
  const set = <K extends keyof FiscalForm>(k: K, v: FiscalForm[K]) => setF((cur) => (cur ? { ...cur, [k]: v } : cur));

  const { data: settings, isLoading } = useQuery({
    queryKey: ['company-settings', companyId],
    queryFn: () => settingsService.getCompanySettings(companyId!),
    enabled: Boolean(companyId),
  });
  const { data: cert, isLoading: loadingCert } = useQuery({
    queryKey: ['fiscal-certificate', companyId],
    queryFn: () => settingsService.getFiscalCertificate(companyId!),
    enabled: Boolean(companyId),
  });

  useEffect(() => {
    if (settings) setF(fromRow(settings));
  }, [settings]);

  const save = useMutation({
    mutationFn: () => settingsService.updateCompanySettings(companyId!, toPayload(f!)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['company-settings', companyId] });
      void qc.invalidateQueries({ queryKey: ['audit-logs', companyId] });
      toast.success('Configuração fiscal salva.');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao salvar a configuração fiscal.'),
  });

  const upload = useMutation({
    mutationFn: () => settingsService.uploadFiscalCertificate(companyId!, file!, password),
    onSuccess: () => {
      setFile(null);
      setPassword('');
      void qc.invalidateQueries({ queryKey: ['fiscal-certificate', companyId] });
      void qc.invalidateQueries({ queryKey: ['audit-logs', companyId] });
      toast.success('Certificado A1 conferido e salvo.');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao enviar o certificado.'),
  });

  if (isLoading || !f) {
    return (
      <div className="flex justify-center py-10">
        <Loader2 className="h-5 w-5 animate-spin text-brand-600" />
      </div>
    );
  }

  const days = cert ? daysUntil(cert.valid_until) : null;

  return (
    <div className="space-y-6">
      {/* Certificado digital */}
      <div className="erp-card p-5">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
              <FileKey2 className="h-4 w-4 text-brand-600" /> Certificado digital A1 — {activeCompany?.trade_name}
            </h3>
            <p className="text-xs text-slate-500">
              Arquivo .pfx ou .p12 do e-CNPJ desta empresa. Fica criptografado no servidor: ninguém consegue baixar o arquivo nem ver a senha.
            </p>
          </div>
          {cert && days !== null && (
            <Badge variant={days < 0 ? 'danger' : days <= 30 ? 'warning' : 'success'}>
              {days < 0 ? 'Vencido' : days <= 30 ? `Vence em ${days} dia${days === 1 ? '' : 's'}` : 'Válido'}
            </Badge>
          )}
        </div>

        {loadingCert ? (
          <Loader2 className="h-4 w-4 animate-spin text-brand-600" />
        ) : cert ? (
          <dl className="mb-4 grid grid-cols-1 gap-3 rounded-lg bg-slate-50 p-3 text-sm sm:grid-cols-3 dark:bg-slate-900">
            <div>
              <dt className="text-xs text-slate-500">Titular</dt>
              <dd className="font-medium text-slate-900 dark:text-white">{cert.subject_name}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">CNPJ</dt>
              <dd className="font-medium text-slate-900 dark:text-white">{cert.cert_cnpj ? formatCnpj(cert.cert_cnpj) : '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Validade</dt>
              <dd className="font-medium text-slate-900 dark:text-white">
                {formatDateBR(cert.valid_from)} a {formatDateBR(cert.valid_until)}
              </dd>
            </div>
          </dl>
        ) : (
          <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
            Nenhum certificado enviado. Sem ele esta empresa não emite nota pelo sistema.
          </p>
        )}

        {canUpdate && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              upload.mutate();
            }}
            className="grid grid-cols-1 items-end gap-4 md:grid-cols-3"
          >
            <div>
              <label className="erp-label" htmlFor="cert-file">{cert ? 'Trocar certificado (.pfx)' : 'Arquivo do certificado (.pfx)'}</label>
              <input
                id="cert-file"
                type="file"
                accept=".pfx,.p12,application/x-pkcs12"
                className="erp-input"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </div>
            <div>
              <label className="erp-label" htmlFor="cert-pass">Senha do certificado</label>
              <input
                id="cert-pass"
                type="password"
                autoComplete="new-password"
                className="erp-input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <button type="submit" className="erp-btn-primary" disabled={!file || !password || upload.isPending}>
              {upload.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              Enviar e conferir
            </button>
          </form>
        )}
      </div>

      {/* Dados fiscais */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
        className="space-y-6"
      >
        <fieldset disabled={!canUpdate} className="erp-card space-y-4 p-5">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Emissão</h3>
            <p className="text-xs text-slate-500">
              CNPJ, inscrição estadual e municipal vêm da aba Empresas. Comece em homologação: as notas de teste não têm valor fiscal.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
            <div>
              <label className="erp-label" htmlFor="fx-provider">Como as notas são emitidas</label>
              <select id="fx-provider" className="erp-input" value={f.fiscal_provider} onChange={(e) => set('fiscal_provider', e.target.value as FiscalForm['fiscal_provider'])}>
                <option value="external">Registro manual (emitida fora do sistema)</option>
                <option value="direct">Pelo sistema, com o certificado A1</option>
              </select>
            </div>
            <div>
              <label className="erp-label" htmlFor="fx-env">Ambiente</label>
              <select id="fx-env" className="erp-input" value={f.fiscal_environment} onChange={(e) => set('fiscal_environment', e.target.value as FiscalForm['fiscal_environment'])}>
                <option value="homologation">Homologação (testes)</option>
                <option value="production">Produção (vale como nota)</option>
              </select>
            </div>
            <div>
              <label className="erp-label" htmlFor="fx-regime">Regime tributário</label>
              <select id="fx-regime" className="erp-input" value={f.tax_regime} onChange={(e) => set('tax_regime', e.target.value as FiscalForm['tax_regime'])}>
                <option value="">Selecione…</option>
                <option value="simples_nacional">Simples Nacional (ME/EPP)</option>
                <option value="mei">MEI</option>
                <option value="normal">Lucro Presumido / Real</option>
              </select>
            </div>
            <div>
              <label className="erp-label" htmlFor="fx-ibge">Código IBGE do município</label>
              <input id="fx-ibge" className="erp-input" inputMode="numeric" maxLength={7} placeholder="Ex.: 3549805" value={f.city_ibge_code} onChange={(e) => set('city_ibge_code', e.target.value)} />
            </div>
          </div>
        </fieldset>

        <fieldset disabled={!canUpdate} className="erp-card space-y-4 p-5">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">NFS-e — serviço (Emissor Nacional)</h3>
            <p className="text-xs text-slate-500">Montagem, manutenção, frete municipal e demais serviços.</p>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-5">
            <div className="md:col-span-2">
              <label className="erp-label" htmlFor="fx-svc">Código do serviço (tributação nacional)</label>
              <input id="fx-svc" className="erp-input" placeholder="Ex.: 14.01.01 ou 14.01.01.000" value={f.nfse_service_code} onChange={(e) => set('nfse_service_code', e.target.value)} />
            </div>
            <div>
              <label className="erp-label" htmlFor="fx-iss">Alíquota do ISS (%)</label>
              <input id="fx-iss" className="erp-input" inputMode="decimal" placeholder="Ex.: 3" value={f.nfse_iss_rate} onChange={(e) => set('nfse_iss_rate', e.target.value)} />
            </div>
            {f.tax_regime === 'simples_nacional' && (
              <div className="md:col-span-2">
                <label className="erp-label" htmlFor="fx-sn">Tributos do Simples na nota (%)</label>
                <input id="fx-sn" className="erp-input" inputMode="decimal" placeholder="Percentual do DAS" value={f.nfse_simples_rate} onChange={(e) => set('nfse_simples_rate', e.target.value)} />
              </div>
            )}
            <div>
              <label className="erp-label" htmlFor="fx-nfse-serie">Série</label>
              <input id="fx-nfse-serie" type="number" min={1} className="erp-input" value={f.nfse_series} onChange={(e) => set('nfse_series', e.target.value)} />
            </div>
            <div>
              <label className="erp-label" htmlFor="fx-nfse-num">Próximo número (DPS)</label>
              <input id="fx-nfse-num" type="number" min={1} className="erp-input" value={f.nfse_next_number} onChange={(e) => set('nfse_next_number', e.target.value)} />
            </div>
            <div className="md:col-span-5">
              <label className="erp-label" htmlFor="fx-note">Texto complementar (sai no fim de toda NFS-e)</label>
              <textarea id="fx-note" rows={2} className="erp-input" placeholder="Ex.: dados bancários, PIX, observações fixas" value={f.nfse_note_text} onChange={(e) => set('nfse_note_text', e.target.value)} />
            </div>
          </div>
        </fieldset>

        <fieldset disabled={!canUpdate} className="erp-card space-y-4 p-5">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">NF-e — produto (SEFAZ)</h3>
            <p className="text-xs text-slate-500">Venda de implementos e peças. A emissão de NF-e ainda vai exigir NCM e CFOP no cadastro de cada produto.</p>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
            <div>
              <label className="erp-label" htmlFor="fx-nfe-serie">Série</label>
              <input id="fx-nfe-serie" type="number" min={1} className="erp-input" value={f.nfe_series} onChange={(e) => set('nfe_series', e.target.value)} />
            </div>
            <div>
              <label className="erp-label" htmlFor="fx-nfe-num">Próximo número</label>
              <input id="fx-nfe-num" type="number" min={1} className="erp-input" value={f.nfe_next_number} onChange={(e) => set('nfe_next_number', e.target.value)} />
            </div>
          </div>
        </fieldset>

        {canUpdate && (
          <div className="flex justify-end">
            <button type="submit" className="erp-btn-primary" disabled={save.isPending}>
              {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Salvar configuração fiscal
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
