import type { ScriptVariantContent, TemplateSpec } from '@reels/contracts';
import type { LlmChatMessage } from './llm.port';

/** Маркеры задачи storyboard.v3 с tool-поиском (fake-LLM/тесты/сообщения). */
export const STORYBOARD_V3_TASK_MARKER = '[STORYBOARD_V3_TOOLS]';
export const STORYBOARD_V3_CONTEXT_START = '<<<STORYBOARD_V3_CONTEXT>>>';
export const STORYBOARD_V3_CONTEXT_END = '<<<END_STORYBOARD_V3_CONTEXT>>>';

export interface StoryboardV3Context {
  topic: string;
  spec: TemplateSpec;
  script: ScriptVariantContent;
}

/** Контекст передаётся модели только как данные в system/user-сообщении. */
export function encodeStoryboardV3Context(context: StoryboardV3Context): string {
  return [
    STORYBOARD_V3_CONTEXT_START,
    JSON.stringify({ topic: context.topic, spec: context.spec, script: context.script }),
    STORYBOARD_V3_CONTEXT_END,
  ].join('\n');
}

export function decodeStoryboardV3Context(messages: LlmChatMessage[]): StoryboardV3Context | null {
  for (const message of messages) {
    if (message.role !== 'system' && message.role !== 'user') continue;
    const start = message.content.indexOf(STORYBOARD_V3_CONTEXT_START);
    if (start < 0) continue;
    const end = message.content.indexOf(STORYBOARD_V3_CONTEXT_END, start);
    if (end < 0) continue;
    const raw = message.content.slice(start + STORYBOARD_V3_CONTEXT_START.length, end).trim();
    try {
      const parsed = JSON.parse(raw) as Partial<StoryboardV3Context>;
      if (parsed.spec && parsed.script && typeof parsed.topic === 'string') {
        return { topic: parsed.topic, spec: parsed.spec as TemplateSpec, script: parsed.script as ScriptVariantContent };
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function isStoryboardV3Request(messages: LlmChatMessage[]): boolean {
  return messages.some((message) => message.content.includes(STORYBOARD_V3_TASK_MARKER));
}
