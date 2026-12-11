import { DEMO_COMPANY_EDITS_KEY, demoProfile } from '@/lib/demoAuth';
import type { Json } from '@/types/database.types';
import type { PermissionAction, PermissionModule } from '@/types/common';
import type {
  AuditLogRow,
  CompanyMemberItem,
  CompanySettingsRow,
  CompanySettingsUpdate,
  CustomerRow,
  DepartmentRow,
  PermissionRow,
  RoleRow,
} from '@/modules/settings/services/settingsService';

/* shortcut: Configurações no modo demo (sem Supabase) ficam no localStorage, por empresa, espelhando
   as tabelas e o seed.sql; some sozinho quando o .env do Supabase é preenchido. */

const now = () => new Date().toISOString();
const read = <T>(key: string, seed: () => T): T => {
  const raw = localStorage.getItem(key);
  if (raw) return JSON.parse(raw) as T;
  const value = seed();
  localStorage.setItem(key, JSON.stringify(value));
  return value;
};
const write = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
const upsert = <T extends { id: string }>(rows: T[], row: T) =>
  rows.some((r) => r.id === row.id) ? rows.map((r) => (r.id === row.id ? row : r)) : [...rows, row];

// ---- AUDITORIA (o que o trigger audit_table_changes gravaria) ----
const auditKey = (companyId: string) => `elevatruck-demo-audit:${companyId}`;
export function audit(companyId: string, entity: string, id: string | null, action: AuditLogRow['action'], newData: unknown, oldData: unknown = null) {
  const rows = read<AuditLogRow[]>(auditKey(companyId), () => []);
  rows.unshift({
    id: crypto.randomUUID(),
    company_id: companyId,
    user_id: demoProfile.id,
    entity_type: entity,
    entity_id: id,
    action,
    old_data: oldData as Json,
    new_data: newData as Json,
    created_at: now(),
  });
  write(auditKey(companyId), rows.slice(0, 300));
}
export const listAudit = (companyId: string, limit: number) => read<AuditLogRow[]>(auditKey(companyId), () => []).slice(0, limit);

// ---- EMPRESAS ----
export function updateCompany(companyId: string, payload: Record<string, unknown>) {
  const edits = JSON.parse(localStorage.getItem(DEMO_COMPANY_EDITS_KEY) ?? '{}') as Record<string, unknown>;
  const saved = { ...payload, updated_at: now() };
  write(DEMO_COMPANY_EDITS_KEY, { ...edits, [companyId]: saved });
  audit(companyId, 'companies', companyId, 'UPDATE', saved);
  return saved;
}

// ---- CLIENTES (mesma lista usada por Orçamentos e Financeiro) ----
export const customersKey = (companyId: string) => `elevatruck-demo-customers:${companyId}`;
export function loadCustomers(companyId: string, seedFrom: Array<{ id: string; name: string; email: string }>): CustomerRow[] {
  const docs = ['12345678000195', '23456789000106', '34567890000117', '45678901000128'];
  return read<CustomerRow[]>(customersKey(companyId), () =>
    seedFrom.map((c, i) => ({
      id: c.id, // mesmo id dos orçamentos já existentes
      company_id: companyId,
      person_type: 'PJ',
      name: c.name,
      trade_name: null,
      document: docs[i % docs.length],
      email: c.email || null,
      phone: null,
      address_json: {},
      credit_limit: 0,
      notes: null,
      is_active: true,
      created_at: now(),
      updated_at: now(),
    })),
  );
}
export function saveCustomer(companyId: string, rows: CustomerRow[], body: Omit<CustomerRow, 'id' | 'company_id' | 'address_json' | 'created_at' | 'updated_at'>, id?: string) {
  if (rows.some((r) => r.document === body.document && r.id !== id)) throw new Error('Já existe um cliente com este CPF/CNPJ.');
  const existing = rows.find((r) => r.id === id);
  const saved: CustomerRow = existing
    ? { ...existing, ...body, updated_at: now() }
    : { ...body, id: crypto.randomUUID(), company_id: companyId, address_json: {}, created_at: now(), updated_at: now() };
  write(customersKey(companyId), upsert(rows, saved));
  audit(companyId, 'customers', saved.id, existing ? 'UPDATE' : 'INSERT', saved, existing ?? null);
  return saved;
}

