import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Building2, Loader2, LogOut } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useCompany } from '@/contexts/CompanyContext';
import { formatCnpj, onlyDigits } from '@/utils/formatters';

const companySchema = z.object({
  legalName: z.string().min(3, 'Informe a razão social.'),
  tradeName: z.string().min(2, 'Informe o nome fantasia.'),
  cnpj: z
    .string()
    .refine((val) => onlyDigits(val).length === 14, 'Informe um CNPJ válido com 14 dígitos.'),
  email: z.string().email('E-mail inválido.').optional().or(z.literal('')),
  phone: z.string().optional(),
});

type CompanyFormValues = z.infer<typeof companySchema>;

export function CompanyOnboardingPage() {
  const { user, signOut } = useAuth();
  const { memberships, createCompany } = useCompany();
  const navigate = useNavigate();
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors },
  } = useForm<CompanyFormValues>({
    resolver: zodResolver(companySchema),
  });

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (memberships.length > 0) {
    return <Navigate to="/" replace />;
  }

  const onSubmit = async (values: CompanyFormValues) => {
    setSubmitting(true);
    setServerError(null);
    const { error } = await createCompany({
      legalName: values.legalName,
      tradeName: values.tradeName,
      cnpj: values.cnpj,
      email: values.email || undefined,
      phone: values.phone || undefined,
    });
    if (error) {
      setServerError(error);
      setSubmitting(false);
      return;
    }
    navigate('/', { replace: true });
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12 dark:bg-slate-950">
      <div className="w-full max-w-lg space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600 text-white">
              <Building2 className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-slate-900 dark:text-white">
                Configuração da Primeira Empresa
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Você será vinculado automaticamente como Administrador.
              </p>
            </div>
          </div>

          <button type="button" onClick={() => void signOut()} className="erp-btn-secondary px-3 py-2">
            <LogOut className="h-4 w-4" />
            Sair
          </button>
        </div>

        <div className="erp-card p-6">
          {serverError && (
            <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {serverError}
            </div>
          )}

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div>
              <label className="erp-label" htmlFor="legalName">
                Razão Social *
              </label>
              <input
                id="legalName"
                type="text"
                placeholder="Eleva Truck Transportes e Guindastes Ltda"
                className="erp-input"
                {...register('legalName')}
              />
              {errors.legalName && (
                <p className="mt-1 text-xs text-red-600">{errors.legalName.message}</p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="erp-label" htmlFor="tradeName">
                  Nome Fantasia *
                </label>
                <input
                  id="tradeName"
                  type="text"
                  placeholder="Eleva Truck Matriz"
                  className="erp-input"
                  {...register('tradeName')}
                />
                {errors.tradeName && (
                  <p className="mt-1 text-xs text-red-600">{errors.tradeName.message}</p>
                )}
              </div>

              <div>
                <label className="erp-label" htmlFor="cnpj">
                  CNPJ *
                </label>
                <input
                  id="cnpj"
                  type="text"
                  placeholder="00.000.000/0001-00"
                  className="erp-input"
                  {...register('cnpj', {
                    onChange: (e) => {
                      setValue('cnpj', formatCnpj(e.target.value), { shouldValidate: true });
                    },
                  })}
                />
                {errors.cnpj && <p className="mt-1 text-xs text-red-600">{errors.cnpj.message}</p>}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="erp-label" htmlFor="email">
                  E-mail da Empresa
                </label>
                <input
                  id="email"
                  type="email"
                  placeholder="contato@elevatruck.com.br"
                  className="erp-input"
                  {...register('email')}
                />
                {errors.email && <p className="mt-1 text-xs text-red-600">{errors.email.message}</p>}
              </div>

              <div>
                <label className="erp-label" htmlFor="phone">
                  Telefone
                </label>
                <input
                  id="phone"
                  type="text"
                  placeholder="(11) 99999-9999"
                  className="erp-input"
                  {...register('phone')}
                />
              </div>
            </div>

            <button type="submit" disabled={submitting} className="erp-btn-primary mt-2 w-full">
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              Criar empresa e acessar ERP
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
