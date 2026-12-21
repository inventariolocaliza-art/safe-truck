import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit2, Loader2, Shield, UserPlus } from 'lucide-react';
import { useCompany } from '@/contexts/CompanyContext';
import { useToast } from '@/contexts/ToastContext';
import { Modal } from '@/components/ui/Modal';
import { Badge } from '@/components/ui/Badge';
import {
  settingsService,
  type CompanyMemberItem,
  type PermissionRow,
  type RoleRow,
} from '@/modules/settings/services/settingsService';
import { formatCurrencyBRL } from '@/utils/formatters';

const MODULE_LABELS: Record<string, string> = {
  dashboard: 'Dashboard',
  quotes: 'Orçamentos',
  purchase_orders: 'Ordens de Serviço (OS)',
  purchases: 'Compras',
  inventory: 'Estoque',
  financial: 'Financeiro',
  billing: 'Faturamento & NF',
  fleet: 'Frotas',
  expenses: 'Despesas (PWA)',
  settings: 'Configurações',
};

const ACTION_LABELS: Record<string, string> = {
  read: 'Visualizar',
  create: 'Criar',
  update: 'Editar',
  delete: 'Excluir',
  approve: 'Aprovar',
  export: 'Exportar',
};

// Pedido do cliente: senha inicial padrão; o usuário é obrigado a trocar no primeiro acesso.
const DEFAULT_PASSWORD = '123456';

