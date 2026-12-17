import { Injectable } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import type { TemplateDto, TemplateSummary } from '@reels/contracts';
import { DatabaseService } from '../database/database.service';
import { templates, type TemplateRow } from '../database/schema';
import { NotFoundError } from '../common/errors';

export interface TemplateFilter {
  category?: string;
  style?: string;
  durationMinSec?: number;
  durationMaxSec?: number;
}

@Injectable()
export class TemplatesService {
  constructor(private readonly database: DatabaseService) {}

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
    const matched = rows.filter((row) => {
      const haystack = `${row.title}\n${row.description}\n${row.category}\n${row.style}`.toLowerCase();
      if (lowerQuery.length > 0 && haystack.includes(lowerQuery)) return true;
      return tokens.some((token) => haystack.includes(token));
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
      slots: row.slots,
      schema: row.schema as unknown as TemplateDto['schema'],
      status: row.status as 'active',
      version: row.version,
      rights: row.rights,
      source: row.source,
    };
  }
}
