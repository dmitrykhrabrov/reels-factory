import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASSISTANT_FALLBACK_MESSAGE,
  ASSISTANT_GROUNDING_VALUES,
  ASSISTANT_TOOL_NAMES,
  canonicalAssistantToolName,
} from '@reels/contracts';
import { classifyAssistantIntent, buildForcedSearchQuery } from '../../src/assistant/assistant-intent';
import { ToolRegistry } from '../../src/assistant/tool-registry.service';

function registry(): ToolRegistry {
  return new ToolRegistry({} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
}

test('F-15 intent: содержательные/библиотечные вопросы — поиск всегда', () => {
  for (const message of [
    'Что говорится в библиотеке о привязанности?',
    'Найди в документах, что сказано про доверие',
    'Что написано в статье про самооценку?',
    'привязанности',
    'футбол чемпионат мира гол',
    'Процитируй источник про поддержку',
    'Найди, что написано о привязанности, и процитируй',
  ]) {
    assert.equal(classifyAssistantIntent(message), 'content', message);
  }
});

test('F-15 intent: служебные вопросы (возможности/UI/job/профиль/шаблоны) — без поиска', () => {
  for (const message of [
    'что ты умеешь?',
    'Найди шаблон «Миф и факт», отфильтруй по длительности и посчитай, сколько их.',
    'Сколько у меня задач в статусе failed?',
    'Создай задачу.',
    'Измени последнюю задачу.',
    'Покажи статус задачи 11111111-1111-4111-8111-111111111111',
    'Какие у меня настройки стиля?',
    'Как пользоваться интерфейсом?',
    // Название шаблона «Цитата…» — не повод включать библиотечный поиск для служебного запроса.
    'Найди шаблон «Цитата на стоковом фоне» и создай задачу на тему «Почему люди боятся просить о помощи».',
  ]) {
    assert.equal(classifyAssistantIntent(message), 'service', message);
  }
});

test('F-15 intent: вложения-статьи всегда включают библиотечный поиск', () => {
  assert.equal(classifyAssistantIntent('Создай задачу.', 1), 'content');
  assert.equal(classifyAssistantIntent('Что ты умеешь?', 1), 'content');
});

test('F-15: запрос принудительного поиска 1..500 символов', () => {
  assert.equal(buildForcedSearchQuery('  привязанности  '), 'привязанности');
  const long = 'а'.repeat(700);
  assert.equal(buildForcedSearchQuery(long).length, 500);
});

test('F-15/ADR-025: внутренний алиас search-document → knowledge.search, allowlist 12 (8 прежних + 4 поисковых)', () => {
  assert.equal(ASSISTANT_TOOL_NAMES.length, 12);
  assert.equal(ASSISTANT_TOOL_NAMES.includes('search-document' as never), false);
  assert.equal(canonicalAssistantToolName('search-document'), 'knowledge.search');
  assert.equal(canonicalAssistantToolName('search_document'), 'knowledge.search');
  assert.equal(canonicalAssistantToolName('knowledge_search'), 'knowledge.search');
  assert.equal(canonicalAssistantToolName('knowledge.search'), 'knowledge.search');
  assert.equal(canonicalAssistantToolName('unknown.tool'), 'unknown.tool');

  const r = registry();
  assert.equal(r.isKnownTool('search-document'), true);
  assert.equal(r.isKnownTool('knowledge.search'), true);
  assert.equal(r.isKnownTool('select_idea'), false);
  const validated = r.validateArguments('search-document' as never, JSON.stringify({ query: 'привязанности' }));
  assert.equal(validated.ok, true);
  if (validated.ok) assert.equal(validated.args.top_k, 5);
  assert.equal(r.validateArguments('search-document' as never, JSON.stringify({ query: '' })).ok, false);
});

test('F-15: grounding-значения и явный fallback-текст', () => {
  assert.deepEqual([...ASSISTANT_GROUNDING_VALUES], ['documents', 'none']);
  assert.match(ASSISTANT_FALLBACK_MESSAGE, /В библиотеке не найдено/i);
  assert.match(ASSISTANT_FALLBACK_MESSAGE, /без опоры на документы/i);
});
