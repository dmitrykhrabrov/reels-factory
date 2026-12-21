import type { LlmRoute, LlmUsage } from './llm.port';

export function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/**
 * Day 34 (FR-D34-04/05): фактическая модель маршрута. 'cheap' — только если
 * LLM_CHEAP_MODEL задан; пусто → всё на LLM_MODEL (FR-D34-02). В fake-режиме
 * модель вызова — fake-llm (как раньше; запросы к провайдеру не идут).
 */
export function resolveLlmModel(
  c: { LLM_PROVIDER: string; LLM_MODEL: string; LLM_CHEAP_MODEL?: string },
  route: LlmRoute | undefined,
): string {
  if (c.LLM_PROVIDER === 'fake') return 'fake-llm';
  if (route === 'cheap') return c.LLM_CHEAP_MODEL && c.LLM_CHEAP_MODEL.length > 0 ? c.LLM_CHEAP_MODEL : c.LLM_MODEL;
  return c.LLM_MODEL;
}

/** Цена фактической модели: cheap — AI_CHEAP_*, иначе — AI_INPUT/OUTPUT. */
export function modelPrices(
  c: {
    LLM_MODEL: string;
    LLM_CHEAP_MODEL?: string;
    AI_INPUT_PRICE_PER_1M_USD: number;
    AI_OUTPUT_PRICE_PER_1M_USD: number;
    AI_CHEAP_INPUT_PRICE_PER_1M_USD: number;
    AI_CHEAP_OUTPUT_PRICE_PER_1M_USD: number;
  },
  model: string | undefined | null,
): { input: number; output: number } {
  const isCheap =
    !!c.LLM_CHEAP_MODEL &&
    c.LLM_CHEAP_MODEL.length > 0 &&
    model === c.LLM_CHEAP_MODEL &&
    model !== c.LLM_MODEL;
  return isCheap
    ? { input: c.AI_CHEAP_INPUT_PRICE_PER_1M_USD, output: c.AI_CHEAP_OUTPUT_PRICE_PER_1M_USD }
    : { input: c.AI_INPUT_PRICE_PER_1M_USD, output: c.AI_OUTPUT_PRICE_PER_1M_USD };
}

/** Стоимость вызова по фактической модели (round6, как в job.pipeline). */
export function llmCostUsdForModel(
  c: Parameters<typeof modelPrices>[0],
  model: string | undefined | null,
  usage: LlmUsage,
): number {
  const prices = modelPrices(c, model);
  return round6((usage.prompt_tokens / 1_000_000) * prices.input + (usage.completion_tokens / 1_000_000) * prices.output);
}
