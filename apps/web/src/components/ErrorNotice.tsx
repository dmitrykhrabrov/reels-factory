import type { ReactNode } from 'react';
import { errorHint, type UiError } from '../lib/errors';

interface ErrorNoticeProps {
  error: UiError;
  children?: ReactNode;
}

export function ErrorNotice({ error, children }: ErrorNoticeProps) {
  const hint = errorHint(error);
  return (
    <div className="notice notice-error" role="alert">
      <div className="notice-title">Ошибка</div>
      <div>{error.message}</div>
      {hint ? <div className="error-hint">{hint}</div> : null}
      {error.code ? (
        <div className="meta">
          Код: <code>{error.code}</code>
        </div>
      ) : null}
      {error.trace_id ? (
        <div className="meta">
          trace_id: <code>{error.trace_id}</code>
        </div>
      ) : null}
      {children}
    </div>
  );
}
