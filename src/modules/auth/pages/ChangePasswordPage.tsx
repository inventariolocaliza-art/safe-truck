import { useState, type FormEvent } from 'react';
import { KeyRound, Loader2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';

// Primeiro acesso com a senha inicial definida pelo administrador: troca obrigatória.
export function ChangePasswordPage() {
  const { signOut } = useAuth();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < 8) return setError('A nova senha deve ter pelo menos 8 caracteres.');
    if (password === '123456' || /^(\d)\1+$/.test(password)) return setError('Escolha uma senha diferente da inicial.');
    if (password !== confirm) return setError('As senhas não conferem.');
    setSaving(true);
    setError(null);
    const { error: err } = await supabase.auth.updateUser({ password, data: { must_change_password: false } });
    setSaving(false);
    if (err) setError(err.message.toLowerCase().includes('different') ? 'Escolha uma senha diferente da inicial.' : err.message);
    // Sucesso: o onAuthStateChange (USER_UPDATED) atualiza o usuário e o AuthGuard libera o sistema.
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4 dark:bg-slate-950">
      <form onSubmit={submit} className="erp-card w-full max-w-sm space-y-4 p-6">
        <div className="flex items-center gap-2">
          <KeyRound className="h-5 w-5 text-brand-600" />
          <h1 className="text-lg font-semibold">Troque sua senha</h1>
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Este é seu primeiro acesso. Crie uma senha pessoal para continuar.
        </p>
        <div>
          <label className="erp-label" htmlFor="new-password">Nova senha</label>
          <input id="new-password" type="password" autoComplete="new-password" className="erp-input"
            value={password} onChange={(e) => setPassword(e.target.value)} required />
        </div>
        <div>
          <label className="erp-label" htmlFor="confirm-password">Confirme a nova senha</label>
          <input id="confirm-password" type="password" autoComplete="new-password" className="erp-input"
            value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
        </div>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <button type="submit" className="erp-btn-primary w-full" disabled={saving}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />} Salvar e entrar
        </button>
        <button type="button" className="w-full text-sm text-slate-500 hover:underline" onClick={() => void signOut()}>
          Sair
        </button>
      </form>
    </div>
  );
}
