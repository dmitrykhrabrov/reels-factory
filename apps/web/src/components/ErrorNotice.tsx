import type { ReactNode } from 'react';
import { errorHint, extractErrorDetails, extractErrorIssues, type UiError } from '../lib/errors';

interface ErrorNoticeProps {
  error: UiError;
  children?: ReactNode;
}

export function ErrorNotice({ error, children }: ErrorNoticeProps) {
  const hint = errorHint(error);
  const details = extractErrorDetails(error.details);
  const issues = extractErrorIssues(error.details);
  return (
    <div className="notice notice-error" role="alert">
      <div className="notice-title">Ошибка</div>
      <div>{error.message}</div>
      {hint ? <div className="error-hint">{hint}</div> : null}
      {details.length > 0 ? (
        <dl className="kv error-details">
          {details.map((detail) => (
            <div key={detail.key}>
              <dt>{detail.label}</dt>
              <dd>
                <code>{detail.value}</code>
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {issues.length > 0 ? (
        <ul className="plain-list error-issues">
          {issues.map((issue, index) => {
            const context: string[] = [];
            if (issue.scene_ordinal !== undefined) context.push(`сцена ${issue.scene_ordinal}`);
            if (issue.slot_id) context.push(`слот ${issue.slot_id}`);
            if (issue.asset_id) context.push(`ассет ${issue.asset_id}`);
            return (
              <li key={`${issue.code ?? 'issue'}-${index}`}>
                {issue.code ? <code>{issue.code}</code> : null}
                {issue.code ? ' — ' : ''}
                {issue.message}
                {context.length > 0 ? <span className="meta"> ({context.join(', ')})</span> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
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
