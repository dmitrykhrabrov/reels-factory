import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASSISTANT_TOOL_NAMES,
  ASSISTANT_WRITE_TOOL_NAMES,
  FORBIDDEN_TOOL_ARG_FIELDS,
  isAssistantWriteTool,
  type AssistantToolName,
} from '@reels/contracts';
import { ToolRegistry } from '../../src/assistant/tool-registry.service';

function registry(): ToolRegistry {
  return new ToolRegistry({} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
}

const UUID = '11111111-1111-4111-8111-111111111111';

const BASE_ARGS: Record<AssistantToolName, Record<string, unknown>> = {
  'templates.find': { query: 'психология' },
  'templates.filter': { category: 'quote' },
  'templates.count': { category: 'quote' },
  'jobs.count': {},
  'jobs.get': { job_id: UUID },
  'knowledge.search': { query: 'привязанность' },
  'jobs.create': { template_id: UUID, topic: 'Тема' },
  'jobs.revise': { parent_job_id: UUID, topic: 'Новая тема' },
  search_music: { query: 'спокойная музыка' },
  search_video_memes: { query: 'прокрастинация' },
  search_photo_memes: { query: 'работа' },
  search_photo_images: { query: 'office' },
};

test('ToolRegistry (ADR-025): allowlist 12 tools (8 прежних + 4 read-only), write только jobs.create/jobs.revise', () => {
  const r = registry();
  assert.equal(ASSISTANT_TOOL_NAMES.length, 12);
  assert.deepEqual([...r.toolNames()], [...ASSISTANT_TOOL_NAMES]);
  assert.deepEqual([...ASSISTANT_WRITE_TOOL_NAMES], ['jobs.create', 'jobs.revise']);
  assert.equal(isAssistantWriteTool('jobs.create'), true);
  assert.equal(isAssistantWriteTool('jobs.revise'), true);
  assert.equal(isAssistantWriteTool('jobs.get'), false);
  assert.equal(isAssistantWriteTool('select_idea'), false);
  assert.equal(r.isKnownTool('select_idea'), false);
  assert.equal(r.definitions().length, 12);
  for (const def of r.definitions()) {
    assert.ok(ASSISTANT_TOOL_NAMES.includes(def.name as AssistantToolName));
    assert.equal(def.parameters.additionalProperties, false, `${def.name}: additionalProperties:false`);
  }
});

test('ToolRegistry: схемы требуют обязательные поля и уважают лимиты', () => {
  const r = registry();
  assert.equal(r.validateArguments('templates.find', '{}').ok, false);
  assert.equal(r.validateArguments('templates.find', JSON.stringify({ query: 'x', limit: 6 })).ok, false);
  assert.equal(r.validateArguments('templates.find', JSON.stringify({ query: 'x', limit: 0 })).ok, false);
  assert.equal(r.validateArguments('templates.filter', '{}').ok, false);
  assert.equal(r.validateArguments('templates.filter', JSON.stringify({ category: 'a', limit: 21 })).ok, false);
  assert.equal(r.validateArguments('templates.filter', JSON.stringify({ duration_min_sec: 10, duration_max_sec: 5 })).ok, false);
  assert.equal(r.validateArguments('templates.count', '{}').ok, false);
  assert.equal(r.validateArguments('jobs.get', '{}').ok, false);
  assert.equal(r.validateArguments('knowledge.search', JSON.stringify({ query: 'x', top_k: 11 })).ok, false);
  assert.equal(r.validateArguments('knowledge.search', JSON.stringify({ query: 'x', document_ids: ['not-uuid'] })).ok, false);
  assert.equal(r.validateArguments('jobs.count', JSON.stringify({ created_from: 'not-date' })).ok, false);
  assert.equal(r.validateArguments('jobs.count', JSON.stringify({ status: 'unknown' })).ok, false);
  assert.equal(r.validateArguments('jobs.create', JSON.stringify({ template_id: UUID, topic: '   ' })).ok, false);
  assert.equal(r.validateArguments('jobs.revise', JSON.stringify({ parent_job_id: UUID })).ok, false);
  assert.equal(r.validateArguments('jobs.revise', JSON.stringify({ parent_job_id: UUID, own_text: '' })).ok, true);
});

test('ToolRegistry: profile_id/user_id/role/status/cost/model/system_prompt запрещены в аргументах', () => {
  const r = registry();
  for (const field of FORBIDDEN_TOOL_ARG_FIELDS) {
    for (const name of ASSISTANT_TOOL_NAMES) {
      const args = { ...BASE_ARGS[name], [field]: 'x' };
      const result = r.validateArguments(name, JSON.stringify(args));
      assert.equal(result.ok, false, `${name} с полем ${field} должен быть отклонён`);
    }
  }
});

test('ToolRegistry: неизвестное поле отклоняется (additionalProperties:false)', () => {
  const r = registry();
  for (const name of ASSISTANT_TOOL_NAMES) {
    const args = { ...BASE_ARGS[name], unexpected: 1 };
    const result = r.validateArguments(name, JSON.stringify(args));
    assert.equal(result.ok, false, `${name}: лишнее поле должно быть отклонено`);
  }
  const notObject = r.validateArguments('jobs.get', JSON.stringify([{ job_id: UUID }]));
  assert.equal(notObject.ok, false);
  const badJson = r.validateArguments('jobs.get', '{"job_id":');
  assert.equal(badJson.ok, false);
});

test('ToolRegistry: валидные аргументы проходят, defaults применяются (limit/top_k)', () => {
  const r = registry();
  for (const name of ASSISTANT_TOOL_NAMES) {
    const result = r.validateArguments(name, JSON.stringify(BASE_ARGS[name]));
    assert.equal(result.ok, true, `${name}: базовые аргументы должны быть валидны: ${JSON.stringify(result)}`);
  }
  const find = r.validateArguments('templates.find', JSON.stringify({ query: 'x' }));
  assert.equal(find.ok, true);
  if (find.ok) assert.equal(find.args.limit, 3);
  const search = r.validateArguments('knowledge.search', JSON.stringify({ query: 'x' }));
  assert.equal(search.ok, true);
  if (search.ok) assert.equal(search.args.top_k, 5);
});
