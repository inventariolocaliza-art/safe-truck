import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Edit2, Loader2 } from 'lucide-react';
import { useCompany } from '@/contexts/CompanyContext';
import { useToast } from '@/contexts/ToastContext';
import { Modal } from '@/components/ui/Modal';
import { Badge } from '@/components/ui/Badge';
import { settingsService } from '@/modules/settings/services/settingsService';
import { getCompanyLogo } from '@/utils/companyBrand';
import { formatCnpj, onlyDigits } from '@/utils/formatters';
import { useCnpjLookup } from '@/hooks/useCnpjLookup';
import type { CompanyRow } from '@/types/common';

const companyEditSchema = z.object({
  legal_name: z.string().min(3, 'Informe a razão social.'),
  trade_name: z.string().min(2, 'Informe o nome fantasia.'),
  cnpj: z.string().refine((v) => onlyDigits(v).length === 14, 'CNPJ deve ter 14 dígitos.'),
  state_registration: z.string().optional(),
  municipal_registration: z.string().optional(),
  email: z.string().email('E-mail inválido.').optional().or(z.literal('')),
  phone: z.string().optional(),
});

type CompanyEditForm = z.infer<typeof companyEditSchema>;

export function CompaniesTab() {
  const { memberships, activeCompany, hasPermission, refreshCompanies } = useCompany();
  const toast = useToast();
  const [editing, setEditing] = useState<CompanyRow | null>(null);
  const [saving, setSaving] = useState(false);

  const canUpdate = hasPermission('settings', 'update');

  const form = useForm<CompanyEditForm>({
    resolver: zodResolver(companyEditSchema),
  });

  // CNPJ trocado: razão social e fantasia vêm da Receita; e-mail e telefone já digitados são mantidos.
  const cnpj = useCnpjLookup();
  const lookupCnpj = (value: string) =>
    cnpj.lookup(value, () => form.getValues('cnpj'), (d) => {
      form.setValue('legal_name', d.legalName, { shouldValidate: true });
      if (d.tradeName) form.setValue('trade_name', d.tradeName, { shouldValidate: true });
      if (!form.getValues('email') && d.email) form.setValue('email', d.email);
      if (!form.getValues('phone') && d.phone) form.setValue('phone', d.phone);
    });

  const openEdit = (company: CompanyRow) => {
    setEditing(company);
    form.reset({
      legal_name: company.legal_name,
      trade_name: company.trade_name,
      cnpj: formatCnpj(company.cnpj),
      state_registration: company.state_registration ?? '',
      municipal_registration: company.municipal_registration ?? '',
      email: company.email ?? '',
      phone: company.phone ?? '',
    });
  };

  const onSubmit = async (values: CompanyEditForm) => {
    if (!editing) return;
    setSaving(true);
    try {
      await settingsService.updateCompany(editing.id, {
        legal_name: values.legal_name,
        trade_name: values.trade_name,
        cnpj: values.cnpj,
        state_registration: values.state_registration || null,
        municipal_registration: values.municipal_registration || null,
        email: values.email || null,
        phone: values.phone || null,
      });
      await refreshCompanies();
      toast.success('Dados da empresa atualizados com sucesso.');
      setEditing(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao atualizar empresa.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-semibold text-slate-900 dark:text-white">
          Empresas do Grupo (Eleva Truck &amp; Safe Truck)
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          O sistema opera exclusivamente para as duas empresas abaixo, com isolamento de dados e
          numeração sequencial própria por CNPJ.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {memberships.map(({ company, role }) => {
          const logo = getCompanyLogo(company);
          const isCurrent = company.id === activeCompany?.id;
          return (
            <div key={company.id} className="erp-card p-5">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="overflow-hidden rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
                    <img src={logo.src} alt={logo.alt} className="h-9 w-auto object-contain" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        {company.trade_name}
                      </h3>
                      {isCurrent && <Badge variant="info">Ativa</Badge>}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{company.legal_name}</p>
                  </div>
                </div>

                {canUpdate && (
                  <button
                    type="button"
                    onClick={() => openEdit(company)}
                    className="erp-btn-secondary px-3 py-1.5 text-xs"
                  >
                    <Edit2 className="h-3.5 w-3.5" />
                    Editar
                  </button>
                )}
              </div>

              <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 text-xs dark:border-slate-800">
                <div>
                  <dt className="text-slate-500">CNPJ</dt>
                  <dd className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                    {formatCnpj(company.cnpj)}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Seu Perfil</dt>
                  <dd className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                    {role.name}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">E-mail</dt>
                  <dd className="mt-0.5 text-slate-700 dark:text-slate-300">
                    {company.email || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Telefone</dt>
                  <dd className="mt-0.5 text-slate-700 dark:text-slate-300">
                    {company.phone || '—'}
                  </dd>
                </div>
              </dl>
            </div>
          );
        })}
      </div>

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={`Editar Empresa — ${editing?.trade_name ?? ''}`}
        description="Atualize os dados fiscais e cadastrais utilizados em orçamentos, pedidos e notas."
      >
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
          <div>
            <label className="erp-label">Razão Social *</label>
            <input className="erp-input" {...form.register('legal_name')} />
            {form.formState.errors.legal_name && (
              <p className="mt-1 text-xs text-red-600">{form.formState.errors.legal_name.message}</p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="erp-label">Nome Fantasia *</label>
              <input className="erp-input" {...form.register('trade_name')} />
              {form.formState.errors.trade_name && (
                <p className="mt-1 text-xs text-red-600">{form.formState.errors.trade_name.message}</p>
              )}
            </div>
            <div>
              <label className="erp-label">CNPJ *</label>
              <div className="relative">
                <input
                  className="erp-input"
                  {...form.register('cnpj', {
                    onChange: (e) => {
                      form.setValue('cnpj', formatCnpj(e.target.value));
                      const digits = onlyDigits(e.target.value);
                      if (digits !== onlyDigits(editing?.cnpj ?? '')) void lookupCnpj(digits);
                    },
                  })}
                />
                {cnpj.busy && <Loader2 className="absolute right-3 top-3 h-4 w-4 animate-spin text-brand-600" />}
              </div>
              {form.formState.errors.cnpj && (
                <p className="mt-1 text-xs text-red-600">{form.formState.errors.cnpj.message}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="erp-label">Inscrição Estadual</label>
              <input className="erp-input" {...form.register('state_registration')} />
            </div>
            <div>
              <label className="erp-label">Inscrição Municipal</label>
              <input className="erp-input" {...form.register('municipal_registration')} />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="erp-label">E-mail</label>
              <input type="email" className="erp-input" {...form.register('email')} />
            </div>
            <div>
              <label className="erp-label">Telefone</label>
              <input className="erp-input" {...form.register('phone')} />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setEditing(null)} className="erp-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={saving} className="erp-btn-primary">
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Salvar alterações
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
