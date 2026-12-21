import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Building2, Loader2, LogOut } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useCompany } from '@/contexts/CompanyContext';
import { formatCnpj, onlyDigits } from '@/utils/formatters';
import { useCnpjLookup } from '@/hooks/useCnpjLookup';

const groupSetupSchema = z
  .object({
    elevaLegalName: z.string().min(3, 'Informe a razão social da Eleva Truck.'),
    elevaCnpj: z
      .string()
      .refine((v) => onlyDigits(v).length === 14, 'Informe um CNPJ válido (14 dígitos).'),
    elevaEmail: z.string().email('E-mail inválido.').optional().or(z.literal('')),
    safeLegalName: z.string().min(3, 'Informe a razão social da Safe Truck.'),
    safeCnpj: z
      .string()
      .refine((v) => onlyDigits(v).length === 14, 'Informe um CNPJ válido (14 dígitos).'),
    safeEmail: z.string().email('E-mail inválido.').optional().or(z.literal('')),
  })
  .refine((data) => onlyDigits(data.elevaCnpj) !== onlyDigits(data.safeCnpj), {
    message: 'Os CNPJs de Eleva Truck e Safe Truck devem ser diferentes.',
    path: ['safeCnpj'],
  });

type GroupSetupValues = z.infer<typeof groupSetupSchema>;

