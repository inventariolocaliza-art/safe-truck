import { supabase } from '@/lib/supabase';
import { DEMO_ENABLED } from '@/lib/demoAuth';
import type { Database, Json } from '@/types/database.types';
import { onlyDigits } from '@/utils/formatters';
import { quotesService } from '@/modules/quotes/services/quotesService';
import * as demo from '@/modules/settings/services/settingsDemo';

export type CustomerRow = Database['public']['Tables']['customers']['Row'];
export type SupplierRow = Database['public']['Tables']['suppliers']['Row'];
export type DepartmentRow = Database['public']['Tables']['departments']['Row'];
export type FinancialCategoryRow = Database['public']['Tables']['financial_categories']['Row'];
export type CompanySettingsRow = Database['public']['Tables']['company_settings']['Row'];
export type CompanySettingsUpdate = Database['public']['Tables']['company_settings']['Update'];
export type FiscalCertificateRow = Database['public']['Tables']['company_fiscal_certificates']['Row'];
export type AuditLogRow = Database['public']['Tables']['audit_logs']['Row'];
export type RoleRow = Database['public']['Tables']['roles']['Row'];
export type PermissionRow = Database['public']['Tables']['permissions']['Row'];

export interface CompanyMemberItem {
  id: string;
  user_id: string;
  company_id: string;
  role_id: string;
  department_id: string | null;
  expense_monthly_limit: number;
  is_active: boolean;
  profile: { id: string; full_name: string; email: string; phone: string | null; is_active: boolean } | null;
  role: { id: string; code: string; name: string } | null;
  department: { id: string; name: string } | null;
}

/* shortcut: sem Supabase (modo demo) os fornecedores ficam no localStorage, por empresa, para os
   módulos de Configurações e Compras funcionarem; some sozinho quando o .env do Supabase é preenchido. */
const demoSuppliersKey = (companyId: string) => `elevatruck-demo-suppliers:${companyId}`;

function loadDemoSuppliers(companyId: string): SupplierRow[] {
  const raw = localStorage.getItem(demoSuppliersKey(companyId));
  if (raw) return JSON.parse(raw) as SupplierRow[];
  const now = new Date().toISOString();
  const row = (name: string, document: string, email: string, terms: string): SupplierRow => ({
    id: crypto.randomUUID(),
    company_id: companyId,
    name,
    trade_name: null,
    document,
    email,
    phone: null,
    default_payment_terms: terms,
    bank_info_json: {},
    notes: null,
    is_active: true,
    created_at: now,
    updated_at: now,
  });
  const seeded = [
    row('Hidráulica Central Peças LTDA', '11222333000181', 'vendas@hidraulicacentral.example', '28 dias'),
    row('Cabos & Amarrações Sul LTDA', '44555666000172', 'comercial@cabossul.example', '30/60 dias'),
    row('Distribuidora Rodovia Filtros S.A.', '77888999000163', 'pedidos@rodoviafiltros.example', 'À vista com 3% de desconto'),
  ];
  localStorage.setItem(demoSuppliersKey(companyId), JSON.stringify(seeded));
  return seeded;
}

/* shortcut: idem para as categorias financeiras (usadas pelo Financeiro), com as mesmas da migração 0002. */
const demoCategoriesKey = (companyId: string) => `elevatruck-demo-fin-categories:${companyId}`;

function loadDemoCategories(companyId: string): FinancialCategoryRow[] {
  const raw = localStorage.getItem(demoCategoriesKey(companyId));
  if (raw) return JSON.parse(raw) as FinancialCategoryRow[];
  const now = new Date().toISOString();
  const seeded = (
    [
      ['1.01', 'Prestação de Serviços / Vendas', 'receivable'],
      ['2.01', 'Compra de Materiais e Peças', 'payable'],
      ['2.02', 'Combustível e Frota', 'payable'],
      ['2.03', 'Despesas de Funcionários', 'payable'],
      ['2.04', 'Despesas Administrativas', 'payable'],
    ] as const
  ).map(([code, name, type]) => ({ id: crypto.randomUUID(), company_id: companyId, code, name, type, is_active: true, created_at: now, updated_at: now }));
  localStorage.setItem(demoCategoriesKey(companyId), JSON.stringify(seeded));
  return seeded;
}

