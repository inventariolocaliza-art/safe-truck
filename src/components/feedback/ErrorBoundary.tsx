import { Component, type ReactNode } from 'react';

/** Sem isto, um erro de renderização desmonta o app inteiro e sobra só a tela escura. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error('Erro de renderização:', error);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 p-6 text-slate-100">
        <div className="w-full max-w-lg space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-6">
          <h1 className="text-lg font-semibold">Algo deu errado nesta tela</h1>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded bg-slate-950 p-3 text-xs text-red-300">
            {error.message}
            {'\n'}
            {error.stack?.split('\n').slice(1, 4).join('\n')}
          </pre>
          <div className="flex gap-2">
            <button type="button" onClick={() => window.location.reload()} className="erp-btn-primary">
              Recarregar
            </button>
            <button type="button" onClick={() => window.location.assign('/')} className="erp-btn-secondary">
              Ir para o início
            </button>
          </div>
        </div>
      </div>
    );
  }
}
