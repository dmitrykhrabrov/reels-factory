import test from 'node:test';
import assert from 'node:assert/strict';
import Ajv2020 from 'ajv/dist/2020';
import {
  ASSISTANT_NOT_FOUND_ANSWER,
  ASSISTANT_REPLY_SCHEMA,
  ASSISTANT_TOOL_ERROR_ANSWER,
  RAG_ANSWER_SCHEMA,
  type AssistantReplyV1,
  type Citation,
  type RagAnswerV1,
  type SearchResult,
} from '@reels/contracts';
import { finalizeAssistantReply, finalizeRagAnswer } from '../../src/rag/citations';

const CHUNK_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CHUNK_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function citation(id: string): Citation {
  return {
    document_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    document_title: 'Документ',
    document_version: '1',
    chunk_id: id,
    page: 1,
    char_start: 0,
    char_end: 10,
    text: 'фрагмент',
    score: 0.9,
  };
}

function allowed(): Map<string, SearchResult> {
  return new Map([
    [CHUNK_A, citation(CHUNK_A)],
    [CHUNK_B, citation(CHUNK_B)],
  ]);
}

function raw(overrides: Partial<AssistantReplyV1> = {}): AssistantReplyV1 {
  return {
    answer: 'Фактический ответ по документу',
    needs_clarification: false,
    citation_chunk_ids: [CHUNK_A],
    no_answer_reason: null,
    ...overrides,
  };
}

test('assistant.reply.v1: строгая схема (additionalProperties:false, лимит 10 цитат)', () => {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validate = ajv.compile(ASSISTANT_REPLY_SCHEMA as object);
  assert.equal(validate(raw()), true);
  assert.equal(validate({ ...raw(), extra: 1 }), false);
  assert.equal(validate({ ...raw(), citation_chunk_ids: [] }), true);
  assert.equal(validate({ ...raw(), citation_chunk_ids: Array(11).fill(CHUNK_A) }), false);
  assert.equal(validate({ ...raw(), answer: '' }), false);
  assert.equal(validate({ ...raw(), needs_clarification: 'no' }), false);
  assert.equal(validate({ ...raw(), no_answer_reason: 'other' }), false);
});

test('rag.answer.v1: строгая схема', () => {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validate = ajv.compile(RAG_ANSWER_SCHEMA as object);
  const good: RagAnswerV1 = { found: true, answer: 'Ответ', citation_chunk_ids: [CHUNK_A] };
  assert.equal(validate(good), true);
  assert.equal(validate({ ...good, extra: 1 }), false);
  assert.equal(validate({ ...good, found: 'yes' }), false);
  assert.equal(validate({ ...good, citation_chunk_ids: Array(11).fill(CHUNK_A) }), false);
});

