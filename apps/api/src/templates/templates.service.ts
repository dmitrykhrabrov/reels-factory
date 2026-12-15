import { Injectable } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import type { TemplateDto } from '@reels/contracts';
import { DatabaseService } from '../database/database.service';
import { templates, type TemplateRow } from '../database/schema';
import { NotFoundError } from '../common/errors';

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
