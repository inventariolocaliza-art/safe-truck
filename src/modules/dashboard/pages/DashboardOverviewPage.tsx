import { Building2, CheckCircle2, ShieldCheck, UserCheck } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useCompany } from '@/contexts/CompanyContext';
import { formatCnpj } from '@/utils/formatters';

export function DashboardOverviewPage() {
  const { profile, user } = useAuth();
  const { activeCompany, activeMembership, permissions } = useCompany();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
          Painel Geral — {activeCompany?.trade_name}
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Autenticação, isolamento multiempresa e controle de permissões (Fase 2) ativos.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="erp-card p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-400">
              <Building2 className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
                Empresa Ativa
              </p>
              <p className="truncate text-base font-semibold text-slate-900 dark:text-white">
                {activeCompany?.trade_name}
              </p>
            </div>
          </div>
          <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
            CNPJ: {activeCompany ? formatCnpj(activeCompany.cnpj) : '—'}
          </p>
        </div>

        <div className="erp-card p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
              <UserCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
                Usuário Autenticado
              </p>
              <p className="truncate text-base font-semibold text-slate-900 dark:text-white">
                {profile?.full_name || user?.email}
              </p>
            </div>
          </div>
          <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">{user?.email}</p>
        </div>

        <div className="erp-card p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-violet-50 text-violet-600 dark:bg-violet-950/60 dark:text-violet-400">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
                Perfil & Permissões
              </p>
              <p className="truncate text-base font-semibold text-slate-900 dark:text-white">
                {activeMembership?.role.name}
              </p>
            </div>
          </div>
          <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
            {activeMembership?.role.code === 'admin'
              ? 'Acesso administrativo completo'
              : `${permissions.size} permissões granulares ativas`}
          </p>
        </div>
      </div>

      <div className="erp-card p-6">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Base de Banco de Dados e Autenticação Concluída (Fase 2)
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Os indicadores reais do Dashboard serão integrados na <strong>Fase 4</strong> conforme
              os módulos operacionais (Configurações, Orçamentos, Compras, Estoque, Financeiro,
              Frotas e Despesas) forem implementados nas próximas etapas.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
