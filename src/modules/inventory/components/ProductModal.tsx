import { useEffect } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { Modal } from '@/components/ui/Modal';
import { QuotePhotos } from '@/modules/quotes/components/QuotePhotos';
import { inventoryService } from '@/modules/inventory/services/inventoryService';
import type { ProductWithBalance, StockCategory } from '@/modules/inventory/types';

const schema = z.object({
  code: z.string().trim().min(1, 'Informe o código.'),
  name: z.string().trim().min(2, 'Informe o nome.'),
  categoryId: z.string(),
  unit: z.string().trim().min(1, 'Informe a unidade.'),
  minStock: z.coerce.number().min(0, 'Não pode ser negativo.'),
  unitCost: z.coerce.number().min(0, 'Não pode ser negativo.'),
  location: z.string(),
  isActive: z.boolean(),
  initialBalance: z.coerce.number().min(0, 'Não pode ser negativo.'),
  photo: z.string().nullable(),
});

type Form = z.infer<typeof schema>;

const EMPTY: Form = { code: '', name: '', categoryId: '', unit: 'un', minStock: 0, unitCost: 0, location: '', isActive: true, initialBalance: 0, photo: null };

/** `product` undefined = fechado; null = novo produto. */
export function ProductModal({
  companyId,
  product,
  categories,
  onClose,
}: {
  companyId: string;
  product: ProductWithBalance | null | undefined;
  categories: StockCategory[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const { profile, user } = useAuth();
  const form = useForm<Form>({ resolver: zodResolver(schema), defaultValues: EMPTY });
  const errors = form.formState.errors;
  const photo = form.watch('photo');

  useEffect(() => {
    if (product === undefined) return;
    form.reset(product ? { ...product, categoryId: product.categoryId ?? '', initialBalance: 0, photo: product.photo ?? null } : EMPTY);
  }, [product, form]);

  const save = useMutation({
    mutationFn: (v: Form) =>
      inventoryService.saveProduct(companyId, { ...v, id: product?.id }, profile?.full_name || user?.email || 'Usuário'),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['inventory', companyId] });
      toast.success(product ? 'Produto atualizado.' : 'Produto cadastrado.');
      onClose();
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao salvar produto.'),
  });

  const msg = (m?: string) => m && <p className="mt-1 text-xs text-red-600">{m}</p>;

  return (
    <Modal open={product !== undefined} onClose={onClose} title={product ? 'Editar produto' : 'Novo produto'} maxWidthClass="max-w-2xl">
      <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="space-y-4">
        <div>
          <span className="erp-label">Foto do item</span>
          <div className="w-32">
            <QuotePhotos
              photos={photo ? [photo] : []}
              editable
              max={1}
              grid="grid-cols-1"
              onChange={(p) => form.setValue('photo', p[0] ?? null, { shouldDirty: true })}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="erp-label" htmlFor="pr-code">Código *</label>
            <input id="pr-code" className="erp-input uppercase" {...form.register('code')} />
            {msg(errors.code?.message)}
          </div>
          <div className="sm:col-span-2">
            <label className="erp-label" htmlFor="pr-name">Nome *</label>
            <input id="pr-name" className="erp-input" {...form.register('name')} />
            {msg(errors.name?.message)}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="erp-label" htmlFor="pr-cat">Categoria</label>
            <select id="pr-cat" className="erp-input" {...form.register('categoryId')}>
              <option value="">Sem categoria</option>
              {categories.filter((c) => c.isActive || c.id === product?.categoryId).map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="erp-label" htmlFor="pr-unit">Unidade *</label>
            <input id="pr-unit" className="erp-input" placeholder="un, m, L, par…" {...form.register('unit')} />
            {msg(errors.unit?.message)}
          </div>
          <div>
            <label className="erp-label" htmlFor="pr-loc">Localização</label>
            <input id="pr-loc" className="erp-input" placeholder="Ex.: prateleira 3" {...form.register('location')} />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="erp-label" htmlFor="pr-min">Estoque mínimo *</label>
            <input id="pr-min" type="number" step="any" min="0" className="erp-input" {...form.register('minStock')} />
            {msg(errors.minStock?.message)}
          </div>
          <div>
            <label className="erp-label" htmlFor="pr-cost">Custo unitário (R$)</label>
            <input id="pr-cost" type="number" step="0.01" min="0" className="erp-input" {...form.register('unitCost')} />
            {msg(errors.unitCost?.message)}
          </div>
          {!product && (
            <div>
              <label className="erp-label" htmlFor="pr-init">Saldo inicial</label>
              <input id="pr-init" type="number" step="any" min="0" className="erp-input" {...form.register('initialBalance')} />
              {msg(errors.initialBalance?.message)}
            </div>
          )}
        </div>

        {product && (
          <p className="text-xs text-slate-500">
            O saldo não é editado aqui: use entrada, saída ou ajuste de inventário para manter o histórico.
          </p>
        )}

        <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
          <input type="checkbox" className="rounded border-slate-300" {...form.register('isActive')} />
          Produto ativo (inativo não recebe movimentações)
        </label>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="erp-btn-secondary">Cancelar</button>
          <button type="submit" disabled={save.isPending} className="erp-btn-primary">
            {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Salvar
          </button>
        </div>
      </form>
    </Modal>
  );
}
