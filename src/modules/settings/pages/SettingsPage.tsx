import { useState } from 'react';
import { Building2, FileKey2, FolderTree, Shield, Sliders, Truck, Users } from 'lucide-react';
import { CompaniesTab } from '@/modules/settings/components/CompaniesTab';
import { CustomersTab } from '@/modules/settings/components/CustomersTab';
import { SuppliersTab } from '@/modules/settings/components/SuppliersTab';
import { DepartmentsAndCategoriesTab } from '@/modules/settings/components/DepartmentsAndCategoriesTab';
import { UsersAndRolesTab } from '@/modules/settings/components/UsersAndRolesTab';
import { GeneralParamsAndAuditTab } from '@/modules/settings/components/GeneralParamsAndAuditTab';
import { FiscalTab } from '@/modules/settings/components/FiscalTab';

type SettingsTabKey =
  | 'companies'
  | 'customers'
  | 'suppliers'
  | 'structure'
  | 'access'
  | 'fiscal'
  | 'params';

const TABS: Array<{ key: SettingsTabKey; label: string; icon: typeof Building2 }> = [
  { key: 'companies', label: 'Empresas', icon: Building2 },
  { key: 'customers', label: 'Clientes', icon: Users },
  { key: 'suppliers', label: 'Fornecedores', icon: Truck },
  { key: 'structure', label: 'Departamentos & Categorias', icon: FolderTree },
  { key: 'access', label: 'Usuários & Permissões', icon: Shield },
  { key: 'fiscal', label: 'Fiscal (NF-e / NFS-e)', icon: FileKey2 },
  { key: 'params', label: 'Parâmetros & Auditoria', icon: Sliders },
];

export function SettingsPage() {
  const [activeTab, setActiveTab] = useState<SettingsTabKey>('companies');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
          Configurações e Cadastros
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Gestão das empresas Eleva Truck e Safe Truck, cadastros mestres, permissões e auditoria.
        </p>
      </div>

      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-3 dark:border-slate-800">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                isActive
                  ? 'bg-brand-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      <div>
        {activeTab === 'companies' && <CompaniesTab />}
        {activeTab === 'customers' && <CustomersTab />}
        {activeTab === 'suppliers' && <SuppliersTab />}
        {activeTab === 'structure' && <DepartmentsAndCategoriesTab />}
        {activeTab === 'access' && <UsersAndRolesTab />}
        {activeTab === 'fiscal' && <FiscalTab />}
        {activeTab === 'params' && <GeneralParamsAndAuditTab />}
      </div>
    </div>
  );
}