export function CompanyOnboardingPage() {
  const { user, signOut } = useAuth();
  const { memberships, bootstrapGroupCompanies } = useCompany();
  const navigate = useNavigate();
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const {
    register,
    handleSubmit,
    setValue,
    getValues,
    formState: { errors },
  } = useForm<GroupSetupValues>({
    resolver: zodResolver(groupSetupSchema),
    defaultValues: {
      elevaLegalName: 'Eleva Truck Ltda',
      safeLegalName: 'Safe Truck Ltda',
    },
  });

  // Razão social vem da Receita ao completar o CNPJ; e-mail só se o campo estiver vazio.
  const elevaLookup = useCnpjLookup();
  const safeLookup = useCnpjLookup();
  const fillFromCnpj = (prefix: 'eleva' | 'safe', value: string) =>
    (prefix === 'eleva' ? elevaLookup : safeLookup).lookup(value, () => getValues(`${prefix}Cnpj`), (d) => {
      setValue(`${prefix}LegalName`, d.legalName, { shouldValidate: true });
      if (!getValues(`${prefix}Email`) && d.email) setValue(`${prefix}Email`, d.email, { shouldValidate: true });
    });

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (memberships.length > 0) {
    return <Navigate to="/" replace />;
  }

  const onSubmit = async (values: GroupSetupValues) => {
    setSubmitting(true);
    setServerError(null);
    const { error } = await bootstrapGroupCompanies({
      elevaLegalName: values.elevaLegalName,
      elevaCnpj: values.elevaCnpj,
      elevaEmail: values.elevaEmail || undefined,
      safeLegalName: values.safeLegalName,
      safeCnpj: values.safeCnpj,
      safeEmail: values.safeEmail || undefined,
    });
    if (error) {
      setServerError(error);
      setSubmitting(false);
      return;
    }
    navigate('/', { replace: true });
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10 dark:bg-slate-950">
      <div className="w-full max-w-2xl space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600 text-white">
              <Building2 className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-slate-900 dark:text-white">
                Ativação Inicial — Eleva Truck &amp; Safe Truck
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Configure as duas empresas do grupo. Você será vinculado como Administrador em ambas.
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

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
            {/* Eleva Truck */}
            <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
              <div className="mb-4 flex items-center gap-3">
                <div className="overflow-hidden rounded-lg border border-slate-200 bg-white px-2.5 py-1">
                  <img src="/logo-eleva-truck.jpg" alt="Eleva Truck" className="h-8 w-auto" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Empresa 1 — Eleva Truck
                  </h2>
                  <p className="text-xs text-slate-500">Prefixo de pedidos: ET-PC-000001</p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="erp-label" htmlFor="elevaLegalName">
                    Razão Social *
                  </label>
                  <input
                    id="elevaLegalName"
                    className="erp-input"
                    {...register('elevaLegalName')}
                  />
                  {errors.elevaLegalName && (
                    <p className="mt-1 text-xs text-red-600">{errors.elevaLegalName.message}</p>
                  )}
                </div>
                <div>
                  <label className="erp-label" htmlFor="elevaCnpj">
                    CNPJ *
                  </label>
                  <input
                    id="elevaCnpj"
                    placeholder="00.000.000/0001-00"
                    className="erp-input"
                    {...register('elevaCnpj', {
                      onChange: (e) => {
                        setValue('elevaCnpj', formatCnpj(e.target.value), { shouldValidate: true });
                        void fillFromCnpj('eleva', e.target.value);
                      },
                    })}
                  />
                  {elevaLookup.busy && <p className="mt-1 flex items-center gap-1 text-xs text-slate-500"><Loader2 className="h-3 w-3 animate-spin" /> Consultando CNPJ…</p>}
                  {errors.elevaCnpj && (
                    <p className="mt-1 text-xs text-red-600">{errors.elevaCnpj.message}</p>
                  )}
                </div>
                <div>
                  <label className="erp-label" htmlFor="elevaEmail">
                    E-mail
                  </label>
                  <input
                    id="elevaEmail"
                    type="email"
                    placeholder="contato@elevatruck.com.br"
                    className="erp-input"
                    {...register('elevaEmail')}
                  />
                  {errors.elevaEmail && (
                    <p className="mt-1 text-xs text-red-600">{errors.elevaEmail.message}</p>
                  )}
                </div>
              </div>
            </div>

            {/* Safe Truck */}
            <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
              <div className="mb-4 flex items-center gap-3">
                <div className="overflow-hidden rounded-lg border border-slate-200 bg-white px-2.5 py-1">
                  <img src="/logo-safe-truck.jpg" alt="Safe Truck" className="h-8 w-auto" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Empresa 2 — Safe Truck
                  </h2>
                  <p className="text-xs text-slate-500">Prefixo de pedidos: ST-PC-000001</p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="erp-label" htmlFor="safeLegalName">
                    Razão Social *
                  </label>
                  <input id="safeLegalName" className="erp-input" {...register('safeLegalName')} />
                  {errors.safeLegalName && (
                    <p className="mt-1 text-xs text-red-600">{errors.safeLegalName.message}</p>
                  )}
                </div>
                <div>
                  <label className="erp-label" htmlFor="safeCnpj">
                    CNPJ *
                  </label>
                  <input
                    id="safeCnpj"
                    placeholder="00.000.000/0001-00"
                    className="erp-input"
                    {...register('safeCnpj', {
                      onChange: (e) => {
                        setValue('safeCnpj', formatCnpj(e.target.value), { shouldValidate: true });
                        void fillFromCnpj('safe', e.target.value);
                      },
                    })}
                  />
                  {safeLookup.busy && <p className="mt-1 flex items-center gap-1 text-xs text-slate-500"><Loader2 className="h-3 w-3 animate-spin" /> Consultando CNPJ…</p>}
                  {errors.safeCnpj && (
                    <p className="mt-1 text-xs text-red-600">{errors.safeCnpj.message}</p>
                  )}
                </div>
                <div>
                  <label className="erp-label" htmlFor="safeEmail">
                    E-mail
                  </label>
                  <input
                    id="safeEmail"
                    type="email"
                    placeholder="contato@safetruck.com.br"
                    className="erp-input"
                    {...register('safeEmail')}
                  />
                  {errors.safeEmail && (
                    <p className="mt-1 text-xs text-red-600">{errors.safeEmail.message}</p>
                  )}
                </div>
              </div>
            </div>

            <button type="submit" disabled={submitting} className="erp-btn-primary w-full">
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              Ativar Eleva Truck e Safe Truck
            </button>
            <button
              type="button"
              onClick={() => {
                sessionStorage.setItem('skipOnboarding', '1');
                navigate('/', { replace: true });
              }}
              className="erp-btn-secondary w-full"
            >
              Pular por agora
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
