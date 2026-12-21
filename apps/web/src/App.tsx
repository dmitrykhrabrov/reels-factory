import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  JobAcceptedResponseDto,
  ProfileResponseDto,
  TemplateDto,
  UserDto,
} from '@reels/api-client';
import { LoginForm } from './components/LoginForm';
import { JobsList } from './components/JobsList';
import { JobScreen } from './components/JobScreen';
import { Workspace } from './components/Workspace';
import { AssistantChat } from './components/AssistantChat';
import { RagLibrary } from './components/RagLibrary';
import { TemplatesManager } from './components/TemplatesManager';
import { MusicLibrary } from './components/MusicLibrary';
import { ReviewQueue } from './components/ReviewQueue';
import { MonitoringPanel } from './components/MonitoringPanel';
import { StyleOnboardingBanner, StylePanel } from './components/StylePanel';
import { api, restoreAccessToken, setAccessToken } from './lib/api';
import { toUiError, type UiError } from './lib/errors';
import { roleLabel } from './lib/format';
import { selectableTemplates } from './lib/media';
import { clearThreadState } from './lib/threads';

type View =
  | { name: 'workspace' }
  | { name: 'jobs' }
  | { name: 'job'; jobId: string }
  | { name: 'style' }
  | { name: 'assistant' }
  | { name: 'library' }
  | { name: 'templates' }
  | { name: 'music' }
  | { name: 'review' }
  | { name: 'monitoring' };

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<UserDto | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);
  const [authError, setAuthError] = useState<UiError | null>(null);

  const [view, setView] = useState<View>({ name: 'workspace' });

  const [profile, setProfile] = useState<ProfileResponseDto | null>(null);
  const [templates, setTemplates] = useState<TemplateDto[] | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<UiError | null>(null);
  const workspaceSeqRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const token = restoreAccessToken();
    if (!token) {
      setAuthReady(true);
      return;
    }

    void (async () => {
      try {
        const me = await api.getMe();
        if (!cancelled) setUser(me);
      } catch (error: unknown) {
        if (!cancelled) {
          setAccessToken(null);
          setAuthError(toUiError(error));
        }
      } finally {
        if (!cancelled) setAuthReady(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const loadWorkspace = useCallback(async () => {
    const seq = ++workspaceSeqRef.current;
    setWorkspaceLoading(true);
    setWorkspaceError(null);
    try {
      const [profileResponse, templatesResponse] = await Promise.all([
        api.getProfile(),
        api.listTemplates(),
      ]);
      if (workspaceSeqRef.current !== seq) return;
      setProfile(profileResponse);
      // Owner получает из API все статусы (для экрана «Шаблоны»); для новых job
      // предлагаем только active + 4 типа Sprint 3.5 + storyboard_mode=llm_tools (fix-23).
      setTemplates(selectableTemplates(templatesResponse.items));
    } catch (error: unknown) {
      if (workspaceSeqRef.current !== seq) return;
      const uiError = toUiError(error);
      if (uiError.status === 401) {
        setAccessToken(null);
        setUser(null);
        setProfile(null);
        setTemplates(null);
        setWorkspaceError(null);
        setAuthError(uiError);
        return;
      }
      setWorkspaceError(uiError);
    } finally {
      if (workspaceSeqRef.current === seq) setWorkspaceLoading(false);
    }
  }, []);

  useEffect(() => {
    // Перезагружаем профиль/шаблоны при возврате в «Генерацию»: owner мог
    // создать/активировать/архивировать шаблон, и список должен быть актуальным.
    if (user && view.name === 'workspace') void loadWorkspace();
  }, [user, view.name, loadWorkspace]);

  async function handleLogin(email: string, password: string): Promise<void> {
    setLoginBusy(true);
    setAuthError(null);
    try {
      const response = await api.login({ email, password });
      setAccessToken(response.access_token);
      setProfile(null);
      setTemplates(null);
      setWorkspaceError(null);
      setView({ name: 'workspace' });
      setUser(response.user);
    } catch (error: unknown) {
      setAuthError(toUiError(error));
    } finally {
      setLoginBusy(false);
    }
  }

  function handleLogout(): void {
    workspaceSeqRef.current += 1;
    if (user) clearThreadState(user.id);
    setAccessToken(null);
    setUser(null);
    setProfile(null);
    setTemplates(null);
    setWorkspaceError(null);
    setWorkspaceLoading(false);
    setAuthError(null);
    setLoginBusy(false);
    setView({ name: 'workspace' });
  }

  function handleCreated(accepted: JobAcceptedResponseDto): void {
    setView({ name: 'job', jobId: accepted.job_id });
  }

  return (
    <div className="app">
      <header className="app-header">
        <div className="brand">Reels Factory</div>
        {user ? (
          <nav className="nav" aria-label="Разделы">
            <button
              type="button"
              className={`nav-btn${view.name === 'workspace' ? ' is-active' : ''}`}
              onClick={() => setView({ name: 'workspace' })}
            >
              Генерация
            </button>
            <button
              type="button"
              className={`nav-btn${view.name === 'jobs' || view.name === 'job' ? ' is-active' : ''}`}
              onClick={() => setView({ name: 'jobs' })}
            >
              Мои job
            </button>
            <button
              type="button"
              className={`nav-btn${view.name === 'style' ? ' is-active' : ''}`}
              onClick={() => setView({ name: 'style' })}
            >
              Стиль
            </button>
            <button
              type="button"
              className={`nav-btn${view.name === 'assistant' ? ' is-active' : ''}`}
              onClick={() => setView({ name: 'assistant' })}
            >
              Помощник
            </button>
            <button
              type="button"
              className={`nav-btn${view.name === 'library' ? ' is-active' : ''}`}
              onClick={() => setView({ name: 'library' })}
            >
              Библиотека
            </button>
            {user.role === 'owner' ? (
              <button
                type="button"
                className={`nav-btn${view.name === 'templates' ? ' is-active' : ''}`}
                onClick={() => setView({ name: 'templates' })}
              >
                Шаблоны
              </button>
            ) : null}
            <button
              type="button"
              className={`nav-btn${view.name === 'music' ? ' is-active' : ''}`}
              onClick={() => setView({ name: 'music' })}
            >
              Музыка
            </button>
            {user.role === 'owner' ? (
              <>
                <button
                  type="button"
                  className={`nav-btn${view.name === 'review' ? ' is-active' : ''}`}
                  onClick={() => setView({ name: 'review' })}
                >
                  Ревью
                </button>
                <button
                  type="button"
                  className={`nav-btn${view.name === 'monitoring' ? ' is-active' : ''}`}
                  onClick={() => setView({ name: 'monitoring' })}
                >
                  Мониторинг
                </button>
              </>
            ) : null}
            <span className="meta">
              {user.email} · {roleLabel(user.role)}
            </span>
            <button type="button" className="nav-btn" onClick={handleLogout}>
              Выйти
            </button>
          </nav>
        ) : null}
      </header>

      <main className="app-main">
        {user && view.name !== 'style' ? <StyleOnboardingBanner onOpen={() => setView({ name: 'style' })} /> : null}
        {!authReady ? (
          <p className="meta">Проверка сессии…</p>
        ) : !user ? (
          <LoginForm busy={loginBusy} error={authError} onSubmit={(email, password) => void handleLogin(email, password)} />
        ) : view.name === 'workspace' ? (
          <Workspace
            profile={profile}
            templates={templates}
            loading={workspaceLoading}
            error={workspaceError}
            onRetry={() => void loadWorkspace()}
            onCreated={handleCreated}
          />
        ) : view.name === 'jobs' ? (
          <JobsList onOpenJob={(jobId) => setView({ name: 'job', jobId })} />
        ) : view.name === 'style' ? (
          <StylePanel profile={profile} />
        ) : view.name === 'assistant' ? (
          <AssistantChat
            userId={user.id}
            role={user.role}
            onOpenJob={(jobId) => setView({ name: 'job', jobId })}
          />
        ) : view.name === 'library' ? (
          <RagLibrary role={user.role} />
        ) : view.name === 'templates' ? (
          <TemplatesManager role={user.role} />
        ) : view.name === 'music' ? (
          <MusicLibrary role={user.role} />
        ) : view.name === 'review' ? (
          <ReviewQueue role={user.role} onOpenJob={(jobId) => setView({ name: 'job', jobId })} />
        ) : view.name === 'monitoring' ? (
          <MonitoringPanel role={user.role} />
        ) : (
          <JobScreen
            key={view.jobId}
            jobId={view.jobId}
            profile={profile}
            role={user.role}
            onBack={() => setView({ name: 'jobs' })}
          />
        )}
      </main>
    </div>
  );
}
