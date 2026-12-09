import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Edit2, Loader2, Plus } from 'lucide-react';
import { useToast } from '@/contexts/ToastContext';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { EmptyState } from '@/components/feedback/EmptyState';
import { inventoryService } from '@/modules/inventory/services/inventoryService';
import type { ProductWithBalance, StockCategory } from '@/modules/inventory/types';

export function CategoriesTab({
  companyId,
  categories,
  products,
  canEdit,
}: {
  companyId: string;
  categories: StockCategory[];
  products: ProductWithBalance[];
  canEdit: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState<StockCategory | null | undefined>(undefined);
  const [name, setName] = useState('');
  const [isActive, setIsActive] = useState(true);

  const open = (c: StockCategory | null) => {
    setEditing(c);
    setName(c?.name ?? '');
    setIsActive(c?.isActive ?? true);
  };

  const save = useMutation({
    mutationFn: () => inventoryService.saveCategory(companyId, { id: editing?.id, name, isActive }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['inventory', companyId] });
      toast.success(editing ? 'Categoria atualizada.' : 'Categoria cadastrada.');
      setEditing(undefined);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao salvar categoria.'),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <div className="space-y-4">
      {canEdit && (
        <div className="flex justify-end">
          <button type="button" onClick={() => open(null)} className="erp-btn-primary">
            <Plus className="h-4 w-4" />
            Nova categoria
          </button>
        </div>
      )}

      {categories.length === 0 ? (
        <EmptyState title="Nenhuma categoria" description="Crie categorias para organizar os produtos do estoque." />
      ) : (
        <div className="erp-card overflow-hidden">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Categoria</th>
                <th className="px-4 py-3 text-right">Produtos</th>
                <th className="px-4 py-3">Status</th>
                {canEdit && <th className="px-4 py-3 text-right">Ações</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
              {categories.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-3 font-medium text-slate-900 dark:text-white">{c.name}</td>
                  <td className="px-4 py-3 text-right text-slate-600 dark:text-slate-300">
                    {products.filter((p) => p.categoryId === c.id).length}
                  </td>
                  <td className="px-4 py-3">
                    <Badge variant={c.isActive ? 'success' : 'neutral'}>{c.isActive ? 'Ativa' : 'Inativa'}</Badge>
                  </td>
                  {canEdit && (
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => open(c)}
                        className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-brand-600 dark:hover:bg-slate-800"
                        aria-label={`Editar ${c.name}`}
                        title="Editar categoria"
                      >
                        <Edit2 className="h-4 w-4" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={editing !== undefined} onClose={() => setEditing(undefined)} title={editing ? 'Editar categoria' : 'Nova categoria'}>
        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className="erp-label" htmlFor="cat-name">Nome *</label>
            <input id="cat-name" className="erp-input" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
            <input type="checkbox" className="rounded border-slate-300" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
            Categoria ativa
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setEditing(undefined)} className="erp-btn-secondary">Cancelar</button>
            <button type="submit" disabled={save.isPending} className="erp-btn-primary">
              {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Salvar
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
