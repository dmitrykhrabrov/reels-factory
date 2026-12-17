import {
  ASSISTANT_NOT_FOUND_ANSWER,
  ASSISTANT_TOOL_ERROR_ANSWER,
  type AssistantReplyV1,
  type Citation,
  type RagAnswerV1,
  type SearchResult,
} from '@reels/contracts';

export interface AssistantTurnFacts {
  /** В turn был успешный knowledge.search (ok:true, включая found:false). */
  knowledgeSearchSucceeded: boolean;
  /** Успешный knowledge.search вернул found:true. */
  knowledgeSearchFound: boolean;
  /** Чанки, реально полученные поиском в этом turn (chunk_id → результат). */
  allowedChunks: Map<string, SearchResult>;
  /** Был отказ/таймаут инструмента. */
  hadToolError: boolean;
  /** Сколько инструментов выполнилось успешно (read/write). */
  successfulTools: number;
  /** Сколько pending actions создано в turn. */
  pendingCreated: number;
}

export interface FinalizedAssistantReply {
  answer: string;
  needs_clarification: boolean;
  no_answer_reason: AssistantReplyV1['no_answer_reason'];
  citations: Citation[];
  /** id, которые модель вернула, но которые не были получены поиском в этом turn. */
  invalidCitationIds: string[];
}

function pickCitations(ids: string[], allowed: Map<string, SearchResult>): { citations: Citation[]; invalid: string[] } {
  const citations: Citation[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const found = allowed.get(id);
    if (!found) {
      invalid.push(id);
      continue;
    }
    citations.push(found);
  }
  return { citations, invalid };
}

/**
 * Backend сам определяет режим ответа по фактам turn (TZ §3.4, ревью B-S2-2):
 * - RAG-ответ: был успешный knowledge.search; цитаты обязательны, иначе «не найдено»;
 * - tool-ответ: knowledge.search не было; корректный результат read-tools сохраняется,
 *   цитаты не требуются, no_answer_reason не подменяется на not_found;
 * - отказ инструмента: no_answer_reason=tool_error, без выдуманных сущностей.
 */
export function finalizeAssistantReply(raw: AssistantReplyV1, facts: AssistantTurnFacts): FinalizedAssistantReply {
  const { citations, invalid } = pickCitations(raw.citation_chunk_ids ?? [], facts.allowedChunks);
  let answer = raw.answer;
  let reason = raw.no_answer_reason ?? null;
  const needsClarification = raw.needs_clarification;
  let finalCitations = citations;

  if (facts.knowledgeSearchSucceeded) {
    if (!facts.knowledgeSearchFound || finalCitations.length === 0) {
      answer = ASSISTANT_NOT_FOUND_ANSWER;
      finalCitations = [];
      reason = 'not_found';
    } else if (facts.hadToolError) {
      // RAG-ответ с валидными цитатами сохраняется, но отказ другого инструмента виден.
      reason = 'tool_error';
    } else if (reason === 'not_found') {
      reason = null;
    }
  } else {
    // Вне RAG-режима цитаты не показываются вообще: модель не могла их получить поиском.
    const anyCitation = raw.citation_chunk_ids ?? [];
    if (anyCitation.length > 0) {
      for (const id of anyCitation) invalid.push(id);
    }
    finalCitations = [];
    if (facts.hadToolError) {
      reason = 'tool_error';
      if (facts.successfulTools === 0 && facts.pendingCreated === 0) {
        answer = ASSISTANT_TOOL_ERROR_ANSWER;
      }
    } else if (reason === 'not_found') {
      // tool-ответ не подменяется на not_found
      reason = null;
    }
  }

  return {
    answer,
    needs_clarification: needsClarification,
    no_answer_reason: reason,
    citations: finalCitations,
    invalidCitationIds: [...new Set(invalid)],
  };
}

export interface FinalizedRagAnswer {
  found: boolean;
  answer: string;
  citations: Citation[];
  invalidCitationIds: string[];
}

/** RAG-чат: всегда RAG-ответ; без валидной цитаты — found=false и «не найдено». */
export function finalizeRagAnswer(
  raw: RagAnswerV1,
  allowed: Map<string, SearchResult>,
  searchFound: boolean,
): FinalizedRagAnswer {
  if (!searchFound) {
    return {
      found: false,
      answer: ASSISTANT_NOT_FOUND_ANSWER,
      citations: [],
      invalidCitationIds: [],
    };
  }
  const { citations, invalid } = pickCitations(raw.citation_chunk_ids ?? [], allowed);
  if (raw.found !== true || citations.length === 0) {
    return {
      found: false,
      answer: ASSISTANT_NOT_FOUND_ANSWER,
      citations: [],
      invalidCitationIds: invalid,
    };
  }
  return { found: true, answer: raw.answer, citations, invalidCitationIds: invalid };
}
