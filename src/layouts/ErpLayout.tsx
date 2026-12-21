import { useState } from 'react';
import { Navigate, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Building2,
  ClipboardCheck,
  ClipboardList,
  FileSpreadsheet,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Package,
  Receipt,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Sun,
  Truck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useCompany } from '@/contexts/CompanyContext';
import { useTheme } from '@/contexts/ThemeContext';
import { getCompanyLogo } from '@/utils/companyBrand';
import { DropdownNavigation, type DropdownNavItem } from '@/components/ui/dropdown-navigation';
import type { PermissionModule } from '@/types/common';

interface NavItem {
  label: string;
  to: string;
  icon: typeof LayoutDashboard;
  module: PermissionModule;
  phase: number;
  description: string;
}

const NAV_ITEMS: NavItem[] = [
  { label: 'Dashboard', to: '/', icon: LayoutDashboard, module: 'dashboard', phase: 4, description: 'Visão geral da empresa' },
  { label: 'Atendimentos', to: '/atendimentos', icon: ClipboardCheck, module: 'quotes', phase: 6, description: 'Recepção e checklist do veículo' },
  { label: 'Orçamentos', to: '/orcamentos', icon: FileText, module: 'quotes', phase: 5, description: 'Propostas e aprovações' },
  { label: 'Ordens de Serviço (OS)', to: '/pedidos-compra', icon: ClipboardList, module: 'purchase_orders', phase: 6, description: 'Execução, adicionais e finalização' },
  { label: 'Compras', to: '/compras', icon: ShoppingCart, module: 'purchases', phase: 6, description: 'Entradas e notas de compra' },
  { label: 'Estoque', to: '/estoque', icon: Package, module: 'inventory', phase: 7, description: 'Peças, saldos e movimentações' },
  { label: 'Financeiro', to: '/financeiro', icon: Wallet, module: 'financial', phase: 8, description: 'Contas a pagar e a receber' },
  { label: 'Faturamento & NF', to: '/faturamento', icon: FileSpreadsheet, module: 'billing', phase: 8, description: 'Emissão de notas fiscais' },
  { label: 'Controle de Frotas', to: '/frotas', icon: Truck, module: 'fleet', phase: 9, description: 'Veículos, manutenção e uso' },
  { label: 'Despesas (PWA)', to: '/despesas', icon: Receipt, module: 'expenses', phase: 10, description: 'Despesas de viagem da equipe' },
  { label: 'Configurações', to: '/configuracoes', icon: Settings, module: 'settings', phase: 3, description: 'Empresa, usuários e perfis' },
];

// App instalado (APK/PWA): só Checklist, Operação e Equipe. `?app` força o modo no navegador, para testar no computador.
const IS_APP =
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true ||
  navigator.userAgent.includes('ElevaTruckApp') || // APK (android-app/capacitor.config.json)
  new URLSearchParams(window.location.search).has('app');

const APP_TABS = [
  { label: 'Checklist', hint: 'Atendimentos', to: '/atendimentos', icon: ClipboardCheck, module: 'quotes' as PermissionModule },
  { label: 'Operação', hint: 'Orçamentos', to: '/orcamentos', icon: FileText, module: 'quotes' as PermissionModule },
  { label: 'Equipe', hint: 'Despesas', to: '/despesas', icon: Users, module: 'expenses' as PermissionModule },
];

