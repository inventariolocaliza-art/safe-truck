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
import { settingsService, type CustomerRow } from '@/modules/settings/services/settingsService';
import { formatCpfCnpj, formatCurrencyBRL, onlyDigits } from '@/utils/formatters';

const customerSchema = z.object({
  person_type: z.enum(['PF', 'PJ']),
  name: z.string().min(2, 'Informe o nome ou razão social.'),
  trade_name: z.string().optional(),
  document: z.string().refine((v) => {
    const len = onlyDigits(v).length;
    return len === 11 || len === 14;
  }, 'Informe um CPF (11 dígitos) ou CNPJ (14 dígitos).'),
  email: z.string().email('E-mail inválido.').optional().or(z.literal('')),
  phone: z.string().optional(),
  credit_limit: z.coerce.number().min(0, 'Valor deve ser maior ou igual a zero.'),
  notes: z.string().optional(),
  address: z.object({
    zip: z.string().optional(),
    street: z.string().optional(),
    number: z.string().optional(),
    district: z.string().optional(),
    city: z.string().optional(),
    state: z.string().max(2).optional(),
  }),
  is_active: z.boolean(),
});

type CustomerForm = z.infer<typeof customerSchema>;
const emptyAddress = { zip: '', street: '', number: '', district: '', city: '', state: '' };

type CnpjData = {
  razao_social: string;
  nome_fantasia: string | null;
  email: string | null;
  ddd_telefone_1: string | null;
  descricao_situacao_cadastral: string;
};

