import {
  ASSISTANT_FALLBACK_MESSAGE,
  ASSISTANT_TOOL_ERROR_ANSWER,
  type AssistantGrounding,
  type AssistantReplyV1,
  type Citation,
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
  /** F-15: опора ответа вычисляется backend по фактам turn. */
  grounding: AssistantGrounding;
  /** F-15: явная пометка ответа без опоры на документы. */
  fallback_message: string | null;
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
 * Backend сам определяет режим ответа по фактам turn (TZ §3.4, ревью B-S2-2, F-15):
 * - RAG-ответ: был успешный knowledge.search и есть проверяемые citations → grounding=documents;
 * - пустой поиск/нет валидных citations → grounding=none + явный fallback_message; ответ
 *   модели сохраняется, но не выдаётся за документ; цитаты пустые, ложные отбрасываются;
 * - tool-ответ без knowledge.search (служебный вопрос): без поиска, citations не требуются,
 *   grounding=none и без fallback-пометки;
 * - отказ инструмента: no_answer_reason=tool_error, без выдуманных сущностей.
 */
export function finalizeAssistantReply(raw: AssistantReplyV1, facts: AssistantTurnFacts): FinalizedAssistantReply {
  const { citations, invalid } = pickCitations(raw.citation_chunk_ids ?? [], facts.allowedChunks);
  let answer = raw.answer;
  let reason = raw.no_answer_reason ?? null;
  const needsClarification = raw.needs_clarification;
  let finalCitations = citations;
  let grounding: AssistantGrounding = 'none';
  let fallbackMessage: string | null = null;

  if (facts.knowledgeSearchSucceeded) {
    if (!needsClarification && facts.knowledgeSearchFound && finalCitations.length > 0) {
      grounding = 'documents';
      if (facts.hadToolError) {
        // RAG-ответ с валидными цитатами сохраняется, но отказ другого инструмента виден.
        reason = 'tool_error';
      } else if (reason === 'not_found') {
        reason = null;
      }
    } else if (!needsClarification) {
      // Пустой поиск или нет проверяемой опоры: не подменяем ответ на «не найдено»,
      // а явно помечаем его как ответ без опоры на документы (F-15).
      finalCitations = [];
      grounding = 'none';
      fallbackMessage = ASSISTANT_FALLBACK_MESSAGE;
      reason = facts.hadToolError ? 'tool_error' : 'not_found';
    } else {
      // Уточняющий вопрос не является утверждением по документу.
      finalCitations = [];
      grounding = 'none';
      if (facts.hadToolError) reason = 'tool_error';
    }
  } else {
    // Вне RAG-режима цитаты не показываются вообще: модель не могла их получить поиском.
    const anyCitation = raw.citation_chunk_ids ?? [];
    if (anyCitation.length > 0) {
      for (const id of anyCitation) invalid.push(id);
    }
    finalCitations = [];
    grounding = 'none';
    fallbackMessage = null;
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
    grounding,
    fallback_message: fallbackMessage,
    invalidCitationIds: [...new Set(invalid)],
  };
}
