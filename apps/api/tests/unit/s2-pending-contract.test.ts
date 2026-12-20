import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ASSISTANT_MAX_STEPS,
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
  DEFAULT_PENDING_ACTION_TTL_SEC,
  DEFAULT_RAG_CHUNK_OVERLAP_CHARS,
  DEFAULT_RAG_CHUNK_SIZE_CHARS,
  DEFAULT_RAG_MIN_SCORE,
  FIXED_EMBEDDING_DIMENSIONS,
  HARD_ASSISTANT_MAX_STEPS,
} from '@reels/config';
import {
  ASSISTANT_TOOL_NAMES,
  FORBIDDEN_TOOL_ARG_FIELDS,
  PENDING_ACTION_STATUSES,
  PENDING_ACTION_TRANSITIONS,
  type PendingActionStatus,
} from '@reels/contracts';
import { BudgetExceededError, BudgetService } from '../../src/ai/budget.service';

test('pending state machine: только pending → confirmed|cancelled|expired|failed', () => {
  assert.deepEqual([...PENDING_ACTION_STATUSES], ['pending', 'confirmed', 'cancelled', 'expired', 'failed']);
  assert.deepEqual([...PENDING_ACTION_TRANSITIONS.pending], ['confirmed', 'cancelled', 'expired', 'failed']);
  for (const final of ['confirmed', 'cancelled', 'expired', 'failed'] as PendingActionStatus[]) {
    assert.deepEqual([...PENDING_ACTION_TRANSITIONS[final]], []);
  }
  for (const status of PENDING_ACTION_STATUSES) {
    assert.ok(!PENDING_ACTION_TRANSITIONS[status].includes('pending'), `${status} не может вернуться в pending`);
  }
});

test('контракт TZ: TTL 600, лимит шагов 5; S2-amendment 2026-12-18: e5-base/768 (не OpenAI 1536), chunking 1200/200, min score 0.20', () => {
  assert.equal(DEFAULT_PENDING_ACTION_TTL_SEC, 600);
  assert.equal(DEFAULT_ASSISTANT_MAX_STEPS, 5);
  assert.equal(HARD_ASSISTANT_MAX_STEPS, 5);
  // S2-amendment 2026-12-18: production embeddings — локальная ONNX e5-base/768.
  assert.equal(DEFAULT_EMBEDDING_DIMENSIONS, 768);
  assert.equal(FIXED_EMBEDDING_DIMENSIONS, 768);
  assert.equal(DEFAULT_EMBEDDING_MODEL, 'intfloat/multilingual-e5-base');
  assert.equal(DEFAULT_RAG_CHUNK_SIZE_CHARS, 1200);
  assert.equal(DEFAULT_RAG_CHUNK_OVERLAP_CHARS, 200);
  assert.equal(DEFAULT_RAG_MIN_SCORE, 0.2);
});

test('allowlist (ADR-025): 12 tools (8 прежних + 4 read-only поисковых) и запрещённые поля из TZ §2.1', () => {
  assert.equal(ASSISTANT_TOOL_NAMES.length, 12);
  assert.deepEqual(
    [...ASSISTANT_TOOL_NAMES].sort(),
    [
      'jobs.count',
      'jobs.create',
      'jobs.get',
      'jobs.revise',
      'knowledge.search',
      'search_music',
      'search_photo_images',
      'search_photo_memes',
      'search_video_memes',
      'templates.count',
      'templates.filter',
      'templates.find',
    ].sort(),
  );
  assert.deepEqual(
    [...FORBIDDEN_TOOL_ARG_FIELDS].sort(),
    ['cost', 'model', 'profile_id', 'role', 'status', 'system_prompt', 'user_id'].sort(),
  );
});

test('turn-бюджет проверяется до вызова: при исчерпании — BudgetExceededError', () => {
  const service = new BudgetService({} as never, { get: () => ({}) } as never);
  assert.doesNotThrow(() => service.assertTurnBudget(0.05, 0.1));
  assert.throws(() => service.assertTurnBudget(0.1, 0.1), BudgetExceededError);
  assert.throws(() => service.assertTurnBudget(0, 0), BudgetExceededError);
});
