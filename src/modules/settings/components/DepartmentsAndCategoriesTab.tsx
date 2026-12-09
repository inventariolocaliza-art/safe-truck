import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit2, Loader2, Plus } from 'lucide-react';
import { useCompany } from '@/contexts/CompanyContext';
import { useToast } from '@/contexts/ToastContext';
import { Modal } from '@/components/ui/Modal';
import { Badge } from '@/components/ui/Badge';
import {
  settingsService,
  type DepartmentRow,
  type FinancialCategoryRow,
} from '@/modules/settings/services/settingsService';

const CATEGORY_TYPE_LABELS: Record<FinancialCategoryRow['type'], string> = {
  payable: 'Contas a Pagar',
  receivable: 'Contas a Receber',
  both: 'Ambos',
};

export function DepartmentsAndCategoriesTab() {
  const { activeCompany, hasPermission } = useCompany();
  const toast = useToast();
  const qc = useQueryClient();

  const canCreate = hasPermission('settings', 'create');
  const canUpdate = hasPermission('settings', 'update');

  // Departamentos
  const [deptModal, setDeptModal] = useState(false);
  const [editingDept, setEditingDept] = useState<DepartmentRow | null>(null);
  const [deptName, setDeptName] = useState('');
  const [deptCode, setDeptCode] = useState('');
  const [deptActive, setDeptActive] = useState(true);

  // Categorias Financeiras
  const [catModal, setCatModal] = useState(false);
  const [editingCat, setEditingCat] = useState<FinancialCategoryRow | null>(null);
  const [catCode, setCatCode] = useState('');
  const [catName, setCatName] = useState('');
  const [catType, setCatType] = useState<FinancialCategoryRow['type']>('payable');
  const [catActive, setCatActive] = useState(true);

  const { data: departments = [], isLoading: loadingDepts } = useQuery({
    queryKey: ['departments', activeCompany?.id],
    queryFn: () => settingsService.listDepartments(activeCompany!.id),
    enabled: Boolean(activeCompany?.id),
  });

  const { data: categories = [], isLoading: loadingCats } = useQuery({
    queryKey: ['financial-categories', activeCompany?.id],
    queryFn: () => settingsService.listFinancialCategories(activeCompany!.id),
    enabled: Boolean(activeCompany?.id),
  });

  const saveDeptMutation = useMutation({
    mutationFn: () =>
      settingsService.saveDepartment(activeCompany!.id, {
        id: editingDept?.id,
        name: deptName,
        cost_center_code: deptCode,
        is_active: deptActive,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['departments', activeCompany?.id] });
      toast.success(editingDept ? 'Departamento atualizado.' : 'Departamento cadastrado.');
      setDeptModal(false);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao salvar departamento.'),
  });

  const saveCatMutation = useMutation({
    mutationFn: () =>
      settingsService.saveFinancialCategory(activeCompany!.id, {
        id: editingCat?.id,
        code: catCode,
        name: catName,
        type: catType,
        is_active: catActive,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['financial-categories', activeCompany?.id] });
      toast.success(editingCat ? 'Categoria atualizada.' : 'Categoria cadastrada.');
      setCatModal(false);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao salvar categoria.'),
  });

  const openDeptForm = (dept?: DepartmentRow) => {
    setEditingDept(dept ?? null);
    setDeptName(dept?.name ?? '');
    setDeptCode(dept?.cost_center_code ?? '');
    setDeptActive(dept?.is_active ?? true);
    setDeptModal(true);
  };

  const openCatForm = (cat?: FinancialCategoryRow) => {
    setEditingCat(cat ?? null);
    setCatCode(cat?.code ?? '');
    setCatName(cat?.name ?? '');
    setCatType(cat?.type ?? 'payable');
    setCatActive(cat?.is_active ?? true);
    setCatModal(true);
  };

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
      {/* Departamentos */}
      <div className="erp-card p-5">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Departamentos</h3>
            <p className="text-xs text-slate-500">Centros de custo e vinculação de funcionários.</p>
          </div>
          {canCreate && (
            <button
              type="button"
              onClick={() => openDeptForm()}
              className="erp-btn-primary px-3 py-1.5 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              Novo
            </button>
          )}
        </div>

        {loadingDepts ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-brand-600" />
          </div>
        ) : departments.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">
            Nenhum departamento cadastrado nesta empresa.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {departments.map((d) => (
              <div key={d.id} className="flex items-center justify-between py-2.5 text-sm">
                <div>
                  <p className="font-medium text-slate-900 dark:text-white">{d.name}</p>
                  <p className="text-xs text-slate-500">
                    Centro de custo: {d.cost_center_code || '—'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={d.is_active ? 'success' : 'neutral'}>
                    {d.is_active ? 'Ativo' : 'Inativo'}
                  </Badge>
                  {canUpdate && (
                    <button
                      type="button"
                      onClick={() => openDeptForm(d)}
                      className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-brand-600 dark:hover:bg-slate-800"
                    >
                      <Edit2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Categorias Financeiras */}
      <div className="erp-card p-5">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Categorias Financeiras
            </h3>
            <p className="text-xs text-slate-500">
              Classificação de contas a pagar, receber e despesas de funcionários.
            </p>
          </div>
          {canCreate && (
            <button
              type="button"
              onClick={() => openCatForm()}
              className="erp-btn-primary px-3 py-1.5 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              Nova
            </button>
          )}
        </div>

        {loadingCats ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-brand-600" />
          </div>
        ) : categories.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">
            Nenhuma categoria financeira cadastrada.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {categories.map((c) => (
              <div key={c.id} className="flex items-center justify-between py-2.5 text-sm">
                <div>
                  <p className="font-medium text-slate-900 dark:text-white">
                    {c.code ? `${c.code} — ` : ''}
                    {c.name}
                  </p>
                  <p className="text-xs text-slate-500">{CATEGORY_TYPE_LABELS[c.type]}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={c.is_active ? 'success' : 'neutral'}>
                    {c.is_active ? 'Ativa' : 'Inativa'}
                  </Badge>
                  {canUpdate && (
                    <button
                      type="button"
                      onClick={() => openCatForm(c)}
                      className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-brand-600 dark:hover:bg-slate-800"
                    >
                      <Edit2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Modal Departamento */}
      <Modal
        open={deptModal}
        onClose={() => setDeptModal(false)}
        title={editingDept ? 'Editar Departamento' : 'Novo Departamento'}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!deptName.trim()) return;
            saveDeptMutation.mutate();
          }}
          className="space-y-4"
        >
          <div>
            <label className="erp-label">Nome do Departamento *</label>
            <input
              required
              className="erp-input"
              value={deptName}
              onChange={(e) => setDeptName(e.target.value)}
              placeholder="Ex: Operações, Frota, Comercial"
            />
          </div>
          <div>
            <label className="erp-label">Código do Centro de Custo</label>
            <input
              className="erp-input"
              value={deptCode}
              onChange={(e) => setDeptCode(e.target.value)}
              placeholder="Ex: CC-001"
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={deptActive}
              onChange={(e) => setDeptActive(e.target.checked)}
            />
            Departamento ativo
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setDeptModal(false)} className="erp-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={saveDeptMutation.isPending} className="erp-btn-primary">
              {saveDeptMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Salvar
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Categoria Financeira */}
      <Modal
        open={catModal}
        onClose={() => setCatModal(false)}
        title={editingCat ? 'Editar Categoria Financeira' : 'Nova Categoria Financeira'}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!catName.trim()) return;
            saveCatMutation.mutate();
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="erp-label">Código</label>
              <input
                className="erp-input"
                value={catCode}
                onChange={(e) => setCatCode(e.target.value)}
                placeholder="2.05"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="erp-label">Nome *</label>
              <input
                required
                className="erp-input"
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder="Ex: Manutenção de Guindastes"
              />
            </div>
          </div>
          <div>
            <label className="erp-label">Tipo *</label>
            <select
              className="erp-input"
              value={catType}
              onChange={(e) => setCatType(e.target.value as FinancialCategoryRow['type'])}
            >
              <option value="payable">Contas a Pagar</option>
              <option value="receivable">Contas a Receber</option>
              <option value="both">Ambos</option>
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={catActive}
              onChange={(e) => setCatActive(e.target.checked)}
            />
            Categoria ativa
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCatModal(false)} className="erp-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={saveCatMutation.isPending} className="erp-btn-primary">
              {saveCatMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Salvar
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
