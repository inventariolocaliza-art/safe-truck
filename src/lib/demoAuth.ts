import type { User } from '@supabase/supabase-js';
import { isSupabaseConfigured } from '@/lib/supabase';
import type { CompanyRow, ProfileRow, UserCompanyMembership } from '@/types/common';

/**
 * Acesso temporário para navegar no sistema sem banco de dados.
 * shortcut: senha fixa no código (visível no bundle). Só ativa enquanto o Supabase não está
 * configurado; ao preencher o .env ela deixa de existir. Remova este arquivo antes de produção.
 */
export const DEMO_ENABLED = !isSupabaseConfigured;
export const DEMO_USERNAME = 'admin';
const DEMO_PASSWORD = '123';
const DEMO_STORAGE_KEY = 'elevatruck-demo-session';

export const isDemoCredential = (username: string, password: string) =>
  username.trim().toLowerCase() === DEMO_USERNAME && password === DEMO_PASSWORD;

// "Lembrar meus dados" marcado: localStorage (sobrevive ao fechar o navegador); senão sessionStorage.
export const readDemoSession = () =>
  DEMO_ENABLED &&
  (localStorage.getItem(DEMO_STORAGE_KEY) === '1' || sessionStorage.getItem(DEMO_STORAGE_KEY) === '1');
export const writeDemoSession = (active: boolean, remember = false) => {
  localStorage.removeItem(DEMO_STORAGE_KEY);
  sessionStorage.removeItem(DEMO_STORAGE_KEY);
  if (active) (remember ? localStorage : sessionStorage).setItem(DEMO_STORAGE_KEY, '1');
};

const now = new Date().toISOString();

export const demoUser = {
  id: 'demo-admin',
  email: 'admin@demo.local',
  aud: 'authenticated',
  role: 'authenticated',
  app_metadata: {},
  user_metadata: { full_name: 'Administrador (demo)' },
  created_at: now,
} as User;

export const demoProfile: ProfileRow = {
  id: demoUser.id,
  full_name: 'Administrador (demo)',
  email: 'admin@demo.local',
  phone: null,
  avatar_url: null,
  is_active: true,
  created_at: now,
  updated_at: now,
};

const company = (id: string, legal_name: string, trade_name: string, logo_url: string): CompanyRow => ({
  id,
  legal_name,
  trade_name,
  cnpj: '00000000000000',
  state_registration: null,
  municipal_registration: null,
  email: null,
  phone: null,
  address_json: {},
  logo_url,
  is_active: true,
  created_at: now,
  updated_at: now,
});

const adminRole = { id: 'demo-role-admin', code: 'admin', name: 'Administrador', description: null };

export const demoMemberships: UserCompanyMembership[] = [
  company('demo-eleva', 'Eleva Truck LTDA', 'Eleva Truck', '/logo-eleva-truck.jpg'),
  company('demo-safe', 'Safe Truck LTDA', 'Safe Truck', '/logo-safe-truck.jpg'),
].map((c) => ({
  id: `membership-${c.id}`,
  company_id: c.id,
  role_id: adminRole.id,
  department_id: null,
  expense_monthly_limit: 0,
  is_active: true,
  company: c,
  role: adminRole,
}));

/* Edições feitas em Configurações > Empresas no modo demo (por id da empresa). */
export const DEMO_COMPANY_EDITS_KEY = 'elevatruck-demo-company-edits';

export const loadDemoMemberships = (): UserCompanyMembership[] => {
  const edits = JSON.parse(localStorage.getItem(DEMO_COMPANY_EDITS_KEY) ?? '{}') as Record<string, Partial<CompanyRow>>;
  return demoMemberships.map((m) => ({ ...m, company: { ...m.company, ...edits[m.company_id] } }));
};

/** Conectado ao banco: apaga uma vez os dados de exemplo que o modo demonstração gravou neste navegador. */
export function purgeDemoDataOnce() {
  const flag = 'elevatruck-demo-data-purged';
  if (DEMO_ENABLED || localStorage.getItem(flag)) return;
  Object.keys(localStorage)
    .filter((k) => k.startsWith('elevatruck-demo-'))
    .forEach((k) => localStorage.removeItem(k));
  localStorage.setItem(flag, '1');
}
