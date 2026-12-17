import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('contract-drift: OpenAPI 3.1 и generated client содержат S1+S2 endpoints/поля', () => {
  const root = path.resolve(process.cwd(), '../..');
  const specPath = path.join(root, 'packages/contracts/openapi.json');
  const clientPath = path.join(root, 'packages/api-client/src/types.gen.ts');
  const spec = JSON.parse(fs.readFileSync(specPath, 'utf8')) as {
    openapi: string;
    info: { version: string };
    paths: Record<string, Record<string, unknown>>;
    components: { schemas: Record<string, any> };
  };
  const client = fs.readFileSync(clientPath, 'utf8');
  assert.ok(spec.openapi.startsWith('3.1'));

  const s1Paths = [
    '/v1/auth/login',
    '/v1/me',
    '/v1/profile',
    '/v1/templates',
    '/v1/jobs',
    '/v1/jobs/{id}',
    '/v1/jobs/{id}/select-idea',
    '/v1/jobs/{id}/events',
    '/v1/admin/metrics',
    '/health/live',
    '/health/ready',
  ];
  for (const p of s1Paths) assert.ok(spec.paths[p], `S1 path ${p} сохранён`);

  const s2Paths: Record<string, string[]> = {
    '/v1/assistant/chat': ['post'],
    '/v1/assistant/confirmations/{id}': ['post'],
    '/v1/assistant/threads': ['get'],
    '/v1/assistant/threads/{id}': ['get'],
    '/v1/knowledge/documents': ['get', 'post'],
    '/v1/knowledge/documents/{id}': ['get', 'patch', 'delete'],
    '/v1/knowledge/documents/{id}/versions': ['post'],
    '/v1/knowledge/documents/{id}/file': ['get'],
    '/v1/knowledge/documents/{id}/reindex': ['post'],
    '/v1/knowledge/reindex': ['post'],
    '/v1/knowledge/chat': ['post'],
    '/v1/knowledge/chat/threads': ['get'],
    '/v1/knowledge/chat/threads/{id}': ['get'],
  };
  for (const [p, methods] of Object.entries(s2Paths)) {
    assert.ok(spec.paths[p], `S2 path ${p} в OpenAPI`);
    for (const method of methods) {
      assert.ok(spec.paths[p]![method], `${method.toUpperCase()} ${p} в OpenAPI`);
      assert.ok(client.includes(p), `generated client содержит ${p}`);
    }
  }

  const jobSchema = spec.components.schemas.JobResponseDto;
  assert.ok(jobSchema?.properties?.parent_job_id, 'JobResponseDto.parent_job_id аддитивен');
  const metricsSchema = spec.components.schemas.MetricsResponseDto;
  assert.ok(metricsSchema?.properties?.assistant && metricsSchema?.properties?.rag, 'метрики S2 аддитивны');
  assert.ok(spec.components.schemas.AssistantChatResponseDto);
  assert.ok(spec.components.schemas.ThreadListResponseDto);
  assert.ok(spec.components.schemas.ThreadSummaryDto);
  assert.ok(spec.components.schemas.RagChatResponseDto);
  assert.ok(spec.components.schemas.PendingActionConfirmResponseDto);
  assert.ok(spec.components.schemas.RagDocumentDto);
  assert.ok(spec.components.schemas.ErrorEnvelopeDto);
  assert.ok(client.includes('AssistantChatResponseDto'));
});
