import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import {
  Building2,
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
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useCompany } from '@/contexts/CompanyContext';
import { useTheme } from '@/contexts/ThemeContext';
import { getCompanyLogo } from '@/utils/companyBrand';
import type { PermissionModule } from '@/types/common';

interface NavItem {
  label: string;
  to: string;
  icon: typeof LayoutDashboard;
  module: PermissionModule;
  phase: number;
}

const NAV_ITEMS: NavItem[] = [
  { label: 'Dashboard', to: '/', icon: LayoutDashboard, module: 'dashboard', phase: 4 },
  { label: 'Orçamentos', to: '/orcamentos', icon: FileText, module: 'quotes', phase: 5 },
  { label: 'Pedidos de Compra', to: '/pedidos-compra', icon: ClipboardList, module: 'purchase_orders', phase: 6 },
  { label: 'Compras', to: '/compras', icon: ShoppingCart, module: 'purchases', phase: 6 },
  { label: 'Estoque', to: '/estoque', icon: Package, module: 'inventory', phase: 7 },
  { label: 'Financeiro', to: '/financeiro', icon: Wallet, module: 'financial', phase: 8 },
  { label: 'Faturamento & NF', to: '/faturamento', icon: FileSpreadsheet, module: 'billing', phase: 8 },
  { label: 'Controle de Frotas', to: '/frotas', icon: Truck, module: 'fleet', phase: 9 },
  { label: 'Despesas (PWA)', to: '/despesas', icon: Receipt, module: 'expenses', phase: 10 },
  { label: 'Configurações', to: '/configuracoes', icon: Settings, module: 'settings', phase: 3 },
];

export function ErpLayout() {
  const { profile, user, signOut } = useAuth();
  const { memberships, activeCompany, activeMembership, selectCompany, hasPermission } = useCompany();
  const { theme, toggleTheme } = useTheme();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const visibleNav = NAV_ITEMS.filter((item) => hasPermission(item.module, 'read'));
  const brandLogo = getCompanyLogo(activeCompany);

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
    <div className="flex min-h-screen bg-slate-50 dark:bg-slate-950">
      {/* Sidebar Desktop */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:flex">
        <div className="flex h-16 items-center justify-center border-b border-slate-200 px-4 dark:border-slate-800">
          <div className="flex w-full items-center justify-center overflow-hidden rounded-lg bg-white px-2.5 py-1.5">
            <img
              src={brandLogo.src}
              alt={brandLogo.alt}
              className="h-9 w-auto object-contain"
            />
          </div>
        </div>

        {renderNavLinks()}

        <div className="border-t border-slate-200 p-4 dark:border-slate-800">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                {profile?.full_name || user?.email}
              </p>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                {activeMembership?.role.name || 'Sem perfil'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void signOut()}
              title="Sair"
              className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-red-600 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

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

      {/* Conteúdo principal */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden"
              aria-label="Abrir menu"
            >
              <Menu className="h-5 w-5" />
            </button>

            {/* Seletor de empresa ativa */}
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-brand-600 dark:text-brand-400" />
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
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label="Alternar tema"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <span className="hidden items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700 dark:bg-brand-950/60 dark:text-brand-300 sm:inline-flex">
              <ShoppingBag className="h-3.5 w-3.5" />
              {activeMembership?.role.name}
            </span>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
