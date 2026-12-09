import { useState } from 'react';
import { EntriesTab } from '@/modules/financial/components/EntriesTab';
import { ReportsTab } from '@/modules/financial/components/ReportsTab';

const TABS = [
  ['payable', 'Contas a pagar'],
  ['receivable', 'Contas a receber'],
  ['reports', 'Relatórios'],
] as const;

export function FinancialPage() {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('payable');

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">Financeiro</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Contas a pagar e a receber, baixas, inadimplência e relatórios.</p>
      </div>

      <div className="flex gap-1 border-b border-slate-200 dark:border-slate-800" role="tablist">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`-mb-px border-b-2 px-4 py-2.5 text-sm font-medium transition ${
              tab === key
                ? 'border-brand-600 text-brand-700 dark:border-cyan-400 dark:text-white'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'reports' ? <ReportsTab /> : <EntriesTab key={tab} kind={tab} />}
    </div>
  );
}
