import { promptKindLabel } from '../lib/format';
import type { Profile } from '../lib/types';

export function ProfilePanel({ profile }: { profile: Profile }) {
  return (
    <section className="panel" aria-labelledby="profile-title">
      <div className="panel-head">
        <h2 id="profile-title">Профиль: {profile.name}</h2>
        <span className="tag">только просмотр</span>
      </div>
      <dl className="kv">
        <div>
          <dt>Язык</dt>
          <dd>{profile.language}</dd>
        </div>
        <div>
          <dt>Аудитория</dt>
          <dd>{profile.audience}</dd>
        </div>
        <div>
          <dt>CTA</dt>
          <dd>{profile.cta}</dd>
        </div>
        <div>
          <dt>Дисклеймер</dt>
          <dd>{profile.disclaimer}</dd>
        </div>
        <div>
          <dt>Темы</dt>
          <dd>{profile.themes.length > 0 ? profile.themes.join(' · ') : '—'}</dd>
        </div>
        <div>
          <dt>Запрещённые темы</dt>
          <dd>{profile.taboos.length > 0 ? profile.taboos.join(' · ') : '—'}</dd>
        </div>
      </dl>
      <h3>Активные версии промптов</h3>
      {profile.active_prompts.length === 0 ? (
        <p className="meta">Нет данных об активных промптах.</p>
      ) : (
        <ul className="plain-list">
          {profile.active_prompts.map((prompt) => (
            <li key={`${prompt.kind}:${prompt.prompt_id}`}>
              <strong>{promptKindLabel(prompt.kind)}</strong> — {prompt.name}, v{prompt.version}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
