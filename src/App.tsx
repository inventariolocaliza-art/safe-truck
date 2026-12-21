import { BrowserRouter, HashRouter, Navigate, Route, Routes } from 'react-router-dom';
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
import { InventoryPage } from '@/modules/inventory/pages/InventoryPage';
import { PurchaseOrdersPage } from '@/modules/purchaseOrders/pages/PurchaseOrdersPage';
import { PurchaseOrderPage } from '@/modules/purchaseOrders/pages/PurchaseOrderPage';
import { ClientApprovalPage } from '@/modules/quotes/pages/ClientApprovalPage';
import { SettingsPage } from '@/modules/settings/pages/SettingsPage';
import { PurchasesPage } from '@/modules/purchases/pages/PurchasesPage';
import { PurchaseEditorPage } from '@/modules/purchases/pages/PurchaseEditorPage';
import { FinancialPage } from '@/modules/financial/pages/FinancialPage';
import { BillingPage } from '@/modules/financial/pages/BillingPage';
import { FleetPage } from '@/modules/fleet/pages/FleetPage';
import { VehiclePage } from '@/modules/fleet/pages/VehiclePage';
import { ExpensesPage } from '@/modules/expenses/pages/ExpensesPage';
import { TicketsPage } from '@/modules/tickets/pages/TicketsPage';
import { TicketPage } from '@/modules/tickets/pages/TicketPage';
import { AdditionalApprovalPage } from '@/modules/tickets/pages/AdditionalApprovalPage';

// Demo em arquivo único (npm run build:demo) abre via file://, onde só rotas com # funcionam.
const Router = import.meta.env.MODE === 'singlefile' ? HashRouter : BrowserRouter;

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <CompanyProvider>
            <Router>
              <Routes>
                <Route path="/login" element={<LoginPage />} />
                <Route path="/aprovar/:token" element={<ClientApprovalPage />} />
                <Route path="/aprovar-adicional/:token" element={<AdditionalApprovalPage />} />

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
                      path="/atendimentos"
                      element={
                        <PermissionGuard module="quotes">
                          <TicketsPage />
                        </PermissionGuard>
                      }
                    />
                    <Route
                      path="/atendimentos/:id"
                      element={
                        <PermissionGuard module="quotes">
                          <TicketPage />
                        </PermissionGuard>
                      }
                    />
                    <Route
                      path="/pedidos-compra"
                      element={
                        <PermissionGuard module="purchase_orders">
                          <PurchaseOrdersPage />
                        </PermissionGuard>
                      }
                    />
                    <Route
                      path="/pedidos-compra/:id"
                      element={
                        <PermissionGuard module="purchase_orders">
                          <PurchaseOrderPage />
                        </PermissionGuard>
                      }
                    />
                    <Route
                      path="/compras"
                      element={
                        <PermissionGuard module="purchases">
                          <PurchasesPage />
                        </PermissionGuard>
                      }
                    />
                    <Route
                      path="/compras/nova"
                      element={
                        <PermissionGuard module="purchases" action="create">
                          <PurchaseEditorPage />
                        </PermissionGuard>
                      }
                    />
                    <Route
                      path="/compras/:id"
                      element={
                        <PermissionGuard module="purchases">
                          <PurchaseEditorPage />
                        </PermissionGuard>
                      }
                    />
                    <Route
                      path="/estoque"
                      element={
                        <PermissionGuard module="inventory">
                          <InventoryPage />
                        </PermissionGuard>
                      }
                    />
                    <Route
                      path="/financeiro"
                      element={
                        <PermissionGuard module="financial">
                          <FinancialPage />
                        </PermissionGuard>
                      }
                    />
                    <Route
                      path="/faturamento"
                      element={
                        <PermissionGuard module="billing">
                          <BillingPage />
                        </PermissionGuard>
                      }
                    />
                    <Route
                      path="/frotas"
                      element={
                        <PermissionGuard module="fleet">
                          <FleetPage />
                        </PermissionGuard>
                      }
                    />
                    <Route
                      path="/frotas/:id"
                      element={
                        <PermissionGuard module="fleet">
                          <VehiclePage />
                        </PermissionGuard>
                      }
                    />
                    <Route
                      path="/despesas"
                      element={
                        <PermissionGuard module="expenses">
                          <ExpensesPage />
                        </PermissionGuard>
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
            </Router>
            </CompanyProvider>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
export default App;
