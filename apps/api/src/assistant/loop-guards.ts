import { isAssistantWriteTool } from '@reels/contracts';

export type ToolBatchDecision =
  | { ok: true; writeCalls: number }
  | { ok: false; code: 'ASSISTANT_WRITE_LIMIT' | 'ASSISTANT_LOOP_LIMIT' };

/**
 * Backend-проверка пачки tool-вызовов одного ответа модели (TZ §2.4, §3.2):
 * не более одного write на turn и не более ASSISTANT_MAX_STEPS шагов; при
 * нарушении не выполняется ни один вызов и не создаётся pending action.
 */
export function evaluateToolBatch(
  toolNames: string[],
  stepsUsed: number,
  maxSteps: number,
  writeCallsUsed: number,
): ToolBatchDecision {
  const writeCalls = toolNames.filter((name) => isAssistantWriteTool(name)).length;
  if (writeCalls > 1 || (writeCallsUsed > 0 && writeCalls > 0)) {
    return { ok: false, code: 'ASSISTANT_WRITE_LIMIT' };
  }
  if (stepsUsed + toolNames.length > maxSteps) {
    return { ok: false, code: 'ASSISTANT_LOOP_LIMIT' };
  }
  return { ok: true, writeCalls };
}
