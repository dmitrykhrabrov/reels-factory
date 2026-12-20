import { Inject, Injectable } from '@nestjs/common';
import {
  MEDIA_SEARCH_RESULT_LIMIT,
  MEDIA_SEARCH_TOOL_TO_KIND,
  type MediaAssetKind,
  type MediaSearchItem,
  type MediaSearchToolName,
  type MediaSearchToolResult,
} from '@reels/contracts';
import { AppConfigService } from '../config';
import { DatabaseService } from '../database/database.service';
import { EMBEDDING_CLIENT, type EmbeddingClient } from '../ai/embedding.port';
import { EventsService } from '../events/events.service';

export class MediaSearchError extends Error {
  constructor(
    readonly code: 'MEDIA_TOOL_ERROR' | 'MEDIA_TOOL_LIMIT' | 'MEDIA_SEARCH_TIMEOUT',
    message: string,
  ) {
    super(message);
    this.name = 'MediaSearchError';
  }
}

interface CandidateRow {
  asset_id: string;
  kind: MediaAssetKind;
  title: string;
  description: string;
  language: string;
  duration_sec: number | null;
  source: MediaSearchItem['source'];
  license: string | null;
  attribution: string | null;
  owner_risk: boolean;
  score: number;
}

export interface MediaSearchOptions {
  profileId: string;
  toolName: MediaSearchToolName;
  query: string;
  traceId: string;
  source?: 'assistant' | 'storyboard';
}

export interface MediaSearchOutcome extends MediaSearchToolResult {
  topScore: number;
  threshold: number;
  latencyMs: number;
  candidates: { vector: number; lexical: number };
}
// trace_id в MediaImportResult обязателен для ответа API.

function round9(value: number): number {
  return Math.round(value * 1e9) / 1e9;
}

/**
 * Гибридный поиск медиа (TZ §3.2, ADR-025): локальный e5/768 query-эмбеддинг +
 * PostgreSQL FTS → RRF → строго топ-5. In-process модуль-библиотека; вызывается
 * и из API (assistant-чат), и из worker (storyboard-этап). Без внешних вызовов.
 * Фильтры: active/kind/toxic=false/nsfw=false/права; archived/failed не выдаются.
 */
@Injectable()
export class MediaSearchService {
  constructor(
    private readonly config: AppConfigService,
    private readonly database: DatabaseService,
    @Inject(EMBEDDING_CLIENT) private readonly embeddings: EmbeddingClient,
    private readonly events: EventsService,
  ) {}

