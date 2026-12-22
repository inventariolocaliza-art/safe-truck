import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Edit2, Loader2, Plus, Search } from 'lucide-react';
import { useCompany } from '@/contexts/CompanyContext';
import { useToast } from '@/contexts/ToastContext';
import { Modal } from '@/components/ui/Modal';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/feedback/EmptyState';
import { QUOTE_SETTINGS, quotesService } from '@/modules/quotes/services/quotesService';
import { nextCatalogCode, priceMarginPct } from '@/modules/quotes/quoteMath';
import { KIND_LABEL, type CatalogItem } from '@/modules/quotes/types';
import { formatCurrencyBRL } from '@/utils/formatters';

const itemSchema = z.object({
  code: z.string().trim().min(1, 'Informe o código.'),
  name: z.string().trim().min(2, 'Informe o nome.'),
  kind: z.enum(['product', 'service']),
  unit: z.string().trim().min(1, 'Informe a unidade.'),
  unitCost: z.coerce.number().min(0, 'O custo não pode ser negativo.'),
  unitPrice: z.coerce.number().min(0, 'O preço não pode ser negativo.'),
  isActive: z.boolean(),
  // Dados fiscais da peça (NF-e); opcionais no cadastro, conferidos na emissão
  ncm: z.string().trim().regex(/^(\d{8})?$/, 'NCM tem 8 dígitos.').optional(),
  cfop: z.string().trim().regex(/^(\d{4})?$/, 'CFOP tem 4 dígitos.').optional(),
  origin: z.string().optional(),
  icmsCode: z.string().trim().regex(/^(\d{2,3})?$/, 'CSOSN tem 3 dígitos (CST, 2).').optional(),
  cest: z.string().trim().regex(/^(\d{7})?$/, 'CEST tem 7 dígitos.').optional(),
});

type ItemForm = z.infer<typeof itemSchema>;

const EMPTY: ItemForm = { code: '', name: '', kind: 'product', unit: 'un', unitCost: 0, unitPrice: 0, isActive: true, ncm: '', cfop: '5102', origin: '0', icmsCode: '', cest: '' };

const ORIGINS: [string, string][] = [
  ['0', '0 — Nacional'],
  ['1', '1 — Estrangeira, importação direta'],
  ['2', '2 — Estrangeira, comprada no mercado interno'],
  ['3', '3 — Nacional, mais de 40% importado'],
  ['4', '4 — Nacional, processo produtivo básico'],
  ['5', '5 — Nacional, até 40% importado'],
  ['6', '6 — Estrangeira, importação direta, sem similar'],
  ['7', '7 — Estrangeira, mercado interno, sem similar'],
  ['8', '8 — Nacional, mais de 70% importado'],
];