// ---- DEPARTAMENTOS ----
const departmentsKey = (companyId: string) => `elevatruck-demo-departments:${companyId}`;
export const listDepartments = (companyId: string) =>
  read<DepartmentRow[]>(departmentsKey(companyId), () =>
    (
      [
        ['Administrativo', 'CC-100'],
        ['Comercial', 'CC-200'],
        ['Financeiro', 'CC-300'],
        ['Operações e Frota', 'CC-400'],
      ] as const
    ).map(([name, cc]) => ({ id: crypto.randomUUID(), company_id: companyId, name, cost_center_code: cc, is_active: true, created_at: now(), updated_at: now() })),
  );
export function saveDepartment(companyId: string, body: Pick<DepartmentRow, 'name' | 'cost_center_code' | 'is_active'>, id?: string) {
  const rows = listDepartments(companyId);
  if (rows.some((r) => r.name.toLowerCase() === body.name.toLowerCase() && r.id !== id)) throw new Error('Já existe um departamento com este nome.');
  const existing = rows.find((r) => r.id === id);
  const saved: DepartmentRow = existing
    ? { ...existing, ...body, updated_at: now() }
    : { ...body, id: crypto.randomUUID(), company_id: companyId, created_at: now(), updated_at: now() };
  write(departmentsKey(companyId), upsert(rows, saved));
  audit(companyId, 'departments', saved.id, existing ? 'UPDATE' : 'INSERT', saved, existing ?? null);
  return saved;
}

// ---- PERMISSÕES E PERFIS (catálogo e perfis padrão do seed.sql) ----
const ACTIONS: Record<PermissionModule, PermissionAction[]> = {
  dashboard: ['read'],
  quotes: ['read', 'create', 'update', 'delete', 'approve', 'export'],
  purchase_orders: ['read', 'create', 'update', 'delete', 'export'],
  purchases: ['read', 'create', 'update', 'delete', 'approve', 'export'],
  inventory: ['read', 'create', 'update', 'delete', 'export'],
  financial: ['read', 'create', 'update', 'delete', 'export'],
  billing: ['read', 'create', 'update', 'delete', 'export'],
  fleet: ['read', 'create', 'update', 'delete', 'export'],
  expenses: ['read', 'create', 'update', 'delete', 'approve', 'export'],
  settings: ['read', 'create', 'update', 'delete'],
};
export const PERMISSIONS: PermissionRow[] = Object.entries(ACTIONS).flatMap(([module, actions]) =>
  actions.map((action) => ({ id: `${module}:${action}`, module, action, description: '', created_at: '' })),
);

const has = (p: PermissionRow, module: string, actions?: string[]) => p.module === module && (!actions || actions.includes(p.action));
const settingsRCU = (p: PermissionRow) => has(p, 'settings', ['read', 'create', 'update']);
const SYSTEM_ROLES: Array<[code: string, name: string, description: string, grants: (p: PermissionRow) => boolean]> = [
  ['admin', 'Administrador', 'Acesso irrestrito a todos os módulos, configurações e auditoria da empresa.', () => true],
  ['manager', 'Gerente', 'Visão gerencial completa, aprovações e exportação de relatórios.', (p) => !has(p, 'settings', ['delete'])],
  ['commercial', 'Comercial', 'Gestão de clientes, orçamentos, aprovação e geração de pedidos de compra.', (p) => has(p, 'dashboard') || has(p, 'quotes') || has(p, 'purchase_orders') || has(p, 'inventory', ['read']) || settingsRCU(p)],
  ['purchasing', 'Compras e Estoque', 'Gestão de fornecedores, pedidos de compra, compras e movimentações de estoque.', (p) => has(p, 'dashboard') || has(p, 'purchase_orders') || has(p, 'purchases') || has(p, 'inventory') || settingsRCU(p)],
  ['financial', 'Financeiro', 'Gestão de contas a pagar/receber, fluxo de caixa, faturamento e relatórios.', (p) => has(p, 'dashboard') || has(p, 'financial') || has(p, 'billing') || has(p, 'expenses', ['read', 'approve', 'export']) || settingsRCU(p)],
  ['fleet_manager', 'Gestor de Frota', 'Controle de veículos, abastecimentos, manutenções, documentos e custos.', (p) => has(p, 'dashboard') || has(p, 'fleet') || has(p, 'inventory', ['read'])],
  ['employee', 'Funcionário (App Despesas)', 'Acesso restrito ao aplicativo PWA para envio e acompanhamento de despesas.', (p) => has(p, 'expenses', ['read', 'create', 'update', 'delete'])],
];
const systemRoles: RoleRow[] = SYSTEM_ROLES.map(([code, name, description]) => ({
  id: `demo-role-${code}`, // 'demo-role-admin' é o perfil do usuário demo (lib/demoAuth)
  company_id: null,
  code,
  name,
  description,
  is_system: true,
  created_at: '',
  updated_at: '',
}));

