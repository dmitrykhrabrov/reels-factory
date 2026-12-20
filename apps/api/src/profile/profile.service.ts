import { Injectable } from '@nestjs/common';
import { eq, isNull, or } from 'drizzle-orm';
import {
  PROMPT_KINDS,
  type ActivePrompt,
  type JobSettings,
  type PromptKind,
  type ScaleDefinition,
} from '@reels/contracts';
import { DatabaseService } from '../database/database.service';
import { profiles, promptVersions, prompts, toneSettings, type ScaleLimits } from '../database/schema';
import { ValidationError } from '../common/errors';
import type { ProfileResponseDto } from './dto/profile.dto';

const SETTINGS_KEYS = ['temperature', 'humor', 'harshness', 'formality'] as const;

@Injectable()
export class ProfileService {
  constructor(private readonly database: DatabaseService) {}

  async getProfile(profileId: string): Promise<ProfileResponseDto> {
    const profileRows = await this.database.db.select().from(profiles).where(eq(profiles.id, profileId)).limit(1);
    const profile = profileRows[0];
    if (!profile) throw new Error('Профиль не найден в БД');

    const toneRows = await this.database.db
      .select()
      .from(toneSettings)
      .where(eq(toneSettings.profileId, profileId))
      .limit(1);
    const tone = toneRows[0];
    if (!tone) throw new Error('Настройки шкал профиля не найдены в БД');

    const active = await this.getActivePromptRows(profileId);
    return {
      id: profile.id,
      name: profile.name,
      language: profile.language,
      audience: profile.audience,
      themes: profile.themes,
      taboos: profile.taboos,
      cta: profile.cta,
      disclaimer: profile.disclaimer,
      active_prompts: active.map((p) => ({
        kind: p.kind as PromptKind,
        prompt_id: p.prompt_id,
        version: p.version,
        name: p.name,
      })),
      scales: tone.scales as ScaleDefinition[],
      defaults: tone.defaults,
      limits: tone.limits,
    };
  }

  /**
   * Активные версии промптов для профиля: system/invariants общие (profile_id = null),
   * profile/design_code — профильные. Активная версия — максимальная для prompt.
   */
  async getActivePromptRows(profileId: string): Promise<ActivePrompt[]> {
    const rows = await this.database.db
      .select({
        promptId: prompts.id,
        profileId: prompts.profileId,
        kind: prompts.kind,
        name: prompts.name,
        version: promptVersions.version,
        content: promptVersions.content,
      })
      .from(prompts)
      .innerJoin(promptVersions, eq(promptVersions.promptId, prompts.id))
      .where(or(isNull(prompts.profileId), eq(prompts.profileId, profileId)));

    const active: ActivePrompt[] = [];
    for (const kind of PROMPT_KINDS) {
      let candidates = rows.filter((r) => r.kind === kind);
      if (kind === 'system' || kind === 'invariants') {
        const shared = candidates.filter((r) => r.profileId === null);
        if (shared.length > 0) candidates = shared;
      } else {
        const own = candidates.filter((r) => r.profileId === profileId);
        if (own.length > 0) candidates = own;
      }
      if (candidates.length === 0) continue;
      const byPrompt = new Map<string, (typeof candidates)[number]>();
      for (const row of candidates) {
        const prev = byPrompt.get(row.promptId);
        if (!prev || row.version > prev.version) byPrompt.set(row.promptId, row);
      }
      const best = [...byPrompt.values()].sort((a, b) => b.version - a.version)[0];
      if (!best) continue;
      active.push({
        kind,
        prompt_id: best.promptId,
        version: best.version,
        name: best.name,
        content: best.content,
      });
    }
    return active;
  }

  /**
   * Резолвит настройки job из defaults профиля и проверяет пределы.
   * Любое неизвестное значение/выход за предел — 400 VALIDATION_ERROR.
   */
  async resolveSettings(profileId: string, input: Partial<JobSettings> | undefined): Promise<JobSettings> {
    const toneRows = await this.database.db
      .select()
      .from(toneSettings)
      .where(eq(toneSettings.profileId, profileId))
      .limit(1);
    const tone = toneRows[0];
    if (!tone) throw new Error('Настройки шкал профиля не найдены в БД');
    const defaults = tone.defaults;
    const limits = tone.limits;
    const provided = (input ?? {}) as Record<string, unknown>;

    for (const key of Object.keys(provided)) {
      if (!(SETTINGS_KEYS as readonly string[]).includes(key)) {
        throw new ValidationError(`Неизвестная шкала: ${key}`);
      }
      if (provided[key] === undefined) continue;
    }

    const numberInRange = (key: 'temperature' | 'humor' | 'harshness' | 'formality'): number => {
      const raw = provided[key];
      const value = raw === undefined ? defaults[key] : raw;
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new ValidationError(`Шкала ${key} должна быть числом`);
      }
      const range = limits[key];
      if (value < range.min || value > range.max) {
        throw new ValidationError(`Шкала ${key} вне допустимого предела [${range.min}, ${range.max}]`, {
          scale: key,
          min: range.min,
          max: range.max,
        });
      }
      if (key !== 'temperature') {
        if (!Number.isInteger(value)) throw new ValidationError(`Шкала ${key} должна быть целым числом`);
        if (value < 1 || value > 3) {
          throw new ValidationError(`Шкала ${key} должна быть уровнем 1..3`, { scale: key, min: 1, max: 3 });
        }
      }
      return value;
    };

    return {
      temperature: numberInRange('temperature'),
      humor: numberInRange('humor') as JobSettings['humor'],
      harshness: numberInRange('harshness') as JobSettings['harshness'],
      formality: numberInRange('formality') as JobSettings['formality'],
    };
  }

  /** F-16: defaults/limits 4 шкал профиля (fallback стиля и assistant без job-уровней). */
  async getToneDefaults(profileId: string): Promise<{ defaults: JobSettings; limits: ScaleLimits }> {
    const rows = await this.database.db
      .select()
      .from(toneSettings)
      .where(eq(toneSettings.profileId, profileId))
      .limit(1);
    const tone = rows[0];
    if (!tone) throw new Error('Настройки шкал профиля не найдены в БД');
    return { defaults: tone.defaults, limits: tone.limits };
  }


  async getLimits(profileId: string): Promise<ScaleLimits> {
    const tone = await this.database.db
      .select()
      .from(toneSettings)
      .where(eq(toneSettings.profileId, profileId))
      .limit(1);
    if (!tone[0]) throw new Error('Настройки шкал профиля не найдены в БД');
    return tone[0].limits;
  }
}