export const settingsService = {
  // ---- EMPRESAS ----
  async updateCompany(
    companyId: string,
    payload: {
      legal_name: string;
      trade_name: string;
      cnpj: string;
      state_registration?: string | null;
      municipal_registration?: string | null;
      email?: string | null;
      phone?: string | null;
      address_json?: Json;
    },
  ) {
    if (DEMO_ENABLED) return demo.updateCompany(companyId, { ...payload, cnpj: onlyDigits(payload.cnpj) });
    const { data, error } = await supabase
      .from('companies')
      .update({
        ...payload,
        cnpj: onlyDigits(payload.cnpj),
      })
      .eq('id', companyId)
      .select()
      .single();
    if (error) throw new Error(error.message);
    return data;
  },

  // ---- CLIENTES ----
  async listCustomers(companyId: string) {
    if (DEMO_ENABLED) return demo.loadCustomers(companyId, await quotesService.listCustomers(companyId)).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    const { data, error } = await supabase
      .from('customers')
      .select('*')
      .eq('company_id', companyId)
      .order('name');
    if (error) throw new Error(error.message);
    return data ?? [];
  },

  async saveCustomer(
    companyId: string,
    payload: {
      id?: string;
      person_type: 'PF' | 'PJ';
      name: string;
      trade_name?: string | null;
      document: string;
      email?: string | null;
      phone?: string | null;
      credit_limit?: number;
      notes?: string | null;
      address?: Record<string, string | undefined>;
      is_active?: boolean;
    },
  ) {
    const updateBody = {
      address_json: Object.fromEntries(
        Object.entries(payload.address ?? {}).map(([k, v]) => [k, k === 'state' ? (v ?? '').trim().toUpperCase() : (v ?? '').trim()]),
      ),
      person_type: payload.person_type,
      name: payload.name.trim(),
      trade_name: payload.trade_name?.trim() || null,
      document: onlyDigits(payload.document),
      email: payload.email?.trim() || null,
      phone: payload.phone?.trim() || null,
      credit_limit: payload.credit_limit ?? 0,
      notes: payload.notes?.trim() || null,
      is_active: payload.is_active ?? true,
    };

    if (DEMO_ENABLED) return demo.saveCustomer(companyId, await this.listCustomers(companyId), updateBody, payload.id);

    if (payload.id) {
      const { data, error } = await supabase
        .from('customers')
        .update(updateBody)
        .eq('id', payload.id)
        .eq('company_id', companyId)
        .select()
        .single();
      if (error) throw new Error(error.message);
      return data;
    }

    const { data, error } = await supabase
      .from('customers')
      .insert({ ...updateBody, company_id: companyId })
      .select()
      .single();
    if (error) throw new Error(error.message);
    return data;
  },

  // ---- FORNECEDORES ----
  async listSuppliers(companyId: string) {
    if (DEMO_ENABLED) return loadDemoSuppliers(companyId).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    const { data, error } = await supabase
      .from('suppliers')
      .select('*')
      .eq('company_id', companyId)
      .order('name');
    if (error) throw new Error(error.message);
    return data ?? [];
  },

  async saveSupplier(
    companyId: string,
    payload: {
      id?: string;
      name: string;
      trade_name?: string | null;
      document: string;
      email?: string | null;
      phone?: string | null;
      default_payment_terms?: string | null;
      notes?: string | null;
      is_active?: boolean;
    },
  ) {
    const updateBody = {
      name: payload.name.trim(),
      trade_name: payload.trade_name?.trim() || null,
      document: onlyDigits(payload.document),
      email: payload.email?.trim() || null,
      phone: payload.phone?.trim() || null,
      default_payment_terms: payload.default_payment_terms?.trim() || null,
      notes: payload.notes?.trim() || null,
      is_active: payload.is_active ?? true,
    };

    if (DEMO_ENABLED) {
      const rows = loadDemoSuppliers(companyId);
      if (rows.some((r) => r.document === updateBody.document && r.id !== payload.id)) {
        throw new Error('Já existe um fornecedor com este CPF/CNPJ.');
      }
      const existing = rows.find((r) => r.id === payload.id);
      const now = new Date().toISOString();
      const saved: SupplierRow = existing
        ? { ...existing, ...updateBody, updated_at: now }
        : { ...updateBody, id: crypto.randomUUID(), company_id: companyId, bank_info_json: {}, created_at: now, updated_at: now };
      localStorage.setItem(demoSuppliersKey(companyId), JSON.stringify(existing ? rows.map((r) => (r.id === saved.id ? saved : r)) : [...rows, saved]));
      demo.audit(companyId, 'suppliers', saved.id, existing ? 'UPDATE' : 'INSERT', saved, existing ?? null);
      return saved;
    }

    if (payload.id) {
      const { data, error } = await supabase
        .from('suppliers')
        .update(updateBody)
        .eq('id', payload.id)
        .eq('company_id', companyId)
        .select()
        .single();
      if (error) throw new Error(error.message);
      return data;
    }

    const { data, error } = await supabase
      .from('suppliers')
      .insert({ ...updateBody, company_id: companyId })
      .select()
      .single();
    if (error) throw new Error(error.message);
    return data;
  },

  // ---- DEPARTAMENTOS ----
  async listDepartments(companyId: string) {
    if (DEMO_ENABLED) return demo.listDepartments(companyId).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    const { data, error } = await supabase
      .from('departments')
      .select('*')
      .eq('company_id', companyId)
      .order('name');
    if (error) throw new Error(error.message);
    return data ?? [];
  },

  async saveDepartment(
    companyId: string,
    payload: { id?: string; name: string; cost_center_code?: string | null; is_active?: boolean },
  ) {
    const updateBody = {
      name: payload.name.trim(),
      cost_center_code: payload.cost_center_code?.trim() || null,
      is_active: payload.is_active ?? true,
    };
    if (DEMO_ENABLED) return demo.saveDepartment(companyId, updateBody, payload.id);
    if (payload.id) {
      const { data, error } = await supabase
        .from('departments')
        .update(updateBody)
        .eq('id', payload.id)
        .eq('company_id', companyId)
        .select()
        .single();
      if (error) throw new Error(error.message);
      return data;
    }
    const { data, error } = await supabase
      .from('departments')
      .insert({ ...updateBody, company_id: companyId })
      .select()
      .single();
    if (error) throw new Error(error.message);
    return data;
  },

  // ---- CATEGORIAS FINANCEIRAS ----
  async listFinancialCategories(companyId: string) {
    if (DEMO_ENABLED) return loadDemoCategories(companyId).sort((a, b) => (a.code ?? '').localeCompare(b.code ?? '') || a.name.localeCompare(b.name, 'pt-BR'));
    const { data, error } = await supabase
      .from('financial_categories')
      .select('*')
      .eq('company_id', companyId)
      .order('code', { nullsFirst: false })
      .order('name');
    if (error) throw new Error(error.message);
    return data ?? [];
  },

  async saveFinancialCategory(
    companyId: string,
    payload: {
      id?: string;
      code?: string | null;
      name: string;
      type: 'payable' | 'receivable' | 'both';
      is_active?: boolean;
    },
  ) {
    const updateBody = {
      code: payload.code?.trim() || null,
      name: payload.name.trim(),
      type: payload.type,
      is_active: payload.is_active ?? true,
    };
    if (DEMO_ENABLED) {
      const rows = loadDemoCategories(companyId);
      if (rows.some((r) => r.name.toLowerCase() === updateBody.name.toLowerCase() && r.id !== payload.id)) {
        throw new Error('Já existe uma categoria com este nome.');
      }
      const existing = rows.find((r) => r.id === payload.id);
      const now = new Date().toISOString();
      const saved: FinancialCategoryRow = existing
        ? { ...existing, ...updateBody, updated_at: now }
        : { ...updateBody, id: crypto.randomUUID(), company_id: companyId, created_at: now, updated_at: now };
      localStorage.setItem(demoCategoriesKey(companyId), JSON.stringify(existing ? rows.map((r) => (r.id === saved.id ? saved : r)) : [...rows, saved]));
      demo.audit(companyId, 'financial_categories', saved.id, existing ? 'UPDATE' : 'INSERT', saved, existing ?? null);
      return saved;
    }
    if (payload.id) {
      const { data, error } = await supabase
        .from('financial_categories')
        .update(updateBody)
        .eq('id', payload.id)
        .eq('company_id', companyId)
        .select()
        .single();
      if (error) throw new Error(error.message);
      return data;
    }
    const { data, error } = await supabase
      .from('financial_categories')
      .insert({ ...updateBody, company_id: companyId })
      .select()
      .single();
    if (error) throw new Error(error.message);
    return data;
  },

  // ---- USUÁRIOS & VÍNCULOS ----
  async listMembers(companyId: string): Promise<CompanyMemberItem[]> {
    if (DEMO_ENABLED) return demo.listMembers(companyId);
    const { data, error } = await supabase
      .from('company_memberships')
      .select(
        `
        id,
        user_id,
        company_id,
        role_id,
        department_id,
        expense_monthly_limit,
        is_active,
        profile:profiles(id, full_name, email, phone, is_active),
        role:roles(id, code, name),
        department:departments(id, name)
      `,
      )
      .eq('company_id', companyId)
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []) as unknown as CompanyMemberItem[];
  },

  async updateMember(
    companyId: string,
    membershipId: string,
    payload: {
      role_id: string;
      department_id: string | null;
      expense_monthly_limit: number;
      is_active: boolean;
    },
  ) {
    if (DEMO_ENABLED) return demo.updateMember(companyId, membershipId, payload);
    const { error } = await supabase
      .from('company_memberships')
      .update(payload)
      .eq('id', membershipId)
      .eq('company_id', companyId);
    if (error) throw new Error(error.message);
  },

  async createUserViaEdgeFunction(payload: {
    email: string;
    fullName: string;
    password: string;
    companyId: string;
    roleId: string;
    departmentId?: string | null;
    expenseMonthlyLimit?: number;
  }) {
    if (DEMO_ENABLED) return demo.createUser(payload);
    const { data, error } = await supabase.functions.invoke('admin-users', {
      body: payload,
    });
    if (error) {
      // Status 4xx: a mensagem útil vem no corpo da resposta da função.
      const body = await (error as { context?: Response }).context?.json?.().catch(() => null);
      throw new Error((body?.error as string) ?? error.message);
    }
    if (data?.error) throw new Error(data.error as string);
    return data;
  },

  // ---- PERFIS E PERMISSÕES ----
  async listRoles(companyId: string): Promise<RoleRow[]> {
    if (DEMO_ENABLED) return demo.listRoles(companyId);
    const { data, error } = await supabase
      .from('roles')
      .select('*')
      .or(`company_id.is.null,company_id.eq.${companyId}`)
      .order('is_system', { ascending: false })
      .order('name');
    if (error) throw new Error(error.message);
    return data ?? [];
  },

  async listAllPermissions(): Promise<PermissionRow[]> {
    if (DEMO_ENABLED) return demo.PERMISSIONS;
    const { data, error } = await supabase
      .from('permissions')
      .select('*')
      .order('module')
      .order('action');
    if (error) throw new Error(error.message);
    return data ?? [];
  },

  async listRolePermissionIds(roleId: string): Promise<string[]> {
    if (DEMO_ENABLED) return demo.rolePermissionIds(roleId);
    const { data, error } = await supabase
      .from('role_permissions')
      .select('permission_id')
      .eq('role_id', roleId);
    if (error) throw new Error(error.message);
    return (data ?? []).map((row) => row.permission_id);
  },

  async createCustomRole(
    companyId: string,
    payload: { name: string; description?: string | null; permissionIds: string[] },
  ) {
    const code = payload.name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
    if (!payload.name.trim()) throw new Error('Informe o nome do perfil.');
    if (DEMO_ENABLED) {
      return demo.createRole(companyId, { code: `${code}_${Date.now().toString().slice(-4)}`, name: payload.name.trim(), description: payload.description?.trim() || null }, payload.permissionIds);
    }

    const { data: role, error } = await supabase
      .from('roles')
      .insert({
        company_id: companyId,
        code: `${code}_${Date.now().toString().slice(-4)}`,
        name: payload.name.trim(),
        description: payload.description?.trim() || null,
        is_system: false,
      })
      .select()
      .single();
    if (error) throw new Error(error.message);

    if (payload.permissionIds.length > 0) {
      const { error: permError } = await supabase.from('role_permissions').insert(
        payload.permissionIds.map((permissionId) => ({
          role_id: role.id,
          permission_id: permissionId,
        })),
      );
      if (permError) throw new Error(permError.message);
    }

    return role;
  },

  async updateCustomRolePermissions(roleId: string, permissionIds: string[]) {
    if (DEMO_ENABLED) return demo.setRolePermissions(roleId, permissionIds);
    const { error: delError } = await supabase
      .from('role_permissions')
      .delete()
      .eq('role_id', roleId);
    if (delError) throw new Error(delError.message);

    if (permissionIds.length > 0) {
      const { error: insError } = await supabase.from('role_permissions').insert(
        permissionIds.map((permissionId) => ({
          role_id: roleId,
          permission_id: permissionId,
        })),
      );
      if (insError) throw new Error(insError.message);
    }
  },

  // ---- PARÂMETROS GERAIS ----
  async getCompanySettings(companyId: string): Promise<CompanySettingsRow | null> {
    if (DEMO_ENABLED) return demo.getSettings(companyId);
    const { data, error } = await supabase
      .from('company_settings')
      .select('*')
      .eq('company_id', companyId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  },

  async updateCompanySettings(
    companyId: string,
    payload: CompanySettingsUpdate,
  ) {
    if (DEMO_ENABLED) return demo.updateSettings(companyId, payload);
    const { data, error } = await supabase
      .from('company_settings')
      .update(payload)
      .eq('company_id', companyId)
      .select()
      .single();
    if (error) throw new Error(error.message);
    return data;
  },

  // ---- CERTIFICADO A1 ----
  async getFiscalCertificate(companyId: string): Promise<FiscalCertificateRow | null> {
    if (DEMO_ENABLED) return null;
    // colunas explícitas: o .pfx e a senha criptografados não podem ser lidos pelo navegador (migração 0012)
    const { data, error } = await supabase
      .from('company_fiscal_certificates')
      .select('company_id, subject_name, cert_cnpj, valid_from, valid_until, uploaded_at')
      .eq('company_id', companyId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  },

  async uploadFiscalCertificate(companyId: string, file: File, password: string): Promise<FiscalCertificateRow> {
    if (DEMO_ENABLED) throw new Error('O envio do certificado precisa do servidor: indisponível no modo demonstração.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    const { data, error } = await supabase.functions.invoke('fiscal-certificate', {
      body: { companyId, pfxBase64: btoa(bin), password },
    });
    if (error) {
      const body = await (error as { context?: Response }).context?.json?.().catch(() => null);
      throw new Error((body?.error as string) ?? error.message);
    }
    if (data?.error) throw new Error(data.error as string);
    return data.certificate as FiscalCertificateRow;
  },

  // ---- AUDITORIA ----
  async listAuditLogs(companyId: string, limit = 100): Promise<AuditLogRow[]> {
    if (DEMO_ENABLED) return demo.listAudit(companyId, limit);
    const { data, error } = await supabase
      .from('audit_logs')
      .select('*')
      .eq('company_id', companyId)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    return data ?? [];
  },
};
