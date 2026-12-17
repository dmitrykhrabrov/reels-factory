import type { AssistantMetrics, RagMetrics } from '@reels/contracts';
import { quantiles } from './metrics.calculator';

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function rate(numerator: number, denominator: number): number {
  return denominator > 0 ? round6(numerator / denominator) : 0;
}

export interface AssistantMetricsTurnInput {
  status: string;
  errorCode: string | null;
  steps: number;
  latencyMs: number | null;
  llmCostUsd: number;
  embeddingCostUsd: number;
  promptTokens: number;
  completionTokens: number;
  clarifications: number;
}

export interface AssistantMetricsInput {
  turns: AssistantMetricsTurnInput[];
  toolCalls: Array<{ status: string }>;
  pending: Array<{ status: string }>;
}

/** Формулы TZ §8 (assistant): знаменатели включают ошибки; при n=0 pXX=null. */
export function computeAssistantMetrics(input: AssistantMetricsInput): AssistantMetrics {
  const turns = input.turns;
  const total = turns.length;
  const failed = turns.filter((t) => t.status === 'failed').length;
  const timeouts = turns.filter((t) => t.errorCode === 'ASSISTANT_TIMEOUT' || t.errorCode === 'AI_TIMEOUT').length;
  const loopLimit = turns.filter((t) => t.errorCode === 'ASSISTANT_LOOP_LIMIT').length;
  const clarifications = turns.reduce((sum, t) => sum + t.clarifications, 0);
  const steps = turns.reduce((sum, t) => sum + t.steps, 0);

  const toolCallsTotal = input.toolCalls.length;
  const toolCallsSucceeded = input.toolCalls.filter((c) => c.status === 'succeeded').length;
  const toolCallsFailed = input.toolCalls.filter((c) => c.status === 'failed').length;

  const pendingCreated = input.pending.length;
  const confirmed = input.pending.filter((p) => p.status === 'confirmed').length;
  const cancelled = input.pending.filter((p) => p.status === 'cancelled').length;
  const expired = input.pending.filter((p) => p.status === 'expired').length;
  const failedPending = input.pending.filter((p) => p.status === 'failed').length;

  const llm = round6(turns.reduce((sum, t) => sum + t.llmCostUsd, 0));
  const embeddings = round6(turns.reduce((sum, t) => sum + t.embeddingCostUsd, 0));
  const prompt = turns.reduce((sum, t) => sum + t.promptTokens, 0);
  const completion = turns.reduce((sum, t) => sum + t.completionTokens, 0);

  return {
    turns: total,
    failed,
    timeouts,
    loop_limit: loopLimit,
    avg_steps: total > 0 ? round6(steps / total) : 0,
    n: total,
    clarifications,
    clarification_rate: rate(clarifications, total),
    tool_calls_total: toolCallsTotal,
    tool_calls_succeeded: toolCallsSucceeded,
    tool_calls_failed: toolCallsFailed,
    tool_success_rate: rate(toolCallsSucceeded, toolCallsTotal),
    pending_created: pendingCreated,
    confirmed,
    cancelled,
    expired,
    failed_pending: failedPending,
    confirm_rate: rate(confirmed, pendingCreated),
    latency_ms: quantiles(turns.map((t) => t.latencyMs).filter((v): v is number => v !== null)),
    cost_usd: { llm, embeddings, total: round6(llm + embeddings) },
    tokens: { prompt, completion, total: prompt + completion },
  };
}

export interface RagMetricsEventInput {
  event: string;
  latencyMs: number | null;
  embeddingTokens: number | null;
  costUsd: number | null;
}

export interface RagMetricsInput {
  events: RagMetricsEventInput[];
  turns: Array<{ found: boolean | null }>;
}

/** Формулы TZ §8 (rag): searches/answers/citations/documents/embeddings. */
export function computeRagMetrics(input: RagMetricsInput): RagMetrics {
  const count = (event: string): number => input.events.filter((e) => e.event === event).length;
  const answersTotal = input.turns.length;
  const answersWithCitations = input.turns.filter((t) => t.found === true).length;
  const notFound = input.turns.filter((t) => t.found === false).length;
  const invalidCitations = count('rag.citation.invalid');

  const embeddingEvents = input.events.filter((e) => e.event === 'rag.embedding.call' || e.event === 'rag.search');
  const embeddingTokens = embeddingEvents.reduce((sum, e) => sum + (e.embeddingTokens ?? 0), 0);
  const embeddingsCost = round6(embeddingEvents.reduce((sum, e) => sum + (e.costUsd ?? 0), 0));
  const llmCost = round6(
    input.events.filter((e) => e.event === 'rag.chat.llm.call').reduce((sum, e) => sum + (e.costUsd ?? 0), 0),
  );

  return {
    searches: count('rag.search'),
    search_empty: count('rag.search.empty'),
    answers_total: answersTotal,
    answers_with_citations: answersWithCitations,
    not_found: notFound,
    invalid_citations: invalidCitations,
    citation_rate: rate(answersWithCitations, answersTotal),
    not_found_rate: rate(notFound, answersTotal),
    invalid_citation_rate: rate(invalidCitations, answersTotal),
    documents_uploaded: count('rag.uploaded'),
    documents_indexed: count('rag.indexed'),
    documents_failed: count('rag.failed'),
    reindex_requests: count('rag.reindex.requested'),
    index_latency_ms: quantiles(
      input.events
        .filter((e) => e.event === 'rag.indexed')
        .map((e) => e.latencyMs)
        .filter((v): v is number => v !== null),
    ),
    embedding_tokens: embeddingTokens,
    cost_usd: { embeddings: embeddingsCost, llm: llmCost, total: round6(embeddingsCost + llmCost) },
  };
}
