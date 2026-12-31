import { useState, type FormEvent } from 'react';
import { Disc3, Lock, ArrowRight, Eye, EyeOff } from 'lucide-react';
import { api } from '../api';

interface LoginScreenProps {
  needsSetup: boolean;
  onSuccess: (wasSetup: boolean) => void;
}

export function LoginScreen({ needsSetup, onSuccess }: LoginScreenProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');

    if (needsSetup) {
      if (password.length < 4) {
        setError('Password must be at least 4 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match. Please re-enter both fields.');
        return;
      }
    }

    setLoading(true);
    try {
      if (needsSetup) {
        await api.setup({ password });
        onSuccess(true);
      } else {
        await api.login(password);
        onSuccess(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-dvh flex items-center justify-center p-5">
      <div className="w-full max-w-md rounded-3xl border border-[var(--border-strong)] bg-[var(--surface)]/95 backdrop-blur-xl p-7 card-elevated space-y-6">
        {needsSetup && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-[var(--brand)]">Step 1 of 4</span>
              <span className="text-[var(--text-muted)]">Security</span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              <span className="h-1.5 rounded-full bg-[var(--brand)]" />
              <span className="h-1.5 rounded-full bg-[var(--surface-raised)]" />
              <span className="h-1.5 rounded-full bg-[var(--surface-raised)]" />
              <span className="h-1.5 rounded-full bg-[var(--surface-raised)]" />
            </div>
          </div>
        )}

        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-[var(--brand)] flex items-center justify-center text-[var(--brand-ink)] shrink-0 shadow-md">
            <Disc3 className="w-6 h-6" />
          </div>
          <div>
            <h1 className="font-display text-2xl font-extrabold tracking-tight text-[var(--text)] leading-tight">
              {needsSetup ? (
                <>
                  Lock your <span className="text-[var(--brand)]">DropSignal</span>
                </>
              ) : (
                <>
                  Drop<span className="text-[var(--brand)]">Signal</span>
                </>
              )}
            </h1>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              {needsSetup
                ? 'Choose a personal password. Next, we’ll import your artists and starter channels.'
                : 'Personal music release & concert tracker'}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="ds-password" className="block text-xs font-semibold text-[var(--text-muted)] mb-1.5">
              {needsSetup ? 'Create a password (min 4 characters)' : 'Password'}
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                id="ds-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete={needsSetup ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={needsSetup ? 'Choose your personal password' : 'Enter your password'}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-10 pr-10 py-2.5 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)]/60 focus:border-[var(--brand)] focus:outline-none transition-colors"
                autoFocus
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text)] p-1 cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {needsSetup && (
            <div>
              <label htmlFor="ds-password-confirm" className="block text-xs font-semibold text-[var(--text-muted)] mb-1.5">
                Confirm password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="ds-password-confirm"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter your password"
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-10 pr-4 py-2.5 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)]/60 focus:border-[var(--brand)] focus:outline-none transition-colors"
                  required
                />
              </div>
            </div>
          )}

          {error && (
            <p className="text-xs font-medium text-[var(--dislike)] bg-[var(--dislike)]/10 border border-[var(--dislike)]/30 rounded-xl px-3 py-2">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 rounded-full bg-[var(--brand)] text-[var(--brand-ink)] font-bold text-sm py-3 px-4 hover:opacity-90 active:scale-[0.99] transition disabled:opacity-50 cursor-pointer"
          >
            {loading ? 'Saving…' : needsSetup ? 'Continue to Artist Setup' : 'Unlock DropSignal'}
            {!loading && <ArrowRight className="w-4 h-4" />}
          </button>
        </form>
      </div>
    </div>
  );
}
