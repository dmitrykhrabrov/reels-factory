import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq } from 'drizzle-orm';
import type { TemplateDto, TemplateSpec, TemplateSummary } from '@reels/contracts';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';
import { templateVersions, templates, type TemplateRow } from '../database/schema';
import { AppError, ForbiddenError, NotFoundError, ValidationError } from '../common/errors';
import { specFromLegacyTemplate, validateTemplateSpec, type TemplateSpecInput } from '../media/template-spec';
import { TemplateMediaService } from '../template-media/template-media.service';
import type { AuthenticatedUser } from '../auth/auth.types';

export interface TemplateFilter {
  category?: string;
  style?: string;
  durationMinSec?: number;
  durationMaxSec?: number;
}

@Injectable()
export class TemplatesService {
  constructor(
    private readonly database: DatabaseService,
    private readonly config: AppConfigService,
    private readonly templateMedia: TemplateMediaService,
  ) {}

  async listActive(profileId: string): Promise<TemplateDto[]> {
    const rows = await this.database.db
      .select()
      .from(templates)
      .where(eq(templates.profileId, profileId))
      .orderBy(asc(templates.createdAt), asc(templates.title));
    return rows.filter((row) => row.status === 'active').map((row) => this.toDto(row));
  }

  /** Активный шаблон своего профиля; чужой/неактивный/несуществующий — 404. */
  async getActiveOrThrow(profileId: string, id: string): Promise<TemplateDto> {
    const row = await this.getActiveRow(profileId, id);
    return this.toDto(row);
  }

  async getActiveRow(profileId: string, id: string): Promise<TemplateRow> {
    const rows = await this.database.db.select().from(templates).where(eq(templates.id, id)).limit(1);
    const row = rows[0];
    if (!row || row.profileId !== profileId || row.status !== 'active') {
      throw new NotFoundError('Шаблон не найден');
    }
    return row;
  }

  /**
   * S3.5 Q-S35-1=B: archived-шаблон нельзя выбрать для нового job. Отвечаем
   * явным TEMPLATE_INCOMPATIBLE (422), чтобы клиент не путал архив с опечаткой;
   * чужой/несуществующий шаблон по-прежнему 404, draft — 404 как в S3.
   */
  async getActiveRowForNewJob(profileId: string, id: string): Promise<TemplateRow> {
    const rows = await this.database.db.select().from(templates).where(eq(templates.id, id)).limit(1);
    const row = rows[0];
    if (!row || row.profileId !== profileId) throw new NotFoundError('Шаблон не найден');
    if (row.status === 'archived') {
      throw new AppError('TEMPLATE_INCOMPATIBLE', 422, 'Шаблон архивирован и недоступен для новых job', {
        template_id: id,
        status: 'archived',
      });
    }
    if (row.status !== 'active') throw new NotFoundError('Шаблон не найден');
    return row;
  }

