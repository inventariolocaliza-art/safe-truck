import { Construction } from 'lucide-react';

interface ModulePlaceholderProps {
  title: string;
  phase: number;
  description: string;
}

export function ModulePlaceholder({ title, phase, description }: ModulePlaceholderProps) {
  return (
    <div className="erp-card flex flex-col items-center justify-center px-6 py-16 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-400">
        <Construction className="h-6 w-6" />
      </div>
      <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
        Previsto para a Fase {phase}
      </span>
      <h1 className="mt-3 text-xl font-semibold text-slate-900 dark:text-white">{title}</h1>
      <p className="mt-1 max-w-md text-sm text-slate-500 dark:text-slate-400">{description}</p>
    </div>
  );
}
