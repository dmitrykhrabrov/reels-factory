import type { JobAcceptedResponseDto } from '@reels/api-client';
import type { UiError } from '../lib/errors';
import type { Profile, Template } from '../lib/types';
import { ErrorNotice } from './ErrorNotice';
import { GenerationPanel } from './GenerationPanel';
import { ProfilePanel } from './ProfilePanel';

interface WorkspaceProps {
  profile: Profile | null;
  templates: Template[] | null;
  loading: boolean;
  error: UiError | null;
  onRetry: () => void;
  onCreated: (accepted: JobAcceptedResponseDto) => void;
}

export function Workspace({
  profile,
  templates,
  loading,
  error,
  onRetry,
  onCreated,
}: WorkspaceProps) {
  if (error) {
    return (
      <div className="panel">
        <ErrorNotice error={error}>
          <button type="button" className="secondary" disabled={loading} onClick={onRetry}>
            Повторить
          </button>
        </ErrorNotice>
      </div>
    );
  }

  if (!profile || !templates) {
    return <p className="meta">Загрузка профиля и шаблонов…</p>;
  }

  return (
    <div className="workspace-grid">
      <ProfilePanel profile={profile} />
      <div className="stack">
        <GenerationPanel profile={profile} templates={templates} onCreated={onCreated} />
      </div>
    </div>
  );
}