test('RAG-ответ: валидные цитаты сохраняются, невалидные отбрасываются', () => {
  const result = finalizeAssistantReply(
    raw({ citation_chunk_ids: [CHUNK_A, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'] }),
    {
      knowledgeSearchSucceeded: true,
      knowledgeSearchFound: true,
      allowedChunks: allowed(),
      hadToolError: false,
      successfulTools: 1,
      pendingCreated: 0,
    },
  );
  assert.equal(result.answer, 'Фактический ответ по документу');
  assert.deepEqual(result.citations.map((c) => c.chunk_id), [CHUNK_A, CHUNK_B].slice(0, 2));
  assert.deepEqual(result.invalidCitationIds, ['cccccccc-cccc-4ccc-8ccc-cccccccccccc']);
  assert.equal(result.no_answer_reason, null);
});

test('RAG-ответ с валидной цитатой при отказе другого инструмента: ответ/цитаты сохранены, reason=tool_error', () => {
  const result = finalizeAssistantReply(raw(), {
    knowledgeSearchSucceeded: true,
    knowledgeSearchFound: true,
    allowedChunks: allowed(),
    hadToolError: true,
    successfulTools: 2,
    pendingCreated: 0,
  });
  assert.equal(result.answer, 'Фактический ответ по документу');
  assert.equal(result.citations.length, 1);
  assert.equal(result.no_answer_reason, 'tool_error');
});

test('RAG-ответ без валидной цитаты заменяется на «не найдено»', () => {
  const result = finalizeAssistantReply(
    raw({ citation_chunk_ids: ['cccccccc-cccc-4ccc-8ccc-cccccccccccc'] }),
    {
      knowledgeSearchSucceeded: true,
      knowledgeSearchFound: true,
      allowedChunks: allowed(),
      hadToolError: false,
      successfulTools: 1,
      pendingCreated: 0,
    },
  );
  assert.equal(result.answer, ASSISTANT_NOT_FOUND_ANSWER);
  assert.equal(result.no_answer_reason, 'not_found');
  assert.deepEqual(result.citations, []);
});

test('RAG-ответ при knowledge.search found:false — «не найдено», без выдумки', () => {
  const result = finalizeAssistantReply(raw({ citation_chunk_ids: [] }), {
    knowledgeSearchSucceeded: true,
    knowledgeSearchFound: false,
    allowedChunks: new Map(),
    hadToolError: false,
    successfulTools: 1,
    pendingCreated: 0,
  });
  assert.equal(result.answer, ASSISTANT_NOT_FOUND_ANSWER);
  assert.equal(result.no_answer_reason, 'not_found');
  assert.deepEqual(result.citations, []);
});

test('tool-ответ без knowledge.search сохраняет число/список и не заменяется на not_found', () => {
  const result = finalizeAssistantReply(
    raw({ answer: 'Подходящих шаблонов: 3', citation_chunk_ids: [], no_answer_reason: null }),
    {
      knowledgeSearchSucceeded: false,
      knowledgeSearchFound: false,
      allowedChunks: new Map(),
      hadToolError: false,
      successfulTools: 2,
      pendingCreated: 0,
    },
  );
  assert.equal(result.answer, 'Подходящих шаблонов: 3');
  assert.equal(result.no_answer_reason, null);
  assert.deepEqual(result.citations, []);
});

test('tool-ответ: выдуманные citation_chunk_ids отбрасываются, но ответ не переписывается', () => {
  const result = finalizeAssistantReply(
    raw({ answer: 'Статус задачи: awaiting_selection', citation_chunk_ids: [CHUNK_A] }),
    {
      knowledgeSearchSucceeded: false,
      knowledgeSearchFound: false,
      allowedChunks: new Map(),
      hadToolError: false,
      successfulTools: 1,
      pendingCreated: 0,
    },
  );
  assert.equal(result.answer, 'Статус задачи: awaiting_selection');
  assert.equal(result.no_answer_reason, null);
  assert.deepEqual(result.citations, []);
  assert.deepEqual(result.invalidCitationIds, [CHUNK_A]);
});

test('отказ инструмента: tool_error и стандартное сообщение без выдуманных сущностей', () => {
  const result = finalizeAssistantReply(
    raw({ answer: 'Выдуманное число 42', citation_chunk_ids: [] }),
    {
      knowledgeSearchSucceeded: false,
      knowledgeSearchFound: false,
      allowedChunks: new Map(),
      hadToolError: true,
      successfulTools: 0,
      pendingCreated: 0,
    },
  );
  assert.equal(result.answer, ASSISTANT_TOOL_ERROR_ANSWER);
  assert.equal(result.no_answer_reason, 'tool_error');
});

test('отказ одного инструмента при успешном другом: ответ сохраняется, reason=tool_error', () => {
  const result = finalizeAssistantReply(
    raw({ answer: 'Часть данных получена', citation_chunk_ids: [] }),
    {
      knowledgeSearchSucceeded: false,
      knowledgeSearchFound: false,
      allowedChunks: new Map(),
      hadToolError: true,
      successfulTools: 1,
      pendingCreated: 0,
    },
  );
  assert.equal(result.answer, 'Часть данных получена');
  assert.equal(result.no_answer_reason, 'tool_error');
});

test('tool-ответ не подменяет no_answer_reason=not_found на not_found', () => {
  const result = finalizeAssistantReply(raw({ answer: 'Число: 2', citation_chunk_ids: [], no_answer_reason: 'not_found' }), {
    knowledgeSearchSucceeded: false,
    knowledgeSearchFound: false,
    allowedChunks: new Map(),
    hadToolError: false,
    successfulTools: 1,
    pendingCreated: 0,
  });
  assert.equal(result.answer, 'Число: 2');
  assert.notEqual(result.no_answer_reason, 'not_found');
  assert.equal(result.no_answer_reason, null);
});

test('RAG-чат: валидная цитата → found=true; невалидная/без цитат → found=false', () => {
  const valid = finalizeRagAnswer(
    { found: true, answer: 'Ответ по документу', citation_chunk_ids: [CHUNK_A] },
    allowed(),
    true,
  );
  assert.equal(valid.found, true);
  assert.equal(valid.citations.length, 1);

  const invalid = finalizeRagAnswer(
    { found: true, answer: 'Ответ', citation_chunk_ids: ['cccccccc-cccc-4ccc-8ccc-cccccccccccc'] },
    allowed(),
    true,
  );
  assert.equal(invalid.found, false);
  assert.equal(invalid.answer, ASSISTANT_NOT_FOUND_ANSWER);
  assert.deepEqual(invalid.citations, []);

  const emptySearch = finalizeRagAnswer(
    { found: true, answer: 'Ответ', citation_chunk_ids: [CHUNK_A] },
    allowed(),
    false,
  );
  assert.equal(emptySearch.found, false);
  assert.equal(emptySearch.answer, ASSISTANT_NOT_FOUND_ANSWER);
});