  async search(options: MediaSearchOptions): Promise<MediaSearchOutcome> {
    const c = this.config.get();
    const kind = MEDIA_SEARCH_TOOL_TO_KIND[options.toolName];
    const query = options.query.trim();
    if (!query) {
      throw new MediaSearchError('MEDIA_TOOL_ERROR', 'Пустой поисковый запрос');
    }
    const started = Date.now();
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new MediaSearchError('MEDIA_TOOL_ERROR', 'Поиск медиа превысил таймаут'));
      }, c.MEDIA_SEARCH_TIMEOUT_MS);
      timer.unref?.();
    });
    try {
      const outcome = await Promise.race([this.execute({ profileId: options.profileId, toolName: options.toolName, kind, query, traceId: options.traceId }), timeout]);
      const latencyMs = Date.now() - started;
      await this.events
        .append(this.database.db, {
          jobId: null,
          traceId: options.traceId,
          event: 'media.search',
          status: outcome.found ? 'ok' : 'empty',
          latencyMs,
          payload: {
            tool_name: options.toolName,
            kind,
            source: options.source ?? 'assistant',
            results: outcome.items.length,
            found: outcome.found,
            top_score: outcome.topScore,
            threshold: outcome.threshold,
          },
        })
        .catch(() => undefined);
      return { ...outcome, latencyMs };
    } catch (error) {
      const err =
        error instanceof MediaSearchError
          ? error
          : new MediaSearchError('MEDIA_TOOL_ERROR', 'Поиск медиа недоступен');
      await this.events
        .append(this.database.db, {
          jobId: null,
          traceId: options.traceId,
          event: 'media.search',
          status: 'failed',
          errorCode: err.code,
          latencyMs: Date.now() - started,
          payload: { tool_name: options.toolName, kind, source: options.source ?? 'assistant' },
        })
        .catch(() => undefined);
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async execute(input: {
    profileId: string;
    toolName: MediaSearchToolName;
    kind: MediaAssetKind;
    query: string;
    traceId: string;
  }): Promise<MediaSearchOutcome> {
    const c = this.config.get();
    const candidateLimit = c.MEDIA_CANDIDATE_LIMIT;

    let vector: number[];
    try {
      const embedded = await this.embeddings.embed([input.query], { purpose: 'query' });
      const v = embedded.vectors[0];
      if (!v) throw new Error('embedding missing');
      vector = v;
    } catch {
      throw new MediaSearchError('MEDIA_TOOL_ERROR', 'Эмбеддинг запроса не получен');
    }
    const vectorLiteral = JSON.stringify(vector);

    const vectorRows = (
      await this.database.pool.query(
        `SELECT a.id AS asset_id,
                a.kind,
                a.title,
                a.description,
                a.language,
                a.duration_sec,
                a.source,
                a.license,
                a.attribution,
                a.owner_risk,
                (1 - (i.embedding_e5 <=> $1::vector))::float8 AS score
           FROM media_search_index i
           JOIN media_assets a ON a.id = i.asset_id
          WHERE a.profile_id = $2
            AND i.profile_id = $2
            AND a.status = 'active'
            AND a.kind = $3
            AND a.toxic_flag = false
            AND a.nsfw_flag = false
            AND (a.rights_confirmed = true OR a.owner_risk = true)
            AND i.embedding_e5 IS NOT NULL
            AND i.embedding_model = $4
          ORDER BY i.embedding_e5 <=> $1::vector, a.id
          LIMIT $5`,
        [vectorLiteral, input.profileId, input.kind, this.embeddings.model, candidateLimit],
      )
    ).rows as CandidateRow[];

    const lexicalRows = (
      await this.database.pool.query(
        `SELECT a.id AS asset_id,
                a.kind,
                a.title,
                a.description,
                a.language,
                a.duration_sec,
                a.source,
                a.license,
                a.attribution,
                a.owner_risk,
                GREATEST(
                  ts_rank(i.search_tsv, websearch_to_tsquery('russian', $3)),
                  ts_rank(i.search_tsv, websearch_to_tsquery('english', $3)),
                  ts_rank(i.search_tsv, websearch_to_tsquery('simple', $3))
                )::float8 AS score
           FROM media_search_index i
           JOIN media_assets a ON a.id = i.asset_id
          WHERE a.profile_id = $1
            AND i.profile_id = $1
            AND a.status = 'active'
            AND a.kind = $2
            AND a.toxic_flag = false
            AND a.nsfw_flag = false
            AND (a.rights_confirmed = true OR a.owner_risk = true)
            AND i.search_tsv IS NOT NULL
            AND $3::text <> ''
            AND (
              i.search_tsv @@ websearch_to_tsquery('russian', $3)
              OR i.search_tsv @@ websearch_to_tsquery('english', $3)
              OR i.search_tsv @@ websearch_to_tsquery('simple', $3)
            )
          ORDER BY score DESC, a.id
          LIMIT $4`,
        [input.profileId, input.kind, input.query, candidateLimit],
      )
    ).rows as CandidateRow[];

    const vectorFiltered = vectorRows.filter((row) => Number(row.score) >= c.MEDIA_VECTOR_MIN_SCORE);
    const lexicalFiltered = lexicalRows.filter((row) => Number(row.score) >= c.MEDIA_LEXICAL_MIN_RANK);

    const byId = new Map<string, { row: CandidateRow; rrf: number; vectorRank: number | null; lexicalRank: number | null; vectorScore: number | null }>();
    vectorFiltered.forEach((row, index) => {
      byId.set(row.asset_id, {
        row,
        rrf: 1 / (c.RRF_K + index + 1),
        vectorRank: index + 1,
        lexicalRank: null,
        vectorScore: Number(row.score),
      });
    });
    lexicalFiltered.forEach((row, index) => {
      const existing = byId.get(row.asset_id);
      if (existing) {
        existing.rrf += 1 / (c.RRF_K + index + 1);
        existing.lexicalRank = index + 1;
      } else {
        byId.set(row.asset_id, {
          row,
          rrf: 1 / (c.RRF_K + index + 1),
          vectorRank: null,
          lexicalRank: index + 1,
          vectorScore: null,
        });
      }
    });

    let ranked = [...byId.values()];
    // music threshold: трек ниже порога считается нерелевантным → found=false.
    if (input.kind === 'music') {
      ranked = ranked.filter((item) => (item.vectorScore ?? -1) >= c.MEDIA_MUSIC_MIN_SCORE);
    }
    ranked.sort((a, b) => {
      if (b.rrf !== a.rrf) return b.rrf - a.rrf;
      return a.row.asset_id.localeCompare(b.row.asset_id);
    });
    const top = ranked.slice(0, MEDIA_SEARCH_RESULT_LIMIT);

    const items: MediaSearchItem[] = top.map((item, index) => ({
      asset_id: item.row.asset_id,
      kind: item.row.kind,
      title: item.row.title,
      description: item.row.description,
      language: item.row.language,
      duration_sec: item.row.duration_sec === null ? null : Number(item.row.duration_sec),
      source: item.row.source,
      license: item.row.license,
      attribution: item.row.attribution,
      owner_risk: Boolean(item.row.owner_risk),
      score: round9(item.rrf),
      rank: index + 1,
    }));
    const topScore = ranked.length > 0 ? round9(ranked[0]!.rrf) : 0;
    const threshold = input.kind === 'music' ? c.MEDIA_MUSIC_MIN_SCORE : c.MEDIA_VECTOR_MIN_SCORE;
    return {
      found: items.length > 0,
      items,
      topScore,
      threshold,
      latencyMs: 0,
      candidates: { vector: vectorFiltered.length, lexical: lexicalFiltered.length },
    };
  }
}