// dados públicos da Receita via BrasilAPI (gratuita, sem chave)
async function fetchCnpj(cnpj: string): Promise<CnpjData> {
  try {
    const res = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`);
    if (res.ok) return await res.json();
    if (res.status === 404) throw new Error('CNPJ não encontrado na Receita.');
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('CNPJ não')) throw err;
    // BrasilAPI cai/limita com frequência (vira "Failed to fetch" sem CORS): tenta a CNPJá
  }
  const res = await fetch(`https://open.cnpja.com/office/${cnpj}`).catch(() => null);
  if (!res?.ok) throw new Error(res?.status === 404 ? 'CNPJ não encontrado na Receita.' : 'Consulta de CNPJ indisponível agora. Preencha manualmente.');
  const d = await res.json();
  const phone = d.phones?.[0];
  return {
    razao_social: d.company?.name ?? '',
    nome_fantasia: d.alias ?? null,
    email: d.emails?.[0]?.address ?? null,
    ddd_telefone_1: phone ? `${phone.area}${phone.number}` : null,
    descricao_situacao_cadastral: String(d.status?.text ?? '').toUpperCase(),
  };
}

export function CustomersTab() {
  const { activeCompany, hasPermission } = useCompany();
  const toast = useToast();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CustomerRow | null>(null);
  const [lookingUp, setLookingUp] = useState(false);

  const canCreate = hasPermission('settings', 'create');
  const canUpdate = hasPermission('settings', 'update');

  const { data: customers = [], isLoading } = useQuery({
    queryKey: ['customers', activeCompany?.id],
    queryFn: () => settingsService.listCustomers(activeCompany!.id),
    enabled: Boolean(activeCompany?.id),
  });

  const form = useForm<CustomerForm>({
    resolver: zodResolver(customerSchema),
    defaultValues: {
      person_type: 'PJ',
      credit_limit: 0,
      address: emptyAddress,
      is_active: true,
    },
  });

  const saveMutation = useMutation({
    mutationFn: (values: CustomerForm) =>
      settingsService.saveCustomer(activeCompany!.id, {
        id: editing?.id,
        ...values,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['customers', activeCompany?.id] });
      toast.success(editing ? 'Cliente atualizado.' : 'Cliente cadastrado.');
      setModalOpen(false);
      setEditing(null);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao salvar cliente.'),
  });

  const lookupCnpj = async (cnpj: string) => {
    setLookingUp(true);
    try {
      const d = await fetchCnpj(cnpj);
      if (onlyDigits(form.getValues('document')) !== cnpj) return; // usuário mudou o número durante a consulta
      form.setValue('person_type', 'PJ');
      form.setValue('name', d.razao_social, { shouldValidate: true });
      form.setValue('trade_name', d.nome_fantasia ?? '');
      if (!form.getValues('email') && d.email) form.setValue('email', d.email.toLowerCase());
      if (!form.getValues('phone') && d.ddd_telefone_1) form.setValue('phone', d.ddd_telefone_1);
      if (d.descricao_situacao_cadastral !== 'ATIVA') {
        toast.error(`Atenção: CNPJ com situação ${d.descricao_situacao_cadastral} na Receita.`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao consultar CNPJ.');
    } finally {
      setLookingUp(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.trade_name ?? '').toLowerCase().includes(q) ||
        c.document.includes(onlyDigits(q) || q),
    );
  }, [customers, search]);

  const openNew = () => {
    setEditing(null);
    form.reset({
      person_type: 'PJ',
      name: '',
      trade_name: '',
      document: '',
      email: '',
      phone: '',
      credit_limit: 0,
      notes: '',
      address: emptyAddress,
      is_active: true,
    });
    setModalOpen(true);
  };

  const openEdit = (row: CustomerRow) => {
    setEditing(row);
    form.reset({
      person_type: row.person_type,
      name: row.name,
      trade_name: row.trade_name ?? '',
      document: formatCpfCnpj(row.document),
      email: row.email ?? '',
      phone: row.phone ?? '',
      credit_limit: Number(row.credit_limit),
      notes: row.notes ?? '',
      address: { ...emptyAddress, ...((row.address_json ?? {}) as Partial<typeof emptyAddress>) },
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
            placeholder="Buscar cliente por nome ou CPF/CNPJ..."
            className="erp-input pl-9"
          />
        </div>

        {canCreate && (
          <button type="button" onClick={openNew} className="erp-btn-primary">
            <Plus className="h-4 w-4" />
            Novo Cliente
          </button>
        )}
      </div>

      {isLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          title="Nenhum cliente encontrado"
          description="Cadastre os clientes desta empresa para utilizar em orçamentos, pedidos e contas a receber."
          action={
            canCreate ? (
              <button type="button" onClick={openNew} className="erp-btn-primary">
                <Plus className="h-4 w-4" />
                Cadastrar primeiro cliente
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
                  <th className="px-4 py-3">Cliente</th>
                  <th className="px-4 py-3">CPF / CNPJ</th>
                  <th className="px-4 py-3">Contato</th>
                  <th className="px-4 py-3 text-right">Limite Crédito</th>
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
                      <p>{row.email || '—'}</p>
                      <p className="text-slate-400">{row.phone || ''}</p>
                    </td>
                    <td className="px-4 py-3 text-right font-medium text-slate-700 dark:text-slate-200">
                      {formatCurrencyBRL(Number(row.credit_limit))}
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
                          title="Editar cliente"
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
        title={editing ? 'Editar Cliente' : 'Novo Cliente'}
      >
        <form onSubmit={form.handleSubmit((v) => saveMutation.mutate(v))} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="erp-label">Tipo *</label>
              <select className="erp-input" {...form.register('person_type')}>
                <option value="PJ">Pessoa Jurídica</option>
                <option value="PF">Pessoa Física</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="erp-label">CPF / CNPJ *</label>
              <div className="relative">
                <input
                  className="erp-input"
                  placeholder="00.000.000/0001-00"
                  {...form.register('document', {
                    onChange: (e) => {
                      form.setValue('document', formatCpfCnpj(e.target.value));
                      const digits = onlyDigits(e.target.value);
                      if (digits.length === 14 && !editing) void lookupCnpj(digits);
                    },
                  })}
                />
                {lookingUp && (
                  <Loader2 className="absolute right-3 top-3 h-4 w-4 animate-spin text-brand-600" />
                )}
              </div>
              {form.formState.errors.document && (
                <p className="mt-1 text-xs text-red-600">{form.formState.errors.document.message}</p>
              )}
            </div>
          </div>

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
              <label className="erp-label">Limite de Crédito (R$)</label>
              <input type="number" step="0.01" className="erp-input" {...form.register('credit_limit')} />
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

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div>
              <label className="erp-label">CEP</label>
              <input className="erp-input" placeholder="00000-000" {...form.register('address.zip')} />
            </div>
            <div className="sm:col-span-2">
              <label className="erp-label">Endereço</label>
              <input className="erp-input" placeholder="Rua, avenida..." {...form.register('address.street')} />
            </div>
            <div>
              <label className="erp-label">Número</label>
              <input className="erp-input" {...form.register('address.number')} />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="erp-label">Bairro</label>
              <input className="erp-input" {...form.register('address.district')} />
            </div>
            <div>
              <label className="erp-label">Cidade</label>
              <input className="erp-input" {...form.register('address.city')} />
            </div>
            <div>
              <label className="erp-label">UF</label>
              <input className="erp-input uppercase" maxLength={2} {...form.register('address.state')} />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
            <input type="checkbox" className="rounded border-slate-300" {...form.register('is_active')} />
            Cliente ativo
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
