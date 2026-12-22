import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FileDown, FileUp, Loader2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { Modal } from '@/components/ui/Modal';
import { IMPORT_COLUMNS, parseStockSheet, readSheetFile, type ImportRow } from '@/modules/inventory/importSheet';
import { inventoryService } from '@/modules/inventory/services/inventoryService';
import { fmtQty } from '@/modules/inventory/stockMath';
import { downloadExcel } from '@/utils/exportExcel';
import { formatCurrencyBRL } from '@/utils/formatters';

const STATUS: Record<ImportRow['status'], { label: string; className: string }> = {
  new: { label: 'Novo', className: 'text-emerald-700 dark:text-emerald-300' },
  balance: { label: 'Só saldo', className: 'text-emerald-700 dark:text-emerald-300' },
  skip: { label: 'Ignorado', className: 'text-slate-500' },
  error: { label: 'Erro', className: 'text-red-600 dark:text-red-400' },
};

export function ImportModal({ companyId, open, onClose }: { companyId: string; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { profile, user } = useAuth();
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');

  const read = useMutation({
    mutationFn: async (file: File) => {
      setFileName(file.name);
      const sheet = await readSheetFile(file);
      // Lista na hora, para comparar com o que está cadastrado agora.
      return parseStockSheet(sheet, await inventoryService.listProducts(companyId));
    },
  });
  const rows = read.data ?? [];
  const toImport = rows.filter((r) => r.status === 'new' || r.status === 'balance');
  const count = (s: ImportRow['status']) => rows.filter((r) => r.status === s).length;

  const save = useMutation({
    mutationFn: () => inventoryService.importProducts(companyId, toImport, profile?.full_name || user?.email || 'Usuário'),
    onSuccess: () => {
      toast.success(`${toImport.length} ${toImport.length === 1 ? 'item importado' : 'itens importados'}.`);
      close();
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: ['inventory', companyId] }),
  });
  function close() {
    if (save.isPending) return;
    read.reset();
    save.reset();
    onClose();
  }

  const error = read.error ?? save.error;

  return (
    <Modal open={open} onClose={close} title="Importar itens do Excel" description="Planilha .xlsx ou .csv, com um item por linha na primeira aba." maxWidthClass="max-w-4xl">
      <div className="space-y-4">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Colunas: <strong>{IMPORT_COLUMNS.slice(0, 2).join(' e ')}</strong> são obrigatórias; {IMPORT_COLUMNS.slice(2).join(', ')} são opcionais. A quantidade entra como
          saldo inicial. Itens com código já cadastrado não são alterados.
        </p>
        <div className="flex flex-wrap gap-2">
          <input
            ref={inputRef}
            type="file"
            aria-label="Planilha de itens"
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              save.reset();
              read.mutate(file);
            }}
          />
          <button type="button" onClick={() => inputRef.current?.click()} disabled={read.isPending || save.isPending} className={rows.length ? 'erp-btn-secondary' : 'erp-btn-primary'}>
            {read.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
            {rows.length ? 'Trocar planilha' : 'Escolher planilha'}
          </button>
          <button type="button" onClick={() => downloadExcel('modelo-estoque', IMPORT_COLUMNS, [])} className="erp-btn-secondary">
            <FileDown className="h-4 w-4" />
            Baixar modelo
          </button>
        </div>

        {error && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {error.message}
            {save.error && ' Parte dos itens pode ter entrado: escolha a planilha de novo para importar só o que faltou.'}
          </p>
        )}

        {rows.length > 0 && (
          <>
            <p className="text-sm text-slate-700 dark:text-slate-300">
              <strong>{fileName}</strong>: {toImport.length} a importar · {count('skip')} já cadastrados · {count('error')} com erro
            </p>
            <div className="max-h-80 overflow-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full min-w-[720px] text-left text-xs tabular-nums">
                <thead className="sticky top-0 bg-slate-50 uppercase text-slate-500 dark:bg-slate-900">
                  <tr>
                    <th className="px-3 py-2">Linha</th>
                    <th className="px-3 py-2">Código</th>
                    <th className="px-3 py-2">Produto</th>
                    <th className="px-3 py-2 text-right">Quantidade</th>
                    <th className="px-3 py-2 text-right">Mínimo</th>
                    <th className="px-3 py-2 text-right">Custo unit.</th>
                    <th className="px-3 py-2">Situação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700 dark:divide-slate-800 dark:text-slate-300">
                  {rows.map((r) => (
                    <tr key={r.line}>
                      <td className="px-3 py-2">{r.line}</td>
                      <td className="px-3 py-2 font-mono">{r.code}</td>
                      <td className="px-3 py-2">
                        {r.name}
                        <span className="block text-slate-500">{[r.category, r.location].filter(Boolean).join(' · ')}</span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">{fmtQty(r.quantity)} {r.unit}</td>
                      <td className="px-3 py-2 text-right">{fmtQty(r.minStock)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">{formatCurrencyBRL(r.unitCost)}</td>
                      <td className="px-3 py-2">
                        <span className={`font-medium ${STATUS[r.status].className}`}>{STATUS[r.status].label}</span>
                        {r.message && <span className="block text-slate-500">{r.message}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={close} disabled={save.isPending} className="erp-btn-secondary">Cancelar</button>
          <button type="button" onClick={() => save.mutate()} disabled={!toImport.length || save.isPending || read.isPending || save.isError} className="erp-btn-primary">
            {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Importar {toImport.length || ''} {toImport.length === 1 ? 'item' : 'itens'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
