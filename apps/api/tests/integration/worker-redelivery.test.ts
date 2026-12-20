import test from 'node:test';
import assert from 'node:assert/strict';
import { JobPipelineService } from '../../src/jobs/job.pipeline';
import {
  completeScriptFlow,
  createLegacyJob,
  createRuntime,
  hasDatabase,
  http,
  login,
  resetDatabase,
  TEST_AUTHOR,
  TEST_OWNER,
  waitForJob,
} from '../support/harness';
import { SEED_TEMPLATE_IDS } from '../../src/seed/seed-data';

const skip = !hasDatabase;

/**
 * Обязательный worker-redelivery (TZ §8.5): дважды запускаем обработчик одной
 * пары job_id + stage. Второй вызов не создаёт идеи/артефакты/стадии, не
 * вызывает AI и не увеличивает стоимость; job не остаётся в processing.
 */
test('worker-redelivery: повторная доставка idea/select идемпотентна', { skip }, async (t) => {
  await resetDatabase();
  const runtime = await createRuntime();
  t.after(() => runtime.close());
  const app = runtime.app;
  const pipeline = runtime.workerApp.get(JobPipelineService);
  const authorToken = await login(app, TEST_AUTHOR);
  const ownerToken = await login(app, TEST_OWNER);
  const templateId = SEED_TEMPLATE_IDS.quote_card;

  const created = await createLegacyJob(app, authorToken, templateId, 'redelivery-create');
  assert.equal(created.status, 202);
  const jobId = created.body.job_id as string;
  const traceId = created.body.trace_id as string;

  const awaiting = await waitForJob(app, authorToken, jobId, ['awaiting_selection', 'failed']);
  assert.equal(awaiting.status, 'awaiting_selection');

  const eventsBefore = await http(app, { method: 'GET', url: `/v1/jobs/${jobId}/events`, token: ownerToken });
  const ideaCountBefore = awaiting.ideas.length;
  const aiRequestsBefore = eventsBefore.body.items.filter((e: any) => e.event === 'ai.request').length;
  const aiResponsesBefore = eventsBefore.body.items.filter((e: any) => e.event === 'ai.response').length;
  const costBefore = awaiting.usage.cost_usd as number;
  const ideaEventsBefore = eventsBefore.body.items.filter((e: any) => e.event === 'idea.selected').length;

  // Двойная доставка idea: валидные идеи уже сохранены.
  await pipeline.processQueueMessage({ jobId, traceId, stage: 'idea' });
  await pipeline.processQueueMessage({ jobId, traceId, stage: 'idea' });

  const afterIdeaRedelivery = await http(app, { method: 'GET', url: `/v1/jobs/${jobId}`, token: authorToken });
  assert.equal(afterIdeaRedelivery.body.status, 'awaiting_selection');
  assert.equal(afterIdeaRedelivery.body.ideas.length, ideaCountBefore);
  assert.equal(afterIdeaRedelivery.body.usage.cost_usd, costBefore);
  const eventsAfterIdea = await http(app, { method: 'GET', url: `/v1/jobs/${jobId}/events`, token: ownerToken });
  assert.equal(eventsAfterIdea.body.items.filter((e: any) => e.event === 'ai.request').length, aiRequestsBefore);
  assert.equal(eventsAfterIdea.body.items.filter((e: any) => e.event === 'ai.response').length, aiResponsesBefore);
  assert.equal(eventsAfterIdea.body.items.filter((e: any) => e.event === 'idea.selected').length, ideaEventsBefore);

  // Выбор идеи и успешное завершение.
  const ideaId = awaiting.ideas[0].idea_id as string;
  const select = await http(app, {
    method: 'POST',
    url: `/v1/jobs/${jobId}/select-idea`,
    token: authorToken,
    headers: { 'idempotency-key': 'redelivery-select' },
    payload: { idea_id: ideaId },
  });
  assert.equal(select.status, 202);
  // F-08: после выбора идеи worker отдаёт 2 slot-ready-варианта (awaiting_script);
  // выбираем вариант и только затем завершается storyboard backend mapping.
  const finalJob = await completeScriptFlow(app, authorToken, jobId);
  assert.equal(finalJob.status, 'succeeded');
  const eventsAfterSuccess = await http(app, { method: 'GET', url: `/v1/jobs/${jobId}/events`, token: ownerToken });
  const aiRequestsAfterSuccess = eventsAfterSuccess.body.items.filter((e: any) => e.event === 'ai.request').length;
  const aiResponsesAfterSuccess = eventsAfterSuccess.body.items.filter((e: any) => e.event === 'ai.response').length;
  const costAfterSuccess = finalJob.usage.cost_usd as number;
  const scriptBefore = JSON.stringify(finalJob.script);
  const storyboardBefore = JSON.stringify(finalJob.storyboard);

  // Двойная доставка select: валидные артефакты уже сохранены.
  await pipeline.processQueueMessage({ jobId, traceId, stage: 'select' });
  await pipeline.processQueueMessage({ jobId, traceId, stage: 'select' });

  const afterSelectRedelivery = await http(app, { method: 'GET', url: `/v1/jobs/${jobId}`, token: authorToken });
  assert.equal(afterSelectRedelivery.body.status, 'succeeded');
  assert.equal(JSON.stringify(afterSelectRedelivery.body.script), scriptBefore);
  assert.equal(JSON.stringify(afterSelectRedelivery.body.storyboard), storyboardBefore);
  assert.equal(afterSelectRedelivery.body.usage.cost_usd, costAfterSuccess);
  const eventsAfterSelectRedelivery = await http(app, { method: 'GET', url: `/v1/jobs/${jobId}/events`, token: ownerToken });
  assert.equal(
    eventsAfterSelectRedelivery.body.items.filter((e: any) => e.event === 'ai.request').length,
    aiRequestsAfterSuccess,
  );
  assert.equal(
    eventsAfterSelectRedelivery.body.items.filter((e: any) => e.event === 'ai.response').length,
    aiResponsesAfterSuccess,
  );
  assert.equal(
    eventsAfterSelectRedelivery.body.items.filter((e: any) => e.event === 'job.succeeded').length,
    1,
  );
  const jobs = await http(app, { method: 'GET', url: '/v1/jobs', token: authorToken });
  assert.equal(jobs.body.items.length, 1);
});
