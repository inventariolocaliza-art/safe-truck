import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useCompany } from '@/contexts/CompanyContext';
import { ChangePasswordPage } from '@/modules/auth/pages/ChangePasswordPage';

export function AuthGuard() {
  const { user, loading: authLoading } = useAuth();
  const { memberships, loading: companyLoading } = useCompany();
  const location = useLocation();

  if (authLoading || (user && companyLoading)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="flex flex-col items-center gap-3 text-slate-600 dark:text-slate-400">
          <Loader2 className="h-8 w-8 animate-spin text-brand-600" />
          <p className="text-sm font-medium">Carregando ambiente Eleva Truck...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (user.user_metadata?.must_change_password) {
    return <ChangePasswordPage />;
  }

  if (
    memberships.length === 0 &&
    location.pathname !== '/onboarding' &&
    !sessionStorage.getItem('skipOnboarding')
  ) {
    return <Navigate to="/onboarding" replace />;
  }

  return <Outlet />;
}
