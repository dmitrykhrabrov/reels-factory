import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  createJob,
  createRuntime,
  hasDatabase,
  http,
  login,
  resetDatabase,
  TEST_AUTHOR,
  waitForJob,
} from '../support/harness';
import { sqlRows } from '../support/rag-fixtures';
import { SEED_MEDIA_RAG_TEMPLATE_IDS, SEED_TEMPLATE_IDS } from '../../src/seed/seed-data';

const skip = !hasDatabase;

test(
  'fix-21/MR-16: новый job по активной старой версии без storyboard_mode=llm_tools — 422; job/снимок/job.created не создаются; llm_tools проходит',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime();
    t.after(() => runtime.close());
    const app = runtime.app;
    const authorToken = await login(app, TEST_AUTHOR);

    const oldTemplate = SEED_TEMPLATE_IDS.quote_card;
    const rejected = await createJob(app, authorToken, oldTemplate, randomUUID());
    assert.equal(rejected.status, 422, JSON.stringify(rejected.body));
    assert.equal(rejected.body.error.code, 'TEMPLATE_STORYBOARD_MODE_UNSUPPORTED');
    assert.ok(rejected.body.error.message);
    assert.ok(rejected.body.error.trace_id);

    const jobs = await sqlRows<{ count: string }>('SELECT count(*) AS count FROM jobs');
    assert.equal(Number(jobs[0]!.count), 0, 'job и job-снимок не созданы');
    const createdEvents = await sqlRows<{ count: string }>(
      `SELECT count(*) AS count FROM job_events WHERE event = 'job.created'`,
    );
    assert.equal(Number(createdEvents[0]!.count), 0, 'событие job.created не записано');
    const outbox = await sqlRows<{ count: string }>('SELECT count(*) AS count FROM queue_outbox');
    assert.equal(Number(outbox[0]!.count), 0, 'outbox не создан');
    const artifacts = await sqlRows<{ count: string }>('SELECT count(*) AS count FROM job_artifacts');
    assert.equal(Number(artifacts[0]!.count), 0, 'backend-mapping не запускался');

    const oldCard = await http(app, { method: 'GET', url: `/v1/templates/${oldTemplate}`, token: authorToken });
    assert.equal(oldCard.status, 200);
    assert.equal(oldCard.body.status, 'active', 'старый шаблон не архивирован и не конвертирован');
    assert.equal(oldCard.body.storyboard_mode, undefined);

    const accepted = await createJob(app, authorToken, SEED_MEDIA_RAG_TEMPLATE_IDS.quote_card, randomUUID());
    assert.equal(accepted.status, 202, JSON.stringify(accepted.body));
    const job = await http(app, { method: 'GET', url: `/v1/jobs/${accepted.body.job_id}`, token: authorToken });
    assert.equal(job.status, 200);
    assert.equal(job.body.storyboard_engine, 'llm_tools');
  },
);

test(
  'fix-21/MR-16: llm_tools с неполной схемой — TEMPLATE_INVALID; archived — TEMPLATE_INCOMPATIBLE',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime();
    t.after(() => runtime.close());
    const app = runtime.app;
    const authorToken = await login(app, TEST_AUTHOR);

    await sqlRows(
      `UPDATE template_versions SET spec = spec - 'duration_range'
        WHERE template_id = $1 AND version = 'v1'`,
      [SEED_MEDIA_RAG_TEMPLATE_IDS.quote_card],
    );
    const incomplete = await createJob(app, authorToken, SEED_MEDIA_RAG_TEMPLATE_IDS.quote_card, randomUUID());
    assert.equal(incomplete.status, 422, JSON.stringify(incomplete.body));
    assert.equal(incomplete.body.error.code, 'TEMPLATE_INVALID');

    const archived = await createJob(app, authorToken, SEED_TEMPLATE_IDS.listicle, randomUUID());
    assert.equal(archived.status, 422, JSON.stringify(archived.body));
    assert.equal(archived.body.error.code, 'TEMPLATE_INCOMPATIBLE');

    const jobs = await sqlRows<{ count: string }>('SELECT count(*) AS count FROM jobs');
    assert.equal(Number(jobs[0]!.count), 0);
  },
);

