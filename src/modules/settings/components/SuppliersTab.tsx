import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Edit2, Loader2, Plus, Search } from 'lucide-react';
import { useCompany } from '@/contexts/CompanyContext';
import { useToast } from '@/contexts/ToastContext';
import { Modal } from '@/components/ui/Modal';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/feedback/EmptyState';
import { settingsService, type SupplierRow } from '@/modules/settings/services/settingsService';
import { formatCpfCnpj, onlyDigits } from '@/utils/formatters';
import { useCnpjLookup } from '@/hooks/useCnpjLookup';

const supplierSchema = z.object({
  name: z.string().min(2, 'Informe a razão social ou nome.'),
  trade_name: z.string().optional(),
  document: z.string().refine((v) => {
    const len = onlyDigits(v).length;
    return len === 11 || len === 14;
  }, 'Informe um CPF (11 dígitos) ou CNPJ (14 dígitos).'),
  email: z.string().email('E-mail inválido.').optional().or(z.literal('')),
  phone: z.string().optional(),
  default_payment_terms: z.string().optional(),
  notes: z.string().optional(),
  is_active: z.boolean(),
});

type SupplierForm = z.infer<typeof supplierSchema>;

export function SuppliersTab() {
  const { activeCompany, hasPermission } = useCompany();
  const toast = useToast();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SupplierRow | null>(null);

  const canCreate = hasPermission('settings', 'create');
  const canUpdate = hasPermission('settings', 'update');

  const { data: suppliers = [], isLoading } = useQuery({
    queryKey: ['suppliers', activeCompany?.id],
    queryFn: () => settingsService.listSuppliers(activeCompany!.id),
    enabled: Boolean(activeCompany?.id),
  });

  const form = useForm<SupplierForm>({
    resolver: zodResolver(supplierSchema),
    defaultValues: { is_active: true },
  });

  const saveMutation = useMutation({
    mutationFn: (values: SupplierForm) =>
      settingsService.saveSupplier(activeCompany!.id, {
        id: editing?.id,
        ...values,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['suppliers', activeCompany?.id] });
      toast.success(editing ? 'Fornecedor atualizado.' : 'Fornecedor cadastrado.');
      setModalOpen(false);
      setEditing(null);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao salvar fornecedor.'),
  });

  // Só preenche o que veio da Receita; e-mail e telefone já digitados são mantidos.
  const cnpj = useCnpjLookup();
  const lookupCnpj = (value: string) =>
    cnpj.lookup(value, () => form.getValues('document'), (d) => {
      form.setValue('name', d.legalName, { shouldValidate: true });
      form.setValue('trade_name', d.tradeName);
      if (!form.getValues('email') && d.email) form.setValue('email', d.email);
      if (!form.getValues('phone') && d.phone) form.setValue('phone', d.phone);
    });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return suppliers;
    return suppliers.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.trade_name ?? '').toLowerCase().includes(q) ||
        s.document.includes(onlyDigits(q) || q),
    );
  }, [suppliers, search]);

  const openNew = () => {
    setEditing(null);
    form.reset({
      name: '',
      trade_name: '',
      document: '',
      email: '',
      phone: '',
      default_payment_terms: '30 dias',
      notes: '',
      is_active: true,
    });
    setModalOpen(true);
  };

  const openEdit = (row: SupplierRow) => {
    setEditing(row);
    form.reset({
      name: row.name,
      trade_name: row.trade_name ?? '',
      document: formatCpfCnpj(row.document),
      email: row.email ?? '',
      phone: row.phone ?? '',
      default_payment_terms: row.default_payment_terms ?? '',
      notes: row.notes ?? '',
      is_active: row.is_active,
    });
    setModalOpen(true);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar fornecedor por nome ou CNPJ..."
            className="erp-input pl-9"
          />
        </div>

        {canCreate && (
          <button type="button" onClick={openNew} className="erp-btn-primary">
            <Plus className="h-4 w-4" />
            Novo Fornecedor
          </button>
        )}
      </div>

      {isLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          title="Nenhum fornecedor encontrado"
          description="Cadastre fornecedores para vincular a compras, manutenções de frota e contas a pagar."
          action={
            canCreate ? (
              <button type="button" onClick={openNew} className="erp-btn-primary">
                <Plus className="h-4 w-4" />
                Cadastrar primeiro fornecedor
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="erp-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">Fornecedor</th>
                  <th className="px-4 py-3">CNPJ / CPF</th>
                  <th className="px-4 py-3">Condição Padrão</th>
                  <th className="px-4 py-3">Contato</th>
                  <th className="px-4 py-3">Status</th>
                  {canUpdate && <th className="px-4 py-3 text-right">Ações</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900 dark:text-white">{row.name}</p>
                      {row.trade_name && (
                        <p className="text-xs text-slate-500">{row.trade_name}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600 dark:text-slate-300">
                      {formatCpfCnpj(row.document)}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                      {row.default_payment_terms || '—'}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                      <p>{row.email || '—'}</p>
                      <p className="text-slate-400">{row.phone || ''}</p>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={row.is_active ? 'success' : 'neutral'}>
                        {row.is_active ? 'Ativo' : 'Inativo'}
                      </Badge>
                    </td>
                    {canUpdate && (
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => openEdit(row)}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-brand-600 dark:hover:bg-slate-800"
                          title="Editar fornecedor"
                        >
                          <Edit2 className="h-4 w-4" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Editar Fornecedor' : 'Novo Fornecedor'}
      >
        <form onSubmit={form.handleSubmit((v) => saveMutation.mutate(v))} className="space-y-4">
          <div>
            <label className="erp-label">Razão Social / Nome *</label>
            <input className="erp-input" {...form.register('name')} />
            {form.formState.errors.name && (
              <p className="mt-1 text-xs text-red-600">{form.formState.errors.name.message}</p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="erp-label">Nome Fantasia</label>
              <input className="erp-input" {...form.register('trade_name')} />
            </div>
            <div>
              <label className="erp-label">CNPJ / CPF *</label>
              <div className="relative">
                <input
                  className="erp-input"
                  placeholder="00.000.000/0001-00"
                  {...form.register('document', {
                    onChange: (e) => {
                      form.setValue('document', formatCpfCnpj(e.target.value));
                      const digits = onlyDigits(e.target.value);
                      if (digits !== onlyDigits(editing?.document ?? '')) void lookupCnpj(digits);
                    },
                  })}
                />
                {cnpj.busy && <Loader2 className="absolute right-3 top-3 h-4 w-4 animate-spin text-brand-600" />}
              </div>
              {form.formState.errors.document && (
                <p className="mt-1 text-xs text-red-600">{form.formState.errors.document.message}</p>
              )}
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

          <div>
            <label className="erp-label">Condição de Pagamento Padrão</label>
            <input
              className="erp-input"
              placeholder="Ex: 30/60 dias, Boleto 28 dias, PIX à vista"
              {...form.register('default_payment_terms')}
            />
          </div>

          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
            <input type="checkbox" className="rounded border-slate-300" {...form.register('is_active')} />
            Fornecedor ativo
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="erp-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={saveMutation.isPending} className="erp-btn-primary">
              {saveMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Salvar
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
