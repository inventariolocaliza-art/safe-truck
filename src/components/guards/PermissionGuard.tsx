import type { ReactNode } from 'react';
import { ShieldAlert } from 'lucide-react';
import { useCompany } from '@/contexts/CompanyContext';
import type { PermissionAction, PermissionModule } from '@/types/common';

interface PermissionGuardProps {
  module: PermissionModule;
  action?: PermissionAction;
  children: ReactNode;
}

export function PermissionGuard({ module, action = 'read', children }: PermissionGuardProps) {
  const { hasPermission } = useCompany();

  if (!hasPermission(module, action)) {
    return (
      <div className="erp-card flex flex-col items-center justify-center px-6 py-14 text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-400">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h2 className="text-base font-semibold text-slate-900 dark:text-white">Acesso restrito</h2>
        <p className="mt-1 max-w-md text-sm text-slate-500 dark:text-slate-400">
          Seu perfil nesta empresa não possui permissão para acessar este recurso.
        </p>
      </div>
    );
  }

  return <>{children}</>;
}
