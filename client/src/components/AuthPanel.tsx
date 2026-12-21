import { useState } from 'react';
import { api, ApiError, saveSession, type User } from '../api';

interface Props {
  onClose: () => void;
  onSignedIn: (token: string, user: User) => void;
}

export default function AuthPanel({ onClose, onSignedIn }: Props) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const path = mode === 'login' ? '/api/auth/login' : '/api/auth/signup';
      const body = mode === 'login' ? { email, password } : { email, password, name };
      const data = await api<{ token: string; user: User }>(path, { method: 'POST', body: JSON.stringify(body) });
      saveSession(data.token, data.user);
      onSignedIn(data.token, data.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not sign in. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="auth-title">
      <div className="modal__card">
        <div className="row row--between">
          <h2 id="auth-title">{mode === 'login' ? 'Sign in' : 'Create your fan account'}</h2>
          <button type="button" className="btn btn--ghost" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <p className="muted small">
          {mode === 'login' ? 'Sign in to predict overs, chat and keep your points.' : 'One account for predictions, chat and the leaderboard.'}
        </p>

        <form
          className="auth__form"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {mode === 'signup' && (
            <label>
              Name
              <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" required minLength={2} maxLength={40} />
            </label>
          )}
          <label>
            Email
            <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required />
          </label>
          <label>
            Password
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              required
              minLength={8}
            />
          </label>
          {error && <p className="notice notice--error">{error}</p>}
          <button type="submit" className="btn btn--wide" disabled={busy}>
            {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
          </button>
        </form>

        <p className="muted small">
          {mode === 'login' ? 'New here?' : 'Already have an account?'}{' '}
          <button type="button" className="link" onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}>
            {mode === 'login' ? 'Create an account' : 'Sign in'}
          </button>
        </p>
      </div>
    </div>
  );
}