export function MarginText({ pct }: { pct: number }) {
  const low = pct < QUOTE_SETTINGS.minMarginPct;
  return (
    <span className={low ? 'font-medium text-red-600 dark:text-red-400' : 'text-slate-700 dark:text-slate-200'}>
      {pct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%
    </span>
  );
}

export function CatalogTab() {
  const { activeCompany, hasPermission } = useCompany();
  const companyId = activeCompany?.id ?? '';
  const toast = useToast();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<CatalogItem | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const canEdit = hasPermission('quotes', 'create') || hasPermission('quotes', 'update');

  const { data: catalog = [], isLoading } = useQuery({
    queryKey: ['quote-catalog', companyId],
    queryFn: () => quotesService.listCatalog(companyId),
    enabled: Boolean(companyId),
  });

  const form = useForm<ItemForm>({ resolver: zodResolver(itemSchema), defaultValues: EMPTY });
  const [cost, price, kind] = form.watch(['unitCost', 'unitPrice', 'kind']);

  // Item novo: código automático (PC peça / SV serviço), refeito ao trocar o tipo
  useEffect(() => {
    if (modalOpen && !editing) form.setValue('code', nextCatalogCode(catalog.map((c) => c.code), kind));
  }, [modalOpen, editing, kind, catalog, form]);

  const save = useMutation({
    mutationFn: (values: ItemForm) => quotesService.saveCatalogItem(companyId, { ...values, id: editing?.id }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['quote-catalog', companyId] });
      toast.success(editing ? 'Item atualizado.' : 'Item cadastrado.');
      setModalOpen(false);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao salvar item.'),
  });

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return term ? catalog.filter((c) => `${c.code} ${c.name}`.toLowerCase().includes(term)) : catalog;
  }, [catalog, search]);

  const open = (item: CatalogItem | null) => {
    setEditing(item);
    form.reset(item ? { ...EMPTY, ...item } : EMPTY);
    setModalOpen(true);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por código ou nome..."
            className="erp-input pl-9"
          />
        </div>
        {canEdit && (
          <button type="button" onClick={() => open(null)} className="erp-btn-primary">
            <Plus className="h-4 w-4" />
            Novo item
          </button>
        )}
      </div>

      {isLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          title="Nenhum item encontrado"
          description="Cadastre produtos e serviços com custo e preço para usar nos orçamentos."
        />
      ) : (
        <div className="erp-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">Código</th>
                  <th className="px-4 py-3">Nome</th>
                  <th className="px-4 py-3">Tipo</th>
                  <th className="px-4 py-3 text-right">Custo</th>
                  <th className="px-4 py-3 text-right">Preço</th>
                  <th className="px-4 py-3 text-right">Margem</th>
                  <th className="px-4 py-3">Status</th>
                  {canEdit && <th className="px-4 py-3 text-right">Ações</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
                {filtered.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-mono text-xs text-slate-600 dark:text-slate-300">{row.code}</td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900 dark:text-white">{row.name}</p>
                      <p className="text-xs text-slate-500">por {row.unit}</p>
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{KIND_LABEL[row.kind]}</td>
                    <td className="px-4 py-3 text-right text-slate-600 dark:text-slate-300">{formatCurrencyBRL(row.unitCost)}</td>
                    <td className="px-4 py-3 text-right font-medium text-slate-900 dark:text-white">{formatCurrencyBRL(row.unitPrice)}</td>
                    <td className="px-4 py-3 text-right">
                      <MarginText pct={priceMarginPct(row.unitCost, row.unitPrice)} />
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={row.isActive ? 'success' : 'neutral'}>{row.isActive ? 'Ativo' : 'Inativo'}</Badge>
                    </td>
                    {canEdit && (
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => open(row)}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-brand-600 dark:hover:bg-slate-800"
                          title="Editar item"
                          aria-label={`Editar ${row.name}`}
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
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'Editar item' : 'Novo produto ou serviço'}>
        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="erp-label" htmlFor="cat-code">Código *</label>
              <input id="cat-code" readOnly={!editing} title={editing ? undefined : 'Gerado automaticamente: PC para peça, SV para serviço'} className={`erp-input uppercase ${editing ? '' : 'bg-slate-50 font-mono text-slate-600 dark:bg-slate-800/60 dark:text-slate-300'}`} {...form.register('code')} />
              {form.formState.errors.code && <p className="mt-1 text-xs text-red-600">{form.formState.errors.code.message}</p>}
            </div>
            <div>
              <label className="erp-label" htmlFor="cat-kind">Tipo *</label>
              <select id="cat-kind" className="erp-input" {...form.register('kind')}>
                <option value="product">Peça / produto</option>
                <option value="service">Serviço</option>
              </select>
            </div>
            <div>
              <label className="erp-label" htmlFor="cat-unit">Unidade *</label>
              <input id="cat-unit" className="erp-input" placeholder="un, h, m, diária…" {...form.register('unit')} />
              {form.formState.errors.unit && <p className="mt-1 text-xs text-red-600">{form.formState.errors.unit.message}</p>}
            </div>
          </div>

          <div>
            <label className="erp-label" htmlFor="cat-name">Nome *</label>
            <input id="cat-name" className="erp-input" {...form.register('name')} />
            {form.formState.errors.name && <p className="mt-1 text-xs text-red-600">{form.formState.errors.name.message}</p>}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="erp-label" htmlFor="cat-cost">Custo (R$) *</label>
              <input id="cat-cost" type="number" step="0.01" min="0" className="erp-input" {...form.register('unitCost')} />
              {form.formState.errors.unitCost && <p className="mt-1 text-xs text-red-600">{form.formState.errors.unitCost.message}</p>}
            </div>
            <div>
              <label className="erp-label" htmlFor="cat-price">Preço de venda (R$) *</label>
              <input id="cat-price" type="number" step="0.01" min="0" className="erp-input" {...form.register('unitPrice')} />
              {form.formState.errors.unitPrice && <p className="mt-1 text-xs text-red-600">{form.formState.errors.unitPrice.message}</p>}
            </div>
            <div>
              <p className="erp-label">Margem</p>
              <p className="py-2.5 text-sm">
                <MarginText pct={priceMarginPct(Number(cost) || 0, Number(price) || 0)} />
                <span className="ml-1 text-xs text-slate-400">(mín. {QUOTE_SETTINGS.minMarginPct}%)</span>
              </p>
            </div>
          </div>

          {kind === 'product' && (
            <fieldset className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Dados fiscais (NF-e)</legend>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {([
                  ['ncm', 'NCM', '8708.30.90', 'ncm'],
                  ['cfop', 'CFOP', '5102', 'cfop'],
                  ['icmsCode', 'CSOSN / CST', '102', 'icmsCode'],
                  ['cest', 'CEST (se tiver ST)', '01.075.00', 'cest'],
                ] as const).map(([name, label, ph]) => (
                  <div key={name}>
                    <label className="erp-label" htmlFor={`cat-${name}`}>{label}</label>
                    <input id={`cat-${name}`} inputMode="numeric" placeholder={ph} className="erp-input font-mono" {...form.register(name, { setValueAs: (v: string) => (v ?? '').replace(/\D/g, '') })} />
                    {form.formState.errors[name] && <p className="mt-1 text-xs text-red-600">{form.formState.errors[name]?.message}</p>}
                  </div>
                ))}
                <div className="sm:col-span-2">
                  <label className="erp-label" htmlFor="cat-origin">Origem</label>
                  <select id="cat-origin" className="erp-input" {...form.register('origin')}>
                    {ORIGINS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
              </div>
              <p className="mt-2 text-xs text-slate-500">Copie da nota que o contador já emite para esta peça. Sem NCM, a peça não entra em NF-e.</p>
            </fieldset>
          )}

          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
            <input type="checkbox" className="rounded border-slate-300" {...form.register('isActive')} />
            Item ativo (aparece na seleção de itens do orçamento)
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="erp-btn-secondary">
              Cancelar
            </button>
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
