import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Save } from 'lucide-react';
import { useCompany } from '@/contexts/CompanyContext';
import { useToast } from '@/contexts/ToastContext';
import { Badge } from '@/components/ui/Badge';
import { settingsService } from '@/modules/settings/services/settingsService';
import { formatDateBR } from '@/utils/formatters';

export function GeneralParamsAndAuditTab() {
  const { activeCompany, hasPermission } = useCompany();
  const toast = useToast();
  const qc = useQueryClient();
  const canUpdate = hasPermission('settings', 'update');

  const [validityDays, setValidityDays] = useState(15);
  const [requireReceipt, setRequireReceipt] = useState(true);
  const [allowNegativeStock, setAllowNegativeStock] = useState(false);
  const [fiscalProvider, setFiscalProvider] = useState('external');
  const [fiscalEnv, setFiscalEnv] = useState<'homologation' | 'production'>('homologation');

  const { data: settings, isLoading: loadingSettings } = useQuery({
    queryKey: ['company-settings', activeCompany?.id],
    queryFn: () => settingsService.getCompanySettings(activeCompany!.id),
    enabled: Boolean(activeCompany?.id),
  });

  const { data: logs = [], isLoading: loadingLogs } = useQuery({
    queryKey: ['audit-logs', activeCompany?.id],
    queryFn: () => settingsService.listAuditLogs(activeCompany!.id, 80),
    enabled: Boolean(activeCompany?.id),
  });

  useEffect(() => {
    if (!settings) return;
    setValidityDays(settings.default_quote_validity_days);
    setRequireReceipt(settings.require_expense_receipt);
    setAllowNegativeStock(settings.allow_negative_stock);
    setFiscalProvider(settings.fiscal_provider);
    setFiscalEnv(settings.fiscal_environment);
  }, [settings]);

  const saveMutation = useMutation({
    mutationFn: () =>
      settingsService.updateCompanySettings(activeCompany!.id, {
        default_quote_validity_days: validityDays,
        require_expense_receipt: requireReceipt,
        allow_negative_stock: allowNegativeStock,
        fiscal_provider: fiscalProvider,
        fiscal_environment: fiscalEnv,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['company-settings', activeCompany?.id] });
      void qc.invalidateQueries({ queryKey: ['audit-logs', activeCompany?.id] });
      toast.success('Parâmetros da empresa salvos.');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Erro ao salvar parâmetros.'),
  });

  return (
    <div className="space-y-6">
      {/* Parâmetros Gerais */}
      <div className="erp-card p-5">
        <div className="mb-4">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Parâmetros Operacionais — {activeCompany?.trade_name}
          </h3>
          <p className="text-xs text-slate-500">
            Regras aplicadas a orçamentos, estoque, despesas e faturamento desta empresa.
          </p>
        </div>

        {loadingSettings ? (
          <div className="flex justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-brand-600" />
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveMutation.mutate();
            }}
            className="space-y-4"
          >
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label className="erp-label">Validade Padrão de Orçamento (dias)</label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  disabled={!canUpdate}
                  className="erp-input"
                  value={validityDays}
                  onChange={(e) => setValidityDays(Number(e.target.value) || 15)}
                />
              </div>

              <div>
                <label className="erp-label">Provedor de Notas Fiscais</label>
                <select
                  disabled={!canUpdate}
                  className="erp-input"
                  value={fiscalProvider}
                  onChange={(e) => setFiscalProvider(e.target.value)}
                >
                  <option value="external">Registro Externo / Manual</option>
                  <option value="focusnfe">Focus NFe (API)</option>
                  <option value="plugnotas">PlugNotas (API)</option>
                  <option value="nuvemfiscal">Nuvem Fiscal (API)</option>
                </select>
              </div>

              <div>
                <label className="erp-label">Ambiente Fiscal</label>
                <select
                  disabled={!canUpdate}
                  className="erp-input"
                  value={fiscalEnv}
                  onChange={(e) => setFiscalEnv(e.target.value as 'homologation' | 'production')}
                >
                  <option value="homologation">Homologação (Testes)</option>
                  <option value="production">Produção</option>
                </select>
              </div>
            </div>

            <div className="flex flex-col gap-2.5 pt-1 sm:flex-row sm:gap-6">
              <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  disabled={!canUpdate}
                  checked={requireReceipt}
                  onChange={(e) => setRequireReceipt(e.target.checked)}
                />
                Exigir comprovante/foto no App de Despesas
              </label>

              <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  disabled={!canUpdate}
                  checked={allowNegativeStock}
                  onChange={(e) => setAllowNegativeStock(e.target.checked)}
                />
                Permitir saída com estoque negativo
              </label>
            </div>

            {canUpdate && (
              <div className="flex justify-end pt-2">
                <button type="submit" disabled={saveMutation.isPending} className="erp-btn-primary">
                  {saveMutation.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  Salvar Parâmetros
                </button>
              </div>
            )}
          </form>
        )}
      </div>

      {/* Auditoria */}
      <div className="erp-card p-5">
        <div className="mb-4">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Trilha de Auditoria (Últimos 80 eventos)
          </h3>
          <p className="text-xs text-slate-500">
            Registro imutável das alterações realizadas nos cadastros e operações desta empresa.
          </p>
        </div>

        {loadingLogs ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-brand-600" />
          </div>
        ) : logs.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">
            Nenhum evento de auditoria registrado ainda.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-900/60">
                <tr>
                  <th className="px-3 py-2.5">Data</th>
                  <th className="px-3 py-2.5">Entidade</th>
                  <th className="px-3 py-2.5">Ação</th>
                  <th className="px-3 py-2.5">ID do Registro</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                      {formatDateBR(log.created_at)}{' '}
                      {new Date(log.created_at).toLocaleTimeString('pt-BR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="px-3 py-2 font-medium text-slate-900 dark:text-white">
                      {log.entity_type}
                    </td>
                    <td className="px-3 py-2">
                      <Badge
                        variant={
                          log.action === 'DELETE' || log.action === 'REJECT'
                            ? 'danger'
                            : log.action === 'INSERT' || log.action === 'APPROVE'
                              ? 'success'
                              : 'info'
                        }
                      >
                        {log.action}
                      </Badge>
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-500">
                      {log.entity_id ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
