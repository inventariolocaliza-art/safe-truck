import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  CheckCircle2,
  Loader2,
  Lock,
  Mail,
  User,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { DEMO_ENABLED, DEMO_USERNAME } from '@/lib/demoAuth';
import { BrandIntro } from '@/components/ui/brand-intro';
import { ProSignInAnimation } from '@/components/ui/pro-sign-in-animation';

type AuthMode = 'login' | 'register' | 'reset';

const loginSchema = DEMO_ENABLED
  ? z.object({
      email: z.string().min(1, 'Informe o usuário.'),
      password: z.string().min(1, 'Informe a senha.'),
      remember: z.boolean(),
    })
  : z.object({
      email: z.string().email('Informe um e-mail válido.'),
      password: z.string().min(6, 'A senha deve ter no mínimo 6 caracteres.'),
      remember: z.boolean(),
    });

const REMEMBERED_LOGIN_KEY = 'elevatruck-remembered-login';

const registerSchema = z.object({
  fullName: z.string().min(3, 'Informe seu nome completo.'),
  email: z.string().email('Informe um e-mail válido.'),
  password: z.string().min(6, 'A senha deve ter no mínimo 6 caracteres.'),
});

const resetSchema = z.object({
  email: z.string().email('Informe um e-mail válido.'),
});

type LoginForm = z.infer<typeof loginSchema>;
type RegisterForm = z.infer<typeof registerSchema>;
type ResetForm = z.infer<typeof resetSchema>;

