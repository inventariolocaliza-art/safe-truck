import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { queryClient } from '@/lib/queryClient';
import { useAuth } from '@/contexts/AuthContext';
import type {
  CompanyRow,
  PermissionAction,
  PermissionKey,
  PermissionModule,
  UserCompanyMembership,
} from '@/types/common';

interface CreateCompanyInput {
  legalName: string;
  tradeName: string;
  cnpj: string;
  email?: string;
  phone?: string;
}

interface CompanyContextValue {
  memberships: UserCompanyMembership[];
  activeMembership: UserCompanyMembership | null;
  activeCompany: CompanyRow | null;
  permissions: Set<PermissionKey>;
  loading: boolean;
  error: string | null;
  selectCompany: (companyId: string) => void;
  hasPermission: (module: PermissionModule, action: PermissionAction) => boolean;
  refreshCompanies: () => Promise<void>;
  createCompany: (input: CreateCompanyInput) => Promise<{ companyId?: string; error: string | null }>;
}

const CompanyContext = createContext<CompanyContextValue | undefined>(undefined);
const ACTIVE_COMPANY_KEY = 'elevatruck-active-company-id';

export function CompanyProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [memberships, setMemberships] = useState<UserCompanyMembership[]>([]);
  const [activeCompanyId, setActiveCompanyId] = useState<string | null>(() =>
    localStorage.getItem(ACTIVE_COMPANY_KEY),
  );
  const [permissions, setPermissions] = useState<Set<PermissionKey>>(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadMemberships = useCallback(async () => {
    if (!user || !isSupabaseConfigured) {
      setMemberships([]);
      setPermissions(new Set());
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    const { data, error: queryError } = await supabase
      .from('company_memberships')
      .select(
        `
        id,
        company_id,
        role_id,
        department_id,
        expense_monthly_limit,
        is_active,
        company:companies(*),
        role:roles(id, code, name, description)
      `,
      )
      .eq('user_id', user.id)
      .eq('is_active', true);

    if (queryError) {
      setError(queryError.message);
      setMemberships([]);
      setLoading(false);
      return;
    }

    const rawMemberships = (data ?? []) as unknown as Array<
      Omit<UserCompanyMembership, 'company' | 'role'> & {
        company: UserCompanyMembership['company'] | null;
        role: UserCompanyMembership['role'] | null;
      }
    >;

    const validMemberships = rawMemberships.filter(
      (item): item is UserCompanyMembership => Boolean(item.company && item.role),
    );

    setMemberships(validMemberships);

    const saved = localStorage.getItem(ACTIVE_COMPANY_KEY);
    const matchesSaved = validMemberships.some((m) => m.company_id === saved);

    if (matchesSaved && saved) {
      setActiveCompanyId(saved);
    } else if (validMemberships.length > 0) {
      const firstId = validMemberships[0].company_id;
      setActiveCompanyId(firstId);
      localStorage.setItem(ACTIVE_COMPANY_KEY, firstId);
    } else {
      setActiveCompanyId(null);
      localStorage.removeItem(ACTIVE_COMPANY_KEY);
    }

    setLoading(false);
  }, [user]);

  useEffect(() => {
    void loadMemberships();
  }, [loadMemberships]);

  const activeMembership = useMemo(
    () => memberships.find((m) => m.company_id === activeCompanyId) ?? null,
    [memberships, activeCompanyId],
  );

  useEffect(() => {
    if (!activeMembership || !isSupabaseConfigured) {
      setPermissions(new Set());
      return;
    }

    let cancelled = false;

    const loadRolePermissions = async () => {
      const { data, error: permError } = await supabase
        .from('role_permissions')
        .select('permission:permissions(module, action)')
        .eq('role_id', activeMembership.role_id);

      if (cancelled) return;
      if (permError) {
        console.error('Erro ao carregar permissões:', permError.message);
        setPermissions(new Set());
        return;
      }

      const nextSet = new Set<PermissionKey>();
      const rows = (data ?? []) as unknown as Array<{
        permission: { module: PermissionModule; action: PermissionAction } | null;
      }>;
      for (const row of rows) {
        const perm = row.permission;
        if (perm) {
          nextSet.add(`${perm.module}:${perm.action}`);
        }
      }
      setPermissions(nextSet);
    };

    void loadRolePermissions();

    return () => {
      cancelled = true;
    };
  }, [activeMembership]);

  const selectCompany = useCallback((companyId: string) => {
    setActiveCompanyId(companyId);
    localStorage.setItem(ACTIVE_COMPANY_KEY, companyId);
    // Limpa cache de dados da empresa anterior para evitar qualquer exibição residual
    queryClient.clear();
  }, []);

  const hasPermission = useCallback(
    (module: PermissionModule, action: PermissionAction) => {
      if (!activeMembership) return false;
      if (activeMembership.role.code === 'admin') return true;
      return permissions.has(`${module}:${action}`);
    },
    [activeMembership, permissions],
  );

  const createCompany = async (input: CreateCompanyInput) => {
    const { data, error: rpcError } = await supabase.rpc('create_company_with_admin', {
      p_legal_name: input.legalName,
      p_trade_name: input.tradeName,
      p_cnpj: input.cnpj,
      p_email: input.email || null,
      p_phone: input.phone || null,
    });

    if (rpcError) {
      return { error: rpcError.message };
    }

    if (data) {
      localStorage.setItem(ACTIVE_COMPANY_KEY, data);
      await loadMemberships();
    }

    return { companyId: data ?? undefined, error: null };
  };

  return (
    <CompanyContext.Provider
      value={{
        memberships,
        activeMembership,
        activeCompany: activeMembership?.company ?? null,
        permissions,
        loading,
        error,
        selectCompany,
        hasPermission,
        refreshCompanies: loadMemberships,
        createCompany,
      }}
    >
      {children}
    </CompanyContext.Provider>
  );
}

export function useCompany() {
  const ctx = useContext(CompanyContext);
  if (!ctx) {
    throw new Error('useCompany deve ser usado dentro de CompanyProvider');
  }
  return ctx;
}