export function ErpLayout() {
  const { profile, user, signOut } = useAuth();
  const { memberships, activeCompany, activeMembership, selectCompany, hasPermission } = useCompany();
  const { theme, toggleTheme } = useTheme();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const visibleNav = NAV_ITEMS.filter((item) => hasPermission(item.module, 'read'));
  const topMenu = buildTopMenu(visibleNav);
  const brandLogo = getCompanyLogo(activeCompany);
  const { pathname } = useLocation();

  if (IS_APP) {
    const tabs = APP_TABS.filter((t) => hasPermission(t.module, 'read'));
    if (tabs.length && !tabs.some((t) => pathname.startsWith(t.to))) return <Navigate to={tabs[0].to} replace />;
    return (
      <div className="min-h-screen bg-slate-50 pb-20 dark:bg-slate-950">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-slate-200 bg-white/95 px-3 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
          <div className="shrink-0 overflow-hidden rounded-lg bg-white px-2 py-1">
            <img src={brandLogo.src} alt={brandLogo.alt} className="h-7 w-auto object-contain" />
          </div>
          <div className="flex min-w-0 items-center gap-1">
            <select
              aria-label="Empresa ativa"
              value={activeCompany?.id ?? ''}
              onChange={(e) => selectCompany(e.target.value)}
              className="min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-sm font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              {memberships.map((m) => (
                <option key={m.company_id} value={m.company_id}>
                  {m.company.trade_name}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => void signOut()} aria-label="Sair" className="rounded-lg p-2 text-slate-500 hover:text-red-600 dark:text-slate-400">
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </header>

        <main className="p-3">
          {tabs.length ? <Outlet /> : <p className="py-16 text-center text-sm text-slate-500">Seu perfil não tem acesso a Atendimentos, Orçamentos nem Despesas nesta empresa.</p>}
        </main>

        <nav className="fixed inset-x-0 bottom-0 z-30 flex border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] dark:border-slate-800 dark:bg-slate-900">
          {tabs.map((t) => {
            const Icon = t.icon;
            return (
              <NavLink
                key={t.to}
                to={t.to}
                className={({ isActive }) =>
                  `flex flex-1 flex-col items-center gap-0.5 py-2 text-xs font-medium ${
                    isActive ? 'text-brand-600 dark:text-cyan-400' : 'text-slate-500 dark:text-slate-400'
                  }`
                }
              >
                <Icon className="h-5 w-5" />
                <span>{t.label}</span>
                <span className="text-[10px] font-normal opacity-70">{t.hint}</span>
              </NavLink>
            );
          })}
        </nav>
      </div>
    );
  }

  const renderNavLinks = () => (
    <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
      {visibleNav.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/'}
            onClick={() => setMobileMenuOpen(false)}
            className={({ isActive }) =>
              `flex items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                isActive
                  ? 'bg-brand-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/80 dark:hover:text-white'
              }`
            }
          >
            <span className="flex items-center gap-3">
              <Icon className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </span>
          </NavLink>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
      {/* Drawer Mobile */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 flex w-72 flex-col bg-white dark:bg-slate-900">
            <div className="flex h-16 items-center justify-between border-b border-slate-200 px-4 dark:border-slate-800">
              <div className="overflow-hidden rounded-lg bg-white px-2 py-1">
                <img
                  src={brandLogo.src}
                  alt={brandLogo.alt}
                  className="h-8 w-auto object-contain"
                />
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {renderNavLinks()}
          </aside>
        </div>
      )}

      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
        <div className="mx-auto flex h-16 max-w-[1600px] items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3 lg:gap-6">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden"
              aria-label="Abrir menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="shrink-0 overflow-hidden rounded-lg bg-white px-2 py-1">
              <img src={brandLogo.src} alt={brandLogo.alt} className="h-8 w-auto object-contain" />
            </div>
            <div className="hidden lg:block">
              <DropdownNavigation navItems={topMenu} />
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Seletor de empresa ativa */}
            <div className="flex items-center gap-2">
              <Building2 className="hidden h-4 w-4 text-brand-600 dark:text-brand-400 sm:block" />
              <select
                aria-label="Empresa ativa"
                value={activeCompany?.id ?? ''}
                onChange={(e) => selectCompany(e.target.value)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-medium text-slate-800 focus:border-brand-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                {memberships.map((m) => (
                  <option key={m.company_id} value={m.company_id}>
                    {m.company.trade_name}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={toggleTheme}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label="Alternar tema"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <div className="hidden min-w-0 border-l border-slate-200 pl-3 text-right dark:border-slate-700 xl:block">
              <p className="max-w-[160px] truncate text-xs font-semibold text-slate-900 dark:text-white">
                {profile?.full_name || user?.email}
              </p>
              <p className="flex items-center justify-end gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                <ShoppingBag className="h-3 w-3" />
                {activeMembership?.role.name || 'Sem perfil'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void signOut()}
              title="Sair"
              aria-label="Sair"
              className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-red-600 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1600px] p-4 sm:p-6">
        <Outlet />
      </main>
    </div>
  );
}

/** Agrupa os módulos visíveis no menu superior; grupos sem nenhum módulo permitido somem. */
function buildTopMenu(visible: NavItem[]): DropdownNavItem[] {
  const byPath = new Map(visible.map((item) => [item.to, item]));
  const section = (title: string, paths: string[]) => ({
    title,
    items: paths.flatMap((path) => {
      const item = byPath.get(path);
      return item ? [{ label: item.label, description: item.description, icon: item.icon, to: item.to }] : [];
    }),
  });
  const menu: DropdownNavItem[] = [
    { id: 1, label: 'Dashboard', to: '/' },
    {
      id: 2,
      label: 'Operações',
      subMenus: [
        section('Serviços', ['/atendimentos', '/orcamentos', '/pedidos-compra']),
        section('Suprimentos', ['/compras', '/estoque']),
      ],
    },
    {
      id: 3,
      label: 'Financeiro',
      subMenus: [section('Gestão financeira', ['/financeiro', '/faturamento']), section('Equipe', ['/despesas'])],
    },
    { id: 4, label: 'Frotas', to: '/frotas' },
    { id: 5, label: 'Configurações', to: '/configuracoes' },
  ];
  return menu.flatMap((entry) => {
    if (entry.to) return byPath.has(entry.to) ? [entry] : [];
    const subMenus = entry.subMenus?.filter((s) => s.items.length > 0) ?? [];
    return subMenus.length ? [{ ...entry, subMenus }] : [];
  });
}