export function LoginPage() {
  const { user, signIn, signUp, sendPasswordReset } = useAuth();
  const [mode, setMode] = useState<AuthMode>('login');
  const [serverError, setServerError] = useState<string | null>(null);
  const [serverSuccess, setServerSuccess] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loginForm = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
    defaultValues: (() => {
      const remembered = localStorage.getItem(REMEMBERED_LOGIN_KEY);
      return { email: remembered ?? '', password: '', remember: remembered !== null };
    })(),
  });
  const registerForm = useForm<RegisterForm>({ resolver: zodResolver(registerSchema) });
  const resetForm = useForm<ResetForm>({ resolver: zodResolver(resetSchema) });

  if (user) {
    return <Navigate to="/" replace />;
  }

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setServerError(null);
    setServerSuccess(null);
  };

  const onLoginSubmit = async (values: LoginForm) => {
    setSubmitting(true);
    setServerError(null);
    const { error } = await signIn(values.email, values.password, values.remember);
    if (error) {
      setServerError(error);
    } else if (values.remember) {
      localStorage.setItem(REMEMBERED_LOGIN_KEY, values.email.trim());
    } else {
      localStorage.removeItem(REMEMBERED_LOGIN_KEY);
    }
    setSubmitting(false);
  };

  const onRegisterSubmit = async (values: RegisterForm) => {
    setSubmitting(true);
    setServerError(null);
    setServerSuccess(null);
    const { error, requiresEmailConfirmation } = await signUp(values);
    if (error) {
      setServerError(error);
    } else if (requiresEmailConfirmation) {
      setServerSuccess(
        'Conta criada! Verifique sua caixa de entrada para confirmar o e-mail e fazer login.',
      );
      setMode('login');
    }
    setSubmitting(false);
  };

  const onResetSubmit = async (values: ResetForm) => {
    setSubmitting(true);
    setServerError(null);
    setServerSuccess(null);
    const { error } = await sendPasswordReset(values.email);
    if (error) {
      setServerError(error);
    } else {
      setServerSuccess('Link de recuperação enviado para o e-mail informado.');
    }
    setSubmitting(false);
  };

  return (
    <ProSignInAnimation
      footer={
        <>
          <span>Gestão operacional, financeira e de frotas em uma única plataforma.</span>
          <span>© {new Date().getFullYear()} Eleva Truck ERP</span>
        </>
      }
    >
        <div className="grid w-full max-w-6xl items-center gap-6 lg:grid-cols-2 lg:gap-12">
          <BrandIntro />
          <div className="mx-auto w-full max-w-[420px] space-y-4">
          <div className="floo-card rise" style={{ animationDelay: '0.9s' }}>
            <div className="mb-6 text-center">
              <h2 className="text-xl font-semibold text-white">
                {mode === 'login' && 'Entrar na plataforma'}
                {mode === 'register' && 'Criar conta de acesso'}
                {mode === 'reset' && 'Recuperar senha'}
              </h2>
              <p className="mt-1 text-sm text-slate-400">
                {mode === 'login' && 'Informe suas credenciais para acessar o ERP.'}
                {mode === 'register' && 'Cadastre o primeiro administrador da organização.'}
                {mode === 'reset' && 'Enviaremos um link de redefinição para seu e-mail.'}
              </p>
            </div>

            {serverError && (
              <div className="mb-4 rounded-lg border border-red-900/60 bg-red-950/40 px-3.5 py-2.5 text-sm text-red-300">
                {serverError}
              </div>
            )}

            {serverSuccess && (
              <div className="mb-4 flex items-start gap-2 rounded-lg border border-emerald-900/60 bg-emerald-950/40 px-3.5 py-2.5 text-sm text-emerald-300">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{serverSuccess}</span>
              </div>
            )}

            {mode === 'login' && (
              <form onSubmit={loginForm.handleSubmit(onLoginSubmit)} className="space-y-4">
                <div>
                  <label className="erp-label" htmlFor="login-email">
                    {DEMO_ENABLED ? 'Usuário' : 'E-mail'}
                  </label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                    <input
                      id="login-email"
                      type={DEMO_ENABLED ? 'text' : 'email'}
                      autoComplete="username"
                      placeholder={DEMO_ENABLED ? DEMO_USERNAME : 'nome@empresa.com.br'}
                      className="erp-input pl-10"
                      {...loginForm.register('email')}
                    />
                  </div>
                  {loginForm.formState.errors.email && (
                    <p className="mt-1 text-xs text-red-400">
                      {loginForm.formState.errors.email.message}
                    </p>
                  )}
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="erp-label mb-0" htmlFor="login-password">
                      Senha
                    </label>
                    <button
                      type="button"
                      onClick={() => switchMode('reset')}
                      className="text-xs font-medium text-cyan-300 hover:text-cyan-200"
                    >
                      Esqueci minha senha
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                    <input
                      id="login-password"
                      type="password"
                      autoComplete="current-password"
                      placeholder="••••••••"
                      className="erp-input pl-10"
                      {...loginForm.register('password')}
                    />
                  </div>
                  {loginForm.formState.errors.password && (
                    <p className="mt-1 text-xs text-red-400">
                      {loginForm.formState.errors.password.message}
                    </p>
                  )}
                </div>

                <label className="flex cursor-pointer select-none items-center gap-2.5 text-sm text-slate-300">
                  <input
                    type="checkbox"
                    className="h-4 w-4 cursor-pointer rounded border-white/20 bg-white/5 accent-cyan-400"
                    {...loginForm.register('remember')}
                  />
                  Lembrar meus dados
                </label>

                <button type="submit" disabled={submitting} className="primary">
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  Entrar
                </button>
              </form>
            )}

            {mode === 'register' && (
              <form onSubmit={registerForm.handleSubmit(onRegisterSubmit)} className="space-y-4">
                <div>
                  <label className="erp-label" htmlFor="reg-name">
                    Nome completo
                  </label>
                  <div className="relative">
                    <User className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                    <input
                      id="reg-name"
                      type="text"
                      placeholder="Seu nome completo"
                      className="erp-input pl-10"
                      {...registerForm.register('fullName')}
                    />
                  </div>
                  {registerForm.formState.errors.fullName && (
                    <p className="mt-1 text-xs text-red-400">
                      {registerForm.formState.errors.fullName.message}
                    </p>
                  )}
                </div>

                <div>
                  <label className="erp-label" htmlFor="reg-email">
                    E-mail corporativo
                  </label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                    <input
                      id="reg-email"
                      type="email"
                      placeholder="nome@empresa.com.br"
                      className="erp-input pl-10"
                      {...registerForm.register('email')}
                    />
                  </div>
                  {registerForm.formState.errors.email && (
                    <p className="mt-1 text-xs text-red-400">
                      {registerForm.formState.errors.email.message}
                    </p>
                  )}
                </div>

                <div>
                  <label className="erp-label" htmlFor="reg-password">
                    Senha
                  </label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                    <input
                      id="reg-password"
                      type="password"
                      placeholder="Mínimo 6 caracteres"
                      className="erp-input pl-10"
                      {...registerForm.register('password')}
                    />
                  </div>
                  {registerForm.formState.errors.password && (
                    <p className="mt-1 text-xs text-red-400">
                      {registerForm.formState.errors.password.message}
                    </p>
                  )}
                </div>

                <button type="submit" disabled={submitting} className="primary">
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  Criar conta
                </button>
              </form>
            )}

            {mode === 'reset' && (
              <form onSubmit={resetForm.handleSubmit(onResetSubmit)} className="space-y-4">
                <div>
                  <label className="erp-label" htmlFor="reset-email">
                    E-mail cadastrado
                  </label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                    <input
                      id="reset-email"
                      type="email"
                      placeholder="nome@empresa.com.br"
                      className="erp-input pl-10"
                      {...resetForm.register('email')}
                    />
                  </div>
                  {resetForm.formState.errors.email && (
                    <p className="mt-1 text-xs text-red-400">
                      {resetForm.formState.errors.email.message}
                    </p>
                  )}
                </div>

                <button type="submit" disabled={submitting} className="primary">
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  Enviar link de recuperação
                </button>
              </form>
            )}

            <div className="mt-6 border-t border-white/10 pt-4 text-center text-sm text-slate-400">
              {mode === 'login' ? (
                <>
                  Primeiro acesso?{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    className="font-semibold text-cyan-300 hover:text-cyan-200"
                  >
                    Criar conta
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="font-semibold text-cyan-300 hover:text-cyan-200"
                >
                  Voltar para o login
                </button>
              )}
            </div>
          </div>
          </div>
        </div>
    </ProSignInAnimation>
  );
}
