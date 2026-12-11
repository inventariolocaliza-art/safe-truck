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
import { loadDemoMemberships } from '@/lib/demoAuth';
import type {
  CompanyRow,
  PermissionAction,
  PermissionKey,
  PermissionModule,
  UserCompanyMembership,
} from '@/types/common';

interface BootstrapGroupCompaniesInput {
  elevaLegalName: string;
  elevaCnpj: string;
  elevaEmail?: string;
  safeLegalName: string;
  safeCnpj: string;
  safeEmail?: string;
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
  bootstrapGroupCompanies: (
    input: BootstrapGroupCompaniesInput,
  ) => Promise<{ error: string | null }>;
}

const CompanyContext = createContext<CompanyContextValue | undefined>(undefined);
const ACTIVE_COMPANY_KEY = 'elevatruck-active-company-id';

export function CompanyProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  // o id, não o objeto: ao voltar para a aba o Supabase renova o token e entrega outro objeto do mesmo usuário,
  // e recarregar aqui trocava a tela inteira pelo "Carregando", perdendo a página aberta
  const userId = user?.id ?? null;
  const [memberships, setMemberships] = useState<UserCompanyMembership[]>([]);
  const [activeCompanyId, setActiveCompanyId] = useState<string | null>(() =>
    localStorage.getItem(ACTIVE_COMPANY_KEY),
  );
  const [permissions, setPermissions] = useState<Set<PermissionKey>>(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadMemberships = useCallback(async () => {
    // Sem banco, o usuário logado só pode ser o admin temporário (lib/demoAuth).
    if (userId && !isSupabaseConfigured) {
      const demoMemberships = loadDemoMemberships();
      setMemberships(demoMemberships);
      const saved = localStorage.getItem(ACTIVE_COMPANY_KEY);
      setActiveCompanyId(demoMemberships.some((m) => m.company_id === saved) ? saved : demoMemberships[0].company_id);
      setLoading(false);
      return;
    }
    if (!userId || !isSupabaseConfigured) {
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
      .eq('user_id', userId)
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
  }, [userId]);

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

  const bootstrapGroupCompanies = async (input: BootstrapGroupCompaniesInput) => {
    const { data, error: rpcError } = await supabase.rpc('bootstrap_group_companies', {
      p_eleva_legal_name: input.elevaLegalName,
      p_eleva_cnpj: input.elevaCnpj,
      p_eleva_email: input.elevaEmail || null,
      p_safe_legal_name: input.safeLegalName,
      p_safe_cnpj: input.safeCnpj,
      p_safe_email: input.safeEmail || null,
    });

    if (rpcError) {
      return { error: rpcError.message };
    }

    const result = data as { eleva_company_id?: string } | null;
    if (result?.eleva_company_id) {
      localStorage.setItem(ACTIVE_COMPANY_KEY, result.eleva_company_id);
    }
    await loadMemberships();
    return { error: null };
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
        bootstrapGroupCompanies,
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
