import { useCompany } from '@/contexts/CompanyContext';
import type { PermissionAction, PermissionModule } from '@/types/common';

export function usePermission(module: PermissionModule, action: PermissionAction): boolean {
  const { hasPermission } = useCompany();
  return hasPermission(module, action);
}
