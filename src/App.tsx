import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@/lib/queryClient';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { ToastProvider } from '@/contexts/ToastContext';
import { AuthProvider } from '@/contexts/AuthContext';
import { CompanyProvider } from '@/contexts/CompanyContext';
import { AuthGuard } from '@/components/guards/AuthGuard';
import { PermissionGuard } from '@/components/guards/PermissionGuard';
import { ErpLayout } from '@/layouts/ErpLayout';
import { LoginPage } from '@/modules/auth/pages/LoginPage';
import { CompanyOnboardingPage } from '@/modules/auth/pages/CompanyOnboardingPage';
import { DashboardOverviewPage } from '@/modules/dashboard/pages/DashboardOverviewPage';
import { QuotesPage } from '@/modules/quotes/pages/QuotesPage';
import { QuoteEditorPage } from '@/modules/quotes/pages/QuoteEditorPage';
import { SettingsPage } from '@/modules/settings/pages/SettingsPage';
import { ModulePlaceholder } from '@/components/feedback/ModulePlaceholder';

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <CompanyProvider>
            <BrowserRouter>
              <Routes>
                <Route path="/login" element={<LoginPage />} />

                <Route element={<AuthGuard />}>
                  <Route path="/onboarding" element={<CompanyOnboardingPage />} />

                  <Route element={<ErpLayout />}>
                    <Route path="/" element={<DashboardOverviewPage />} />
                    <Route
                      path="/orcamentos"
                      element={
                        <PermissionGuard module="quotes">
                          <QuotesPage />
                        </PermissionGuard>
                      }
                    />
                    <Route
                      path="/orcamentos/novo"
                      element={
                        <PermissionGuard module="quotes" action="create">
                          <QuoteEditorPage />
                        </PermissionGuard>
                      }
                    />
                    <Route
                      path="/orcamentos/:id"
                      element={
                        <PermissionGuard module="quotes">
                          <QuoteEditorPage />
                        </PermissionGuard>
                      }
                    />
                    <Route
                      path="/pedidos-compra"
                      element={
                        <ModulePlaceholder
                          title="Pedidos de Compra"
                          phase={6}
                          description="Geração sequencial única por empresa a partir de orçamentos aprovados com rastreabilidade."
                        />
                      }
                    />
                    <Route
                      path="/compras"
                      element={
                        <ModulePlaceholder
                          title="Módulo de Compras"
                          phase={6}
                          description="Gestão de compras integrada ao estoque com sugestão automática de reposição e conferência."
                        />
                      }
                    />
                    <Route
                      path="/estoque"
                      element={
                        <ModulePlaceholder
                          title="Módulo de Estoque"
                          phase={7}
                          description="Produtos, categorias, saldos, estoque mínimo e movimentações auditadas por empresa."
                        />
                      }
                    />
                    <Route
                      path="/financeiro"
                      element={
                        <ModulePlaceholder
                          title="Módulo Financeiro"
                          phase={8}
                          description="Contas a pagar, contas a receber, baixas, inadimplência e fluxo de caixa."
                        />
                      }
                    />
                    <Route
                      path="/faturamento"
                      element={
                        <ModulePlaceholder
                          title="Faturamento e Notas Fiscais"
                          phase={8}
                          description="Emissão via API fiscal, registro de notas externas e controle de situação."
                        />
                      }
                    />
                    <Route
                      path="/frotas"
                      element={
                        <ModulePlaceholder
                          title="Controle de Frotas"
                          phase={9}
                          description="Veículos, abastecimentos, consumo médio, manutenções, pneus, multas, seguros e indicadores."
                        />
                      }
                    />
                    <Route
                      path="/despesas"
                      element={
                        <ModulePlaceholder
                          title="Despesas de Funcionários (PWA)"
                          phase={10}
                          description="Aplicativo PWA para envio de comprovantes e painel administrativo de aprovação integrado ao financeiro."
                        />
                      }
                    />
                    <Route
                      path="/configuracoes"
                      element={
                        <PermissionGuard module="settings" action="read">
                          <SettingsPage />
                        </PermissionGuard>
                      }
                    />
                  </Route>
                </Route>

                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </BrowserRouter>
            </CompanyProvider>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
export default App;
