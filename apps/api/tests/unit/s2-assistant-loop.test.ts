import test from 'node:test';
import assert from 'node:assert/strict';
import type { JobSettings } from '@reels/contracts';
import type { JobRow } from '../../src/database/schema';
import { evaluateToolBatch } from '../../src/assistant/loop-guards';
import { revisePlan } from '../../src/assistant/assistant-pending.service';
import { ToolExecutionError } from '../../src/assistant/tool-errors';

test('лимит пачки вызовов: несколько write или второй write на turn — ASSISTANT_WRITE_LIMIT', () => {
  assert.deepEqual(evaluateToolBatch(['jobs.create', 'jobs.revise'], 0, 5, 0), {
    ok: false,
    code: 'ASSISTANT_WRITE_LIMIT',
  });
  assert.deepEqual(evaluateToolBatch(['jobs.create'], 0, 5, 1), {
    ok: false,
    code: 'ASSISTANT_WRITE_LIMIT',
  });
  // Повторный write после неудачного write-вызова тоже запрещён (лимит write на turn).
  assert.deepEqual(evaluateToolBatch(['jobs.revise'], 1, 5, 1), {
    ok: false,
    code: 'ASSISTANT_WRITE_LIMIT',
  });
  assert.deepEqual(evaluateToolBatch(['templates.find', 'jobs.create'], 0, 5, 0), { ok: true, writeCalls: 1 });
  assert.deepEqual(evaluateToolBatch(['templates.find', 'templates.count'], 2, 5, 0), { ok: true, writeCalls: 0 });
});

test('лимит шагов: превышение 5 шагов — ASSISTANT_LOOP_LIMIT, ни один вызов не выполняется', () => {
  assert.deepEqual(evaluateToolBatch(['templates.find'], 5, 5, 0), { ok: false, code: 'ASSISTANT_LOOP_LIMIT' });
  assert.deepEqual(
    evaluateToolBatch(['templates.find', 'templates.filter'], 4, 5, 0),
    { ok: false, code: 'ASSISTANT_LOOP_LIMIT' },
  );
  assert.deepEqual(evaluateToolBatch(['templates.find'], 4, 5, 0), { ok: true, writeCalls: 0 });
});

const settings: JobSettings = {
  temperature: 0.7,
  tone: 2,
  humor: 2,
  harshness: 2,
  seriousness: 3,
  formality: 2,
  length: 'medium',
};

function parentJob(overrides: Partial<JobRow> = {}): JobRow {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    profileId: '22222222-2222-4222-8222-222222222222',
    templateId: '33333333-3333-4333-8333-333333333333',
    templateVersion: 'v2',
    createdBy: '44444444-4444-4444-8444-444444444444',
    parentJobId: null,
    traceId: '55555555-5555-4555-8555-555555555555',
    idempotencyKey: 'key',
    requestHash: 'hash',
    input: { topic: 'Тема', audience: null, link: null, own_text: null },
    settings,
    promptVersions: [],
    model: 'fake-llm',
    status: 'awaiting_selection',
    errorCode: null,
    errorMessage: null,
    errorDetails: null,
    promptTokens: 0,
    completionTokens: 0,
    costUsd: 0,
    queuedAt: new Date(),
    awaitingSelectionAt: new Date(),
    startedAt: null,
    finishedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as JobRow;
}

test('jobs.revise: без реальных изменений — NO_CHANGES, pending не создаётся', () => {
  assert.throws(
    () => revisePlan(parentJob(), { parent_job_id: parentJob().id, topic: 'Тема' }),
    (error: unknown) => error instanceof ToolExecutionError && error.code === 'NO_CHANGES',
  );
  assert.throws(
    () => revisePlan(parentJob(), { parent_job_id: parentJob().id, settings }),
    (error: unknown) => error instanceof ToolExecutionError && error.code === 'NO_CHANGES',
  );
});

test('jobs.revise: diff было/станет, settings мержится с родителем, own_text="" очищает поле', () => {
  const plan = revisePlan(parentJob(), {
    parent_job_id: parentJob().id,
    topic: 'Новая тема',
    own_text: '',
    settings: { tone: 4 },
  });
  assert.equal(plan.dto.topic, 'Новая тема');
  assert.equal(plan.dto.own_text, '');
  assert.equal(plan.dto.settings?.tone, 4);
  assert.equal(plan.dto.settings?.length, 'medium');
  const fields = plan.changes.map((change) => change.field);
  assert.ok(fields.includes('topic'));
  assert.ok(fields.includes('own_text'));
  assert.ok(fields.includes('settings'));
  const ownChange = plan.changes.find((change) => change.field === 'own_text');
  assert.equal(ownChange?.before, null);
  assert.equal(ownChange?.after, '');
});