test(
  'fix-21/MR-16/MR-18: confirm pending jobs.create/jobs.revise по версии без storyboard_mode — отказ; job не создан, parent не изменён',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime({ FAKE_ASSISTANT_MODE: 'read_then_write' });
    t.after(() => runtime.close());
    const app = runtime.app;
    const authorToken = await login(app, TEST_AUTHOR);

    const createChat = await http(app, {
      method: 'POST',
      url: '/v1/assistant/chat',
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: {
        message:
          'Найди шаблон «Цитата с подбором фото (LLM tool-поиск)» и создай задачу на тему «Почему люди боятся просить о помощи».',
      },
    });
    assert.equal(createChat.status, 200, JSON.stringify(createChat.body));
    const createPending = createChat.body.pending_actions[0];
    assert.ok(createPending, 'pending jobs.create создан');

    const parentCreated = await createJob(app, authorToken, SEED_MEDIA_RAG_TEMPLATE_IDS.quote_card, randomUUID());
    assert.equal(parentCreated.status, 202, JSON.stringify(parentCreated.body));
    const parentId = parentCreated.body.job_id as string;
    await waitForJob(app, authorToken, parentId, ['awaiting_selection', 'failed']);

    const reviseChat = await http(app, {
      method: 'POST',
      url: '/v1/assistant/chat',
      token: authorToken,
      headers: { 'idempotency-key': randomUUID() },
      payload: {
        message: `Измени тему задачи ${parentId} на «Новая тема версии» и создай новую версию.`,
      },
    });
    assert.equal(reviseChat.status, 200, JSON.stringify(reviseChat.body));
    const revisePending = reviseChat.body.pending_actions[0];
    assert.ok(revisePending, 'pending jobs.revise создан');

    // Версия шаблона становится «старой»: убираем storyboard_mode из снимка версии.
    await sqlRows(
      `UPDATE template_versions SET spec = spec - 'storyboard_mode'
        WHERE template_id = $1 AND version = 'v1'`,
      [SEED_MEDIA_RAG_TEMPLATE_IDS.quote_card],
    );

    const parentBefore = await http(app, { method: 'GET', url: `/v1/jobs/${parentId}`, token: authorToken });
    assert.equal(parentBefore.status, 200);

    const confirmCreate = await http(app, {
      method: 'POST',
      url: `/v1/assistant/confirmations/${createPending.id}`,
      token: authorToken,
      payload: { decision: 'confirm' },
    });
    assert.equal(confirmCreate.status, 409, JSON.stringify(confirmCreate.body));
    assert.equal(confirmCreate.body.error.code, 'PENDING_ACTION_FAILED');
    const createRows = await sqlRows<{ status: string; error_code: string }>(
      'SELECT status, error_code FROM assistant_pending_actions WHERE id = $1',
      [createPending.id],
    );
    assert.equal(createRows[0]!.status, 'failed');
    assert.equal(createRows[0]!.error_code, 'TEMPLATE_STORYBOARD_MODE_UNSUPPORTED');
    let jobs = await sqlRows<{ count: string }>('SELECT count(*) AS count FROM jobs');
    assert.equal(Number(jobs[0]!.count), 1, 'новый job по старому шаблону не создан');

    const confirmRevise = await http(app, {
      method: 'POST',
      url: `/v1/assistant/confirmations/${revisePending.id}`,
      token: authorToken,
      payload: { decision: 'confirm' },
    });
    assert.equal(confirmRevise.status, 409, JSON.stringify(confirmRevise.body));
    assert.equal(confirmRevise.body.error.code, 'PENDING_ACTION_FAILED');
    const reviseRows = await sqlRows<{ status: string; error_code: string }>(
      'SELECT status, error_code FROM assistant_pending_actions WHERE id = $1',
      [revisePending.id],
    );
    assert.equal(reviseRows[0]!.status, 'failed');
    assert.equal(reviseRows[0]!.error_code, 'TEMPLATE_STORYBOARD_MODE_UNSUPPORTED');
    jobs = await sqlRows<{ count: string }>('SELECT count(*) AS count FROM jobs');
    assert.equal(Number(jobs[0]!.count), 1, 'jobs.revise не создал новый job');

    const parentAfter = await http(app, { method: 'GET', url: `/v1/jobs/${parentId}`, token: authorToken });
    assert.deepEqual(parentAfter.body, parentBefore.body, 'parent не изменён');
    const createdEvents = await sqlRows<{ count: string }>(
      `SELECT count(*) AS count FROM job_events WHERE event = 'job.created'`,
    );
    assert.equal(Number(createdEvents[0]!.count), 1, 'job.created только у parent');
  },
);
