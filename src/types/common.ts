import type { Database } from './database.types';

export type PermissionModule =
  | 'dashboard'
  | 'quotes'
  | 'purchase_orders'
  | 'purchases'
  | 'inventory'
  | 'financial'
  | 'billing'
  | 'fleet'
  | 'expenses'
  | 'settings';

export type PermissionAction = 'read' | 'create' | 'update' | 'delete' | 'approve' | 'export';

export type PermissionKey = `${PermissionModule}:${PermissionAction}`;

export type CompanyRow = Database['public']['Tables']['companies']['Row'];
export type ProfileRow = Database['public']['Tables']['profiles']['Row'];
export type RoleRow = Database['public']['Tables']['roles']['Row'];

export interface UserCompanyMembership {
  id: string;
  company_id: string;
  role_id: string;
  department_id: string | null;
  expense_monthly_limit: number;
  is_active: boolean;
  company: CompanyRow;
  role: Pick<RoleRow, 'id' | 'code' | 'name' | 'description'>;
}