const customRolesKey = (companyId: string) => `elevatruck-demo-roles:${companyId}`;
const ROLE_PERMS_KEY = 'elevatruck-demo-role-permissions';
const rolePerms = () => JSON.parse(localStorage.getItem(ROLE_PERMS_KEY) ?? '{}') as Record<string, string[]>;

export const listRoles = (companyId: string): RoleRow[] => [
  ...systemRoles,
  ...read<RoleRow[]>(customRolesKey(companyId), () => []).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
];
export function rolePermissionIds(roleId: string): string[] {
  const system = SYSTEM_ROLES.find(([code]) => `demo-role-${code}` === roleId);
  return system ? PERMISSIONS.filter(system[3]).map((p) => p.id) : (rolePerms()[roleId] ?? []);
}
export function createRole(companyId: string, role: Pick<RoleRow, 'code' | 'name' | 'description'>, permissionIds: string[]) {
  const roles = read<RoleRow[]>(customRolesKey(companyId), () => []);
  if (listRoles(companyId).some((r) => r.name.toLowerCase() === role.name.toLowerCase())) throw new Error('Já existe um perfil com este nome.');
  const saved: RoleRow = { ...role, id: crypto.randomUUID(), company_id: companyId, is_system: false, created_at: now(), updated_at: now() };
  write(customRolesKey(companyId), [...roles, saved]);
  write(ROLE_PERMS_KEY, { ...rolePerms(), [saved.id]: permissionIds });
  audit(companyId, 'roles', saved.id, 'INSERT', { ...saved, permissions: permissionIds });
  return saved;
}
export function setRolePermissions(roleId: string, permissionIds: string[]) {
  if (roleId.startsWith('demo-role-')) throw new Error('Perfis padrão não podem ser alterados.');
  const before = rolePerms()[roleId] ?? [];
  write(ROLE_PERMS_KEY, { ...rolePerms(), [roleId]: permissionIds });
  const companyId = Object.keys(localStorage)
    .filter((k) => k.startsWith('elevatruck-demo-roles:'))
    .find((k) => (JSON.parse(localStorage.getItem(k) ?? '[]') as RoleRow[]).some((r) => r.id === roleId))
    ?.slice('elevatruck-demo-roles:'.length);
  if (companyId) audit(companyId, 'role_permissions', roleId, 'UPDATE', { permissions: permissionIds }, { permissions: before });
}

// ---- USUÁRIOS E VÍNCULOS ----
const membersKey = (companyId: string) => `elevatruck-demo-members:${companyId}`;
export function listMembers(companyId: string): CompanyMemberItem[] {
  const roles = listRoles(companyId);
  const departments = listDepartments(companyId);
  const rows = read<Omit<CompanyMemberItem, 'role' | 'department'>[]>(membersKey(companyId), () => {
    const dept = (name: string) => departments.find((d) => d.name === name)?.id ?? null;
    const person = (id: string, full_name: string, email: string, role: string, department: string | null, limit: number) => ({
      id: `membership-${id}-${companyId}`,
      user_id: id,
      company_id: companyId,
      role_id: `demo-role-${role}`,
      department_id: department ? dept(department) : null,
      expense_monthly_limit: limit,
      is_active: true,
      profile: { id, full_name, email, phone: null, is_active: true },
    });
    return [
      person(demoProfile.id, demoProfile.full_name, demoProfile.email, 'admin', 'Administrativo', 0),
      person('demo-user-carla', 'Carla Mendes', 'carla.mendes@demo.local', 'commercial', 'Comercial', 1500),
      person('demo-user-rafael', 'Rafael Souza', 'rafael.souza@demo.local', 'financial', 'Financeiro', 2000),
      person('demo-user-jose', 'José Ribeiro', 'jose.ribeiro@demo.local', 'fleet_manager', 'Operações e Frota', 3000),
      person('demo-user-ana', 'Ana Costa', 'ana.costa@demo.local', 'employee', 'Operações e Frota', 800),
    ];
  });
  return rows.map((m) => {
    const role = roles.find((r) => r.id === m.role_id);
    const department = departments.find((d) => d.id === m.department_id);
    return {
      ...m,
      role: role ? { id: role.id, code: role.code, name: role.name } : null,
      department: department ? { id: department.id, name: department.name } : null,
    };
  });
}
type MemberPatch = Pick<CompanyMemberItem, 'role_id' | 'department_id' | 'expense_monthly_limit' | 'is_active'>;
const saveMembers = (companyId: string, rows: CompanyMemberItem[]) =>
  write(membersKey(companyId), rows.map(({ role: _role, department: _department, ...m }) => m)); // eslint-disable-line @typescript-eslint/no-unused-vars