  private summary(row: TemplateRow): TemplateSummary {
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      category: row.category,
      style: row.style,
      duration_sec: row.durationSec,
      scene_count: row.sceneCount,
      version: row.version,
    };
  }

  private async activeRows(profileId: string): Promise<TemplateRow[]> {
    const rows = await this.database.db
      .select()
      .from(templates)
      .where(eq(templates.profileId, profileId))
      .orderBy(asc(templates.createdAt), asc(templates.title));
    return rows.filter((row) => row.status === 'active');
  }

  /** templates.find: поиск по активным шаблонам профиля (title/description/category/style). */
  async findActive(profileId: string, query: string, limit: number): Promise<TemplateSummary[]> {
    const lowerQuery = query.toLowerCase().trim();
    const tokens = lowerQuery
      .split(/[^\p{L}\p{N}]+/u)
      .filter((token) => token.length >= 2);
    const rows = await this.activeRows(profileId);
    const matched = rows
      .filter((row) => {
        const haystack = `${row.title}\n${row.description}\n${row.category}\n${row.style}`.toLowerCase();
        if (lowerQuery.length > 0 && haystack.includes(lowerQuery)) return true;
        return tokens.some((token) => haystack.includes(token));
      })
      // Точное совпадение запроса в названии — выше совпадения по отдельному
      // токену/описанию (иначе расширение каталога переупорядочивает выдачу).
      .sort((a, b) => {
        const score = (row: TemplateRow): number =>
          lowerQuery.length > 0 && row.title.toLowerCase().includes(lowerQuery) ? 0 : 1;
        return score(a) - score(b);
      });
    return matched.slice(0, limit).map((row) => this.summary(row));
  }

  /** templates.filter/count: активные шаблоны профиля с фильтрами; total без limit. */
  async filterActive(
    profileId: string,
    filter: TemplateFilter,
    limit?: number,
  ): Promise<{ items: TemplateSummary[]; total: number }> {
    const rows = await this.activeRows(profileId);
    const category = filter.category?.toLowerCase();
    const style = filter.style?.toLowerCase();
    const matched = rows.filter((row) => {
      if (category && row.category.toLowerCase() !== category) return false;
      if (style && row.style.toLowerCase() !== style) return false;
      if (filter.durationMinSec !== undefined && row.durationSec < filter.durationMinSec) return false;
      if (filter.durationMaxSec !== undefined && row.durationSec > filter.durationMaxSec) return false;
      return true;
    });
    const items = (limit === undefined ? matched : matched.slice(0, limit)).map((row) => this.summary(row));
    return { items, total: matched.length };
  }

  toDto(row: TemplateRow): TemplateDto {
    const schema = (row.schema ?? {}) as Record<string, unknown>;
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      category: row.category,
      style: row.style,
      duration_sec: row.durationSec,
      scene_count: row.sceneCount,
      aspect_ratio: row.aspectRatio,
      resolution: row.resolution,
      fps: row.fps,
      slots: row.slots as unknown as TemplateDto['slots'],
      schema: row.schema as unknown as TemplateDto['schema'],
      status: row.status as TemplateDto['status'],
      version: row.version,
      rights: row.rights,
      source: row.source,
      ...(typeof schema.composition_type === 'string' ? { composition_type: schema.composition_type } : {}),
      ...(typeof schema.design_code_version === 'string' ? { design_code_version: schema.design_code_version } : {}),
      ...(schema.storyboard_mode === 'llm_tools' ? { storyboard_mode: 'llm_tools' as const } : {}),
      ...(schema.duration_range ? { duration_range: schema.duration_range as TemplateSpec['duration_range'] } : {}),
      ...(Array.isArray(schema.scenes) ? { scenes: schema.scenes as TemplateSpec['scenes'] } : {}),
      ...(schema.audio_policy ? { audio_policy: schema.audio_policy as TemplateSpec['audio_policy'] } : {}),
    };
  }

  // ------------------------------------------------------------ Sprint 3

  /** Owner-библиотека: все статусы; author — только active. */
  async listForRole(profileId: string, role: string, status?: string, ownerOnlyStatuses = false): Promise<TemplateDto[]> {
    const rows = await this.database.db
      .select()
      .from(templates)
      .where(eq(templates.profileId, profileId))
      .orderBy(asc(templates.createdAt), asc(templates.title));
    const effectiveStatus = role === 'owner' ? status : 'active';
    if (!effectiveStatus || effectiveStatus === 'all') {
      if (role !== 'owner') return rows.filter((r) => r.status === 'active').map((r) => this.toDto(r));
      return rows.map((r) => this.toDto(r));
    }
    if (ownerOnlyStatuses && role !== 'owner') return rows.filter((r) => r.status === 'active').map((r) => this.toDto(r));
    return rows.filter((r) => r.status === effectiveStatus).map((r) => this.toDto(r));
  }

  private toSpecRow(row: TemplateRow): TemplateSpec {
    return specFromLegacyTemplate({
      id: row.id,
      title: row.title,
      description: row.description,
      category: row.category,
      style: row.style,
      durationSec: row.durationSec,
      sceneCount: row.sceneCount,
      slots: (row.slots ?? []).map((s) => ({
        id: s.id,
        required: s.required,
        maxChars: s.maxChars ?? 500,
        description: s.description,
      })),
      rights: row.rights,
      source: row.source,
      status: row.status,
      version: row.version,
    });
  }

  private async nextVersion(templateId: string, currentVersion: string): Promise<string> {
    const rows = await this.database.db
      .select({ version: templateVersions.version })
      .from(templateVersions)
      .where(eq(templateVersions.templateId, templateId));
    let max = 0;
    for (const value of [...rows.map((r) => r.version), currentVersion]) {
      const match = /^v?(\d+)/i.exec(value ?? '');
      if (match) max = Math.max(max, Number(match[1]));
    }
    return `v${max + 1}`;
  }

  private activeCount(profileId: string): Promise<number> {
    return this.database.db
      .select({ id: templates.id })
      .from(templates)
      .where(and(eq(templates.profileId, profileId), eq(templates.status, 'active')))
      .then((rows) => rows.length);
  }

  private validateSpec(input: TemplateSpecInput, s35Composition = false): TemplateSpec {
    const limits = {
      maxScenes: this.config.get().TEMPLATE_MAX_SCENES,
      maxDurationSec: this.config.get().TEMPLATE_MAX_DURATION_SEC,
    };
    const validation = validateTemplateSpec(input, limits);
    if (!validation.ok || !validation.spec) {
      const message = `Некорректный TemplateSpec: ${validation.issues.slice(0, 8).join('; ')}`;
      if (s35Composition) {
        throw new AppError('TEMPLATE_INVALID', 422, message, { issues: validation.issues });
      }
      throw new ValidationError(message, { issues: validation.issues });
    }
    return validation.spec;
  }

  private hasCompositionFields(input: TemplateSpecInput): boolean {
    return (
      input.composition_type !== undefined ||
      input.design_code_version !== undefined ||
      input.composition !== undefined ||
      input.storyboard_mode !== undefined ||
      input.duration_range !== undefined ||
      input.scenes !== undefined ||
      input.audio_policy !== undefined
    );
  }

  private hasMediaStoryboardFields(input: TemplateSpecInput): boolean {
    return (
      input.storyboard_mode === 'llm_tools' ||
      input.duration_range !== undefined ||
      input.scenes !== undefined ||
      input.audio_policy !== undefined
    );
  }

  /** Sprint 3.5: структурная проверка конфига + прав/активности/checksum медиа. */
  private async validateS35Composition(profileId: string, spec: TemplateSpec): Promise<void> {
    // Media-RAG (ADR-025): новые версии с media-слотами не используют старую
    // фиксированную композицию/медиа шаблона; их конфиг проверен validateTemplateSpec.
    if (spec.storyboard_mode === 'llm_tools') return;
    if (
      spec.composition_type === undefined &&
      spec.design_code_version === undefined &&
      spec.composition === undefined
    ) {
      return;
    }
    const { issues } = await this.templateMedia.validateCompositionSpec(profileId, spec);
    if (issues.length > 0) {
      const first = issues[0]!;
      throw new AppError(first.code, 422, `Некорректный конфиг композиции: ${first.message}`, { issues });
    }
  }

  private templateValuesFromSpec(spec: TemplateSpec) {
    const slots = spec.slots.map((slot) => ({
      id: slot.id,
      kind: slot.kind,
      required: slot.required,
      maxChars: slot.maxChars ?? 500,
      description: slot.description,
    }));
    return {
      title: spec.title,
      description: spec.description,
      category: spec.category,
      style: spec.visualStyle,
      durationSec: spec.durationSec,
      sceneCount: spec.sceneCount,
      aspectRatio: spec.aspectRatio,
      resolution: spec.resolution,
      fps: spec.fps,
      slots: slots as unknown as TemplateRow['slots'],
      schema: {
        category: spec.category,
        style: spec.visualStyle,
        duration_sec: spec.durationSec,
        scene_count: spec.sceneCount,
        aspect_ratio: spec.aspectRatio,
        resolution: spec.resolution,
        fps: spec.fps,
        slots,
        scene_note: spec.textStyle,
        ...(spec.composition_type ? { composition_type: spec.composition_type } : {}),
        ...(spec.design_code_version ? { design_code_version: spec.design_code_version } : {}),
        ...(spec.storyboard_mode ? { storyboard_mode: spec.storyboard_mode } : {}),
        ...(spec.duration_range ? { duration_range: spec.duration_range } : {}),
        ...(spec.scenes ? { scenes: spec.scenes } : {}),
        ...(spec.audio_policy ? { audio_policy: spec.audio_policy } : {}),
      } as unknown as TemplateRow['schema'],
      rights: spec.rights,
      source: spec.source,
      status: spec.status,
    };
  }

  async createTemplate(profileId: string, user: AuthenticatedUser, input: TemplateSpecInput): Promise<TemplateSpec> {
    if (user.role !== 'owner') throw new ForbiddenError('Управление шаблонами доступно только owner');
    const validated = this.validateSpec({ ...input, status: input.status ?? 'draft' }, this.hasCompositionFields(input));
    await this.validateS35Composition(profileId, validated);
    // Права обязательны для активного шаблона; черновик тоже требует указанных прав.
    if (validated.status === 'active') {
      const active = await this.activeCount(profileId);
      if (active >= this.config.get().TEMPLATE_MAX_ACTIVE) {
        throw new ValidationError(`Достигнут лимит активных шаблонов (${this.config.get().TEMPLATE_MAX_ACTIVE})`);
      }
    }
    const id = randomUUID();
    const version = 'v1';
    const spec: TemplateSpec = { ...validated, id, version };
    await this.database.db.transaction(async (tx) => {
      await tx.insert(templates).values({
        id,
        profileId,
        ...this.templateValuesFromSpec(spec),
        version,
      });
      await tx.insert(templateVersions).values({
        templateId: id,
        version,
        spec,
        createdBy: user.id,
      });
    });
    return spec;
  }

  async addTemplateVersion(
    profileId: string,
    user: AuthenticatedUser,
    templateId: string,
    input: TemplateSpecInput,
  ): Promise<TemplateSpec> {
    if (user.role !== 'owner') throw new ForbiddenError('Управление шаблонами доступно только owner');
    const rows = await this.database.db
      .select()
      .from(templates)
      .where(and(eq(templates.id, templateId), eq(templates.profileId, profileId)))
      .limit(1);
    const row = rows[0];
    if (!row) throw new NotFoundError('Шаблон не найден');
    const hasCompositionFields = this.hasCompositionFields(input);
    const validated = this.validateSpec({ ...input, status: input.status ?? row.status }, hasCompositionFields);
    // Нельзя откатить версию 4 типов к legacy-версии без конфига композиции.
    // Media-RAG: новая версия может быть llm_tools (media-слоты вместо старой
    // фиксированной композиции); старые версии остаются историей.
    const mediaStoryboard = this.hasMediaStoryboardFields(input);
    if (!hasCompositionFields) {
      const currentSpec = await this.getSpecForVersion(profileId, templateId, row.version);
      if (currentSpec.composition_type !== undefined || currentSpec.composition !== undefined) {
        throw new AppError(
          'TEMPLATE_INVALID',
          422,
          'Новая версия шаблона 4 типов обязана содержать composition_type, design_code_version и composition',
        );
      }
    }
    if (mediaStoryboard && validated.storyboard_mode !== 'llm_tools') {
      throw new AppError(
        'TEMPLATE_INVALID',
        422,
        'Версия с media-слотами обязана содержать storyboard_mode=llm_tools',
      );
    }
    await this.validateS35Composition(profileId, validated);
    if (validated.status === 'active' && row.status !== 'active') {
      const active = await this.activeCount(profileId);
      if (active >= this.config.get().TEMPLATE_MAX_ACTIVE) {
        throw new ValidationError(`Достигнут лимит активных шаблонов (${this.config.get().TEMPLATE_MAX_ACTIVE})`);
      }
    }
    const version = await this.nextVersion(templateId, row.version);
    const spec: TemplateSpec = { ...validated, id: templateId, version };
    await this.database.db.transaction(async (tx) => {
      await tx.insert(templateVersions).values({ templateId, version, spec, createdBy: user.id });
      await tx
        .update(templates)
        .set({ ...this.templateValuesFromSpec(spec), version })
        .where(eq(templates.id, templateId));
    });
    return spec;
  }

  async setTemplateStatus(
    profileId: string,
    user: AuthenticatedUser,
    templateId: string,
    status: string,
  ): Promise<TemplateDto> {
    if (user.role !== 'owner') throw new ForbiddenError('Управление шаблонами доступно только owner');
    if (status !== 'draft' && status !== 'active' && status !== 'archived') {
      throw new ValidationError('status: draft | active | archived');
    }
    const rows = await this.database.db
      .select()
      .from(templates)
      .where(and(eq(templates.id, templateId), eq(templates.profileId, profileId)))
      .limit(1);
    const row = rows[0];
    if (!row) throw new NotFoundError('Шаблон не найден');
    if (status === 'active' && row.status !== 'active') {
      const active = await this.activeCount(profileId);
      if (active >= this.config.get().TEMPLATE_MAX_ACTIVE) {
        throw new ValidationError(`Достигнут лимит активных шаблонов (${this.config.get().TEMPLATE_MAX_ACTIVE})`);
      }
    }
    const [updated] = await this.database.db
      .update(templates)
      .set({ status })
      .where(eq(templates.id, templateId))
      .returning();
    return this.toDto(updated!);
  }

  async listVersions(profileId: string, user: AuthenticatedUser, templateId: string): Promise<TemplateSpec[]> {
    const rows = await this.database.db
      .select()
      .from(templates)
      .where(and(eq(templates.id, templateId), eq(templates.profileId, profileId)))
      .limit(1);
    if (!rows[0]) throw new NotFoundError('Шаблон не найден');
    const versions = await this.database.db
      .select()
      .from(templateVersions)
      .where(eq(templateVersions.templateId, templateId))
      .orderBy(desc(templateVersions.createdAt));
    void user;
    return versions.map((v) => v.spec);
  }

  /** Снимок TemplateSpec для версии (для RenderManifest/совместимости). */
  async getSpecForVersion(profileId: string, templateId: string, version: string): Promise<TemplateSpec> {
    const rows = await this.database.db
      .select()
      .from(templates)
      .where(and(eq(templates.id, templateId), eq(templates.profileId, profileId)))
      .limit(1);
    const row = rows[0];
    if (!row) throw new NotFoundError('Шаблон не найден');
    const versionRows = await this.database.db
      .select()
      .from(templateVersions)
      .where(and(eq(templateVersions.templateId, templateId), eq(templateVersions.version, version)))
      .limit(1);
    if (versionRows[0]) return versionRows[0].spec;
    if (row.version === version) return this.toSpecRow(row);
    throw new NotFoundError('Версия шаблона не найдена');
  }

  async getTemplateRow(profileId: string, templateId: string): Promise<TemplateRow> {
    const rows = await this.database.db
      .select()
      .from(templates)
      .where(and(eq(templates.id, templateId), eq(templates.profileId, profileId)))
      .limit(1);
    if (!rows[0]) throw new NotFoundError('Шаблон не найден');
    return rows[0];
  }
}