export function UsersAndRolesTab() {
  const { activeCompany, memberships, hasPermission } = useCompany();
  const toast = useToast();
  const qc = useQueryClient();

  const canCreate = hasPermission('settings', 'create');
  const canUpdate = hasPermission('settings', 'update');

  // Edição de membro
  const [editingMember, setEditingMember] = useState<CompanyMemberItem | null>(null);
  const [memberRoleId, setMemberRoleId] = useState('');
  const [memberDeptId, setMemberDeptId] = useState('');
  const [memberLimit, setMemberLimit] = useState('0');
  const [memberActive, setMemberActive] = useState(true);

  // Novo usuário via Edge Function
  const [createUserModal, setCreateUserModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState(DEFAULT_PASSWORD);
  const [newCompanyId, setNewCompanyId] = useState('');
  const [newRoleId, setNewRoleId] = useState('');
  const [newDeptId, setNewDeptId] = useState('');
  const [newLimit, setNewLimit] = useState('0');

  // Perfis customizados
  const [roleModal, setRoleModal] = useState(false);
  const [editingRole, setEditingRole] = useState<RoleRow | null>(null);
  const [roleName, setRoleName] = useState('');
  const [roleDesc, setRoleDesc] = useState('');
  const [selectedPermIds, setSelectedPermIds] = useState<Set<string>>(new Set());

  const { data: members = [], isLoading: loadingMembers } = useQuery({
    queryKey: ['company-members', activeCompany?.id],
    queryFn: () => settingsService.listMembers(activeCompany!.id),
    enabled: Boolean(activeCompany?.id),
  });

  const { data: roles = [] } = useQuery({
    queryKey: ['roles', activeCompany?.id],
    queryFn: () => settingsService.listRoles(activeCompany!.id),
    enabled: Boolean(activeCompany?.id),
  });

  const { data: departments = [] } = useQuery({
    queryKey: ['departments', activeCompany?.id],
    queryFn: () => settingsService.listDepartments(activeCompany!.id),
    enabled: Boolean(activeCompany?.id),
  });

  // Perfis/departamentos da empresa escolhida no modal de novo usuário (podem diferir da ativa)
  const { data: newRoles = [] } = useQuery({
    queryKey: ['roles', newCompanyId],
    queryFn: () => settingsService.listRoles(newCompanyId),
    enabled: createUserModal && Boolean(newCompanyId),
  });

  const { data: newDepartments = [] } = useQuery({
    queryKey: ['departments', newCompanyId],
    queryFn: () => settingsService.listDepartments(newCompanyId),
    enabled: createUserModal && Boolean(newCompanyId),
  });

  const effectiveNewRoleId = newRoles.some((r) => r.id === newRoleId) ? newRoleId : (newRoles[0]?.id ?? '');

  const { data: allPermissions = [] } = useQuery({
    queryKey: ['all-permissions'],
    queryFn: () => settingsService.listAllPermissions(),
  });

  const permsByModule = useMemo(() => {
    const map = new Map<string, PermissionRow[]>();
    for (const perm of allPermissions) {
      const list = map.get(perm.module) ?? [];
      list.push(perm);
      map.set(perm.module, list);
    }
    return Array.from(map.entries());
  }, [allPermissions]);

  const updateMemberMutation = useMutation({
    mutationFn: () =>
      settingsService.updateMember(activeCompany!.id, editingMember!.id, {
        role_id: memberRoleId,
        department_id: memberDeptId || null,
        expense_monthly_limit: Number(memberLimit) || 0,
        is_active: memberActive,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['company-members', activeCompany?.id] });
      toast.success('Vínculo do usuário atualizado.');
      setEditingMember(null);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao atualizar vínculo.'),
  });

  const createUserMutation = useMutation({
    mutationFn: () =>
      settingsService.createUserViaEdgeFunction({
        email: newEmail,
        fullName: newName,
        password: newPassword,
        companyId: newCompanyId,
        roleId: effectiveNewRoleId,
        departmentId: newDeptId || null,
        expenseMonthlyLimit: Number(newLimit) || 0,
      }),
    onSuccess: (data) => {
      void qc.invalidateQueries({ queryKey: ['company-members', newCompanyId] });
      toast.success(data?.existing ? 'Usuário já existente vinculado à empresa.' : 'Usuário criado. No primeiro acesso ele troca a senha.');
      setCreateUserModal(false);
      setNewName('');
      setNewEmail('');
      setNewPassword(DEFAULT_PASSWORD);
    },
    onError: (err) =>
      toast.error(
        err instanceof Error
          ? `${err.message} (Verifique se a Edge Function admin-users foi implantada no Supabase)`
          : 'Erro ao criar usuário.',
      ),
  });

  const saveRoleMutation = useMutation({
    mutationFn: async () => {
      const ids = Array.from(selectedPermIds);
      if (editingRole) {
        await settingsService.updateCustomRolePermissions(editingRole.id, ids);
      } else {
        await settingsService.createCustomRole(activeCompany!.id, {
          name: roleName,
          description: roleDesc,
          permissionIds: ids,
        });
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['roles', activeCompany?.id] });
      toast.success(editingRole ? 'Permissões do perfil atualizadas.' : 'Perfil customizado criado.');
      setRoleModal(false);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao salvar perfil.'),
  });

  const openEditMember = (m: CompanyMemberItem) => {
    setEditingMember(m);
    setMemberRoleId(m.role_id);
    setMemberDeptId(m.department_id ?? '');
    setMemberLimit(String(m.expense_monthly_limit ?? 0));
    setMemberActive(m.is_active);
  };

  const openRoleModal = async (role?: RoleRow) => {
    setEditingRole(role ?? null);
    setRoleName(role?.name ?? '');
    setRoleDesc(role?.description ?? '');
    if (role) {
      const ids = await settingsService.listRolePermissionIds(role.id);
      setSelectedPermIds(new Set(ids));
    } else {
      setSelectedPermIds(new Set());
    }
    setRoleModal(true);
  };

  const togglePerm = (id: string) => {
    setSelectedPermIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="space-y-6">
      {/* Usuários */}
      <div className="erp-card p-5">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Usuários Vinculados a {activeCompany?.trade_name}
            </h3>
            <p className="text-xs text-slate-500">
              Controle de perfil de acesso, departamento e limite mensal de despesas.
            </p>
          </div>
          {canCreate && (
            <button
              type="button"
              onClick={() => {
                setNewCompanyId(activeCompany?.id ?? '');
                setNewRoleId('');
                setNewDeptId('');
                setCreateUserModal(true);
              }}
              className="erp-btn-primary text-xs"
            >
              <UserPlus className="h-4 w-4" />
              Novo Usuário
            </button>
          )}
        </div>

        {loadingMembers ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-brand-600" />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-900/60">
                <tr>
                  <th className="px-3 py-2.5">Usuário</th>
                  <th className="px-3 py-2.5">Perfil</th>
                  <th className="px-3 py-2.5">Departamento</th>
                  <th className="px-3 py-2.5 text-right">Limite Despesas/Mês</th>
                  <th className="px-3 py-2.5">Status</th>
                  {canUpdate && <th className="px-3 py-2.5 text-right">Ações</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {members.map((m) => (
                  <tr key={m.id}>
                    <td className="px-3 py-2.5">
                      <p className="font-medium text-slate-900 dark:text-white">
                        {m.profile?.full_name || '—'}
                      </p>
                      <p className="text-xs text-slate-500">{m.profile?.email}</p>
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge variant="info">{m.role?.name || '—'}</Badge>
                    </td>
                    <td className="px-3 py-2.5 text-xs text-slate-600 dark:text-slate-300">
                      {m.department?.name || '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right text-xs font-medium">
                      {formatCurrencyBRL(Number(m.expense_monthly_limit))}
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge variant={m.is_active ? 'success' : 'neutral'}>
                        {m.is_active ? 'Ativo' : 'Inativo'}
                      </Badge>
                    </td>
                    {canUpdate && (
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => openEditMember(m)}
                          className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-brand-600 dark:hover:bg-slate-800"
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
        )}
      </div>

      {/* Perfis e Permissões */}
      <div className="erp-card p-5">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Perfis de Acesso e Permissões
            </h3>
            <p className="text-xs text-slate-500">
              Perfis padrão do sistema e perfis customizados para esta empresa.
            </p>
          </div>
          {canCreate && (
            <button
              type="button"
              onClick={() => void openRoleModal()}
              className="erp-btn-secondary text-xs"
            >
              <Shield className="h-4 w-4" />
              Novo Perfil Customizado
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          {roles.map((r) => (
            <div
              key={r.id}
              className="flex flex-col justify-between rounded-xl border border-slate-200 p-4 dark:border-slate-800"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">{r.name}</p>
                  <Badge variant={r.is_system ? 'neutral' : 'info'}>
                    {r.is_system ? 'Padrão' : 'Custom'}
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-slate-500">{r.description || 'Sem descrição.'}</p>
              </div>
              {!r.is_system && canUpdate && (
                <button
                  type="button"
                  onClick={() => void openRoleModal(r)}
                  className="mt-3 self-start text-xs font-medium text-brand-600 hover:underline dark:text-brand-400"
                >
                  Editar permissões
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Modal Editar Vínculo */}
      <Modal
        open={Boolean(editingMember)}
        onClose={() => setEditingMember(null)}
        title={`Editar Acesso — ${editingMember?.profile?.full_name ?? ''}`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            updateMemberMutation.mutate();
          }}
          className="space-y-4"
        >
          <div>
            <label className="erp-label">Perfil de Acesso *</label>
            <select
              className="erp-input"
              value={memberRoleId}
              onChange={(e) => setMemberRoleId(e.target.value)}
            >
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="erp-label">Departamento</label>
            <select
              className="erp-input"
              value={memberDeptId}
              onChange={(e) => setMemberDeptId(e.target.value)}
            >
              <option value="">Sem departamento</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="erp-label">Limite Mensal de Despesas (R$)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              className="erp-input"
              value={memberLimit}
              onChange={(e) => setMemberLimit(e.target.value)}
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={memberActive}
              onChange={(e) => setMemberActive(e.target.checked)}
            />
            Acesso ativo nesta empresa
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setEditingMember(null)} className="erp-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={updateMemberMutation.isPending} className="erp-btn-primary">
              {updateMemberMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Salvar
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Criar Usuário */}
      <Modal
        open={createUserModal}
        onClose={() => setCreateUserModal(false)}
        title="Cadastrar Novo Usuário"
        description="Cria o login no Supabase Auth via Edge Function segura e vincula à empresa selecionada."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createUserMutation.mutate();
          }}
          className="space-y-4"
        >
          <div>
            <label className="erp-label">Empresa *</label>
            <select
              required
              className="erp-input"
              value={newCompanyId}
              onChange={(e) => {
                setNewCompanyId(e.target.value);
                setNewDeptId('');
              }}
            >
              {memberships.map((m) => (
                <option key={m.company_id} value={m.company_id}>
                  {m.company?.trade_name ?? m.company?.legal_name ?? m.company_id}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="erp-label">Nome Completo *</label>
            <input required className="erp-input" value={newName} onChange={(e) => setNewName(e.target.value)} />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="erp-label">E-mail *</label>
              <input
                required
                type="email"
                className="erp-input"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
              />
            </div>
            <div>
              <label className="erp-label">Senha inicial * (trocada no 1º acesso; ignorada se o usuário já existe)</label>
              <input
                required
                type="text"
                minLength={6}
                className="erp-input"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="erp-label">Perfil *</label>
              <select
                required
                className="erp-input"
                value={effectiveNewRoleId}
                onChange={(e) => setNewRoleId(e.target.value)}
              >
                {newRoles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="erp-label">Departamento</label>
              <select
                className="erp-input"
                value={newDeptId}
                onChange={(e) => setNewDeptId(e.target.value)}
              >
                <option value="">Sem departamento</option>
                {newDepartments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="erp-label">Limite Mensal de Despesas (R$)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              className="erp-input"
              value={newLimit}
              onChange={(e) => setNewLimit(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateUserModal(false)} className="erp-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={createUserMutation.isPending} className="erp-btn-primary">
              {createUserMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Criar Usuário
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Perfil Customizado */}
      <Modal
        open={roleModal}
        onClose={() => setRoleModal(false)}
        title={editingRole ? `Permissões — ${editingRole.name}` : 'Novo Perfil Customizado'}
        maxWidthClass="max-w-2xl"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveRoleMutation.mutate();
          }}
          className="space-y-4"
        >
          {!editingRole && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="erp-label">Nome do Perfil *</label>
                <input
                  required
                  className="erp-input"
                  value={roleName}
                  onChange={(e) => setRoleName(e.target.value)}
                  placeholder="Ex: Supervisor Operacional"
                />
              </div>
              <div>
                <label className="erp-label">Descrição</label>
                <input
                  className="erp-input"
                  value={roleDesc}
                  onChange={(e) => setRoleDesc(e.target.value)}
                />
              </div>
            </div>
          )}

          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Permissões por Módulo
            </p>
            <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
              {permsByModule.map(([mod, perms]) => (
                <div
                  key={mod}
                  className="rounded-lg border border-slate-200 p-3 dark:border-slate-800"
                >
                  <p className="mb-2 text-xs font-semibold text-slate-900 dark:text-white">
                    {MODULE_LABELS[mod] ?? mod}
                  </p>
                  <div className="flex flex-wrap gap-3">
                    {perms.map((p) => (
                      <label
                        key={p.id}
                        className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300"
                      >
                        <input
                          type="checkbox"
                          checked={selectedPermIds.has(p.id)}
                          onChange={() => togglePerm(p.id)}
                        />
                        <span>{ACTION_LABELS[p.action] ?? p.action}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setRoleModal(false)} className="erp-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={saveRoleMutation.isPending} className="erp-btn-primary">
              {saveRoleMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Salvar Perfil
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