export function updateMember(companyId: string, membershipId: string, patch: MemberPatch) {
  const rows = listMembers(companyId);
  const before = rows.find((m) => m.id === membershipId);
  if (!before) throw new Error('Vínculo não encontrado.');
  if (before.user_id === demoProfile.id && (patch.role_id !== before.role_id || !patch.is_active)) {
    throw new Error('Você não pode alterar o próprio perfil nem se desativar.');
  }
  saveMembers(companyId, rows.map((m) => (m.id === membershipId ? { ...m, ...patch } : m)));
  audit(companyId, 'company_memberships', membershipId, 'UPDATE', patch, { role_id: before.role_id, department_id: before.department_id, expense_monthly_limit: before.expense_monthly_limit, is_active: before.is_active });
}
export function createUser(input: { email: string; fullName: string; companyId: string; roleId: string; departmentId?: string | null; expenseMonthlyLimit?: number }) {
  const email = input.email.trim().toLowerCase();
  const fullName = input.fullName.trim();
  if (!fullName) throw new Error('Informe o nome do usuário.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Informe um e-mail válido.');
  if (!input.roleId) throw new Error('Selecione o perfil de acesso.');
  const rows = listMembers(input.companyId);
  if (rows.some((m) => m.profile?.email.toLowerCase() === email)) throw new Error('Este e-mail já está vinculado a esta empresa.');
  const userId = crypto.randomUUID();
  const member: CompanyMemberItem = {
    id: crypto.randomUUID(),
    user_id: userId,
    company_id: input.companyId,
    role_id: input.roleId,
    department_id: input.departmentId ?? null,
    expense_monthly_limit: input.expenseMonthlyLimit ?? 0,
    is_active: true,
    profile: { id: userId, full_name: fullName, email, phone: null, is_active: true },
    role: null,
    department: null,
  };
  saveMembers(input.companyId, [member, ...rows]);
  // a senha nunca é guardada no modo demo: ninguém além do admin consegue entrar sem o Supabase
  audit(input.companyId, 'company_memberships', member.id, 'INSERT', { user: email, role_id: input.roleId });
  return { userId };
}

// ---- PARÂMETROS GERAIS ----
const settingsKey = (companyId: string) => `elevatruck-demo-company-settings:${companyId}`;
const defaultSettings = (companyId: string): CompanySettingsRow => ({
  company_id: companyId,
  default_quote_validity_days: 15,
  require_expense_receipt: true,
  allow_negative_stock: false,
  fiscal_provider: 'external',
  fiscal_environment: 'homologation',
  tax_regime: null,
  city_ibge_code: null,
  nfse_service_code: null,
  nfse_iss_rate: null,
  nfse_simples_rate: null,
  nfse_series: 1,
  nfse_next_number: 1,
  nfse_note_text: null,
  nfe_series: 1,
  nfe_next_number: 1,
  params_json: {},
  created_at: now(),
  updated_at: now(),
});
// defaults por baixo: parâmetros salvos antes da migração 0012 ganham os campos fiscais novos
export const getSettings = (companyId: string): CompanySettingsRow => ({
  ...defaultSettings(companyId),
  ...read<CompanySettingsRow>(settingsKey(companyId), () => defaultSettings(companyId)),
});
export function updateSettings(companyId: string, patch: CompanySettingsUpdate) {
  if (patch.default_quote_validity_days !== undefined && (!Number.isInteger(patch.default_quote_validity_days) || patch.default_quote_validity_days < 1)) {
    throw new Error('A validade do orçamento deve ser de pelo menos 1 dia.'); // mesmo CHECK da migração 0001
  }
  const before = getSettings(companyId);
  const saved = { ...before, ...patch, updated_at: now() };
  write(settingsKey(companyId), saved);
  audit(companyId, 'company_settings', companyId, 'UPDATE', saved, before);
  return saved;
}
