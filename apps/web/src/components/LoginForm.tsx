import { useState, type FormEvent } from 'react';
import type { UiError } from '../lib/errors';
import { ErrorNotice } from './ErrorNotice';

interface LoginFormProps {
  busy: boolean;
  error: UiError | null;
  onSubmit: (email: string, password: string) => void;
}

export function LoginForm({ busy, error, onSubmit }: LoginFormProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit(email.trim(), password);
  }

  return (
    <div className="login-wrapper">
      <form className="login-card" onSubmit={handleSubmit}>
        <h1>Вход в Reels Factory</h1>
        <p className="meta">Учётная запись выдаётся администратором. Публичной регистрации нет.</p>
        {error ? <ErrorNotice error={error} /> : null}
        <label htmlFor="login-email">Email</label>
        <input
          id="login-email"
          name="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <label htmlFor="login-password">Пароль</label>
        <input
          id="login-password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Вход…' : 'Войти'}
        </button>
      </form>
    </div>
  );
}
