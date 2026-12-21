import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { USER_ROLES } from '@reels/contracts';

test('contract-drift: OpenAPI 3.1 и generated client содержат S1+S2+S3 endpoints/поля', () => {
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
    '/v1/assistant/attachments': ['post'],
    '/v1/knowledge/documents': ['get', 'post'],
    '/v1/knowledge/documents/{id}': ['get', 'patch', 'delete'],
    '/v1/knowledge/documents/{id}/versions': ['post'],
    '/v1/knowledge/documents/{id}/file': ['get'],
    '/v1/knowledge/documents/{id}/reindex': ['post'],
    '/v1/knowledge/reindex': ['post'],
  };
  for (const [p, methods] of Object.entries(s2Paths)) {
    assert.ok(spec.paths[p], `S2 path ${p} в OpenAPI`);
    for (const method of methods) {
      assert.ok(spec.paths[p]![method], `${method.toUpperCase()} ${p} в OpenAPI`);
      assert.ok(client.includes(p), `generated client содержит ${p}`);
    }
  }

  const s3Paths: Record<string, string[]> = {
    '/v1/templates': ['get', 'post'],
    '/v1/templates/{id}': ['get', 'patch'],
    '/v1/templates/{id}/versions': ['get', 'post'],
    '/v1/music-tracks': ['get', 'post'],
    '/v1/music-tracks/{id}': ['get', 'patch', 'delete'],
    '/v1/music-tracks/{id}/file': ['get'],
    '/v1/jobs/{id}/render': ['post'],
    '/v1/jobs/{id}/drafts': ['get'],
    '/v1/drafts/{id}': ['get'],
    '/v1/drafts/{id}/versions': ['post'],
    '/v1/drafts/{id}/versions/{version}': ['get'],
    '/v1/drafts/{id}/versions/{version}/preview': ['get'],
    '/v1/drafts/{id}/versions/{version}/export': ['post'],
    '/v1/review/queue': ['get'],
    '/v1/review/{draftVersionId}/decision': ['post'],
    '/v1/exports/{id}/file': ['get'],
    '/v1/monitoring/summary': ['get'],
    '/v1/monitoring/top': ['get'],
    '/v1/monitoring/requests': ['get'],
    '/v1/monitoring/requests/{id}': ['get'],
    '/v1/monitoring/tool-calls': ['get'],
    '/v1/monitoring/timeseries': ['get'],
    '/v1/monitoring/budget': ['get'],
    '/v1/monitoring/alerts': ['get'],
    '/v1/monitoring/reports': ['get', 'post'],
    '/v1/monitoring/ask': ['post'],
  };
  for (const [p, methods] of Object.entries(s3Paths)) {
    assert.ok(spec.paths[p], `S3 path ${p} в OpenAPI`);
    for (const method of methods) {
      assert.ok(spec.paths[p]![method], `${method.toUpperCase()} ${p} в OpenAPI`);
      assert.ok(client.includes(p), `generated client содержит ${p}`);
    }
  }
  // S3.5: аддитивные endpoints фиксированных медиа шаблонов.
  const s35Paths: Record<string, string[]> = {
    '/v1/template-media': ['get', 'post'],
    '/v1/template-media/{id}': ['get', 'patch'],
    '/v1/template-media/{id}/file': ['get'],
  };
  for (const [p, methods] of Object.entries(s35Paths)) {
    assert.ok(spec.paths[p], `S3.5 path ${p} в OpenAPI`);
    for (const method of methods) {
      assert.ok(spec.paths[p]![method], `${method.toUpperCase()} ${p} в OpenAPI`);
      assert.ok(client.includes(p), `generated client содержит ${p}`);
    }
  }
  const templateMediaPost = spec.paths['/v1/template-media']!.post as {
    parameters?: Array<{ name?: string; in?: string; required?: boolean }>;
  };
  assert.ok(
    templateMediaPost.parameters?.some((param) => param.name === 'Idempotency-Key' && param.in === 'header' && param.required),
    'POST /v1/template-media: Idempotency-Key обязателен',
  );
  assert.ok(spec.components.schemas.TemplateMediaDto, 'TemplateMediaDto в OpenAPI');
  assert.ok(spec.components.schemas.TemplateMediaUploadResponseDto, 'TemplateMediaUploadResponseDto');
  assert.ok(spec.components.schemas.TemplateMediaListResponseDto, 'TemplateMediaListResponseDto');
  assert.ok(spec.components.schemas.PatchTemplateMediaDto, 'PatchTemplateMediaDto');
  // fix-03d: взаимоисключение rights_confirmed/owner_risk описано в OpenAPI и клиенте.
  const patchMedia = spec.paths['/v1/template-media/{id}']!.patch as {
    responses?: Record<string, unknown>;
  };
  assert.ok(patchMedia.responses?.['409'], 'PATCH /v1/template-media/{id}: 409 конфликт флагов прав');
  const patchMediaSchema = spec.components.schemas.PatchTemplateMediaDto;
  assert.match(
    String(patchMediaSchema?.properties?.rights_confirmed?.description ?? ''),
    /взаимоисключающие/,
    'PatchTemplateMediaDto.rights_confirmed документирует взаимоисключение',
  );
  assert.match(
    String(patchMediaSchema?.properties?.owner_risk?.description ?? ''),
    /взаимоисключающие/,
    'PatchTemplateMediaDto.owner_risk документирует взаимоисключение',
  );
  assert.ok(
    client.includes('TEMPLATE_MEDIA_RIGHTS_CONFLICT'),
    'generated client содержит описание доменной ошибки конфликта',
  );
  assert.ok(spec.components.schemas.TemplateCompositionInputDto, 'TemplateCompositionInputDto');
  assert.ok(spec.components.schemas.CompositionSceneInputDto, 'CompositionSceneInputDto');
  assert.ok(spec.components.schemas.CompositionMediaInputDto, 'CompositionMediaInputDto');
  assert.ok(spec.components.schemas.CompositionTextInputDto, 'CompositionTextInputDto');
  const templateSpecInput = spec.components.schemas.TemplateSpecInputDto;
  assert.ok(templateSpecInput?.properties?.composition_type, 'TemplateSpecInputDto.composition_type аддитивен');
  assert.ok(templateSpecInput?.properties?.design_code_version, 'TemplateSpecInputDto.design_code_version');
  assert.ok(templateSpecInput?.properties?.composition, 'TemplateSpecInputDto.composition');
  const templateSpecOutput = spec.components.schemas.TemplateSpecDto;
  assert.ok(templateSpecOutput?.properties?.composition_type, 'TemplateSpecDto.composition_type');
  assert.ok(templateSpecOutput?.properties?.composition, 'TemplateSpecDto.composition');
  assert.ok(client.includes('TemplateMediaDto'), 'generated client содержит TemplateMediaDto');

  // Внутренний audit observer не публикуется в OpenAPI/Caddy.
  assert.ok(!spec.paths['/v1/internal/monitoring/observer/reports'], 'audit endpoint не в публичном OpenAPI');
  const previewPath = spec.paths['/v1/drafts/{id}/versions/{version}/preview']!.get as {
    responses?: Record<string, unknown>;
  };
  assert.ok(previewPath.responses?.['200'], 'preview: 200');
  assert.ok(previewPath.responses?.['206'], 'preview: 206');
  assert.ok(previewPath.responses?.['416'], 'preview: 416');

  // B-S3-2: reviewer не активируется — роли только owner/author.
  assert.deepEqual([...USER_ROLES], ['owner', 'author']);
  const userRole = spec.components.schemas.UserDto?.properties?.role as { enum?: string[] } | undefined;
  assert.deepEqual(userRole?.enum, ['owner', 'author']);
  assert.ok(!client.includes('"reviewer"'), 'generated client не содержит роль reviewer');
  assert.ok(client.includes('role: "owner" | "author"'), 'роль в generated client только owner/author');

  // Контрактные дефекты, найденные фронтендом: music_track_id — uuid-string|null.
  const renderSchema = spec.components.schemas.RenderRequestDto;
  const musicTrackField = renderSchema?.properties?.music_track_id;
  assert.equal(musicTrackField?.type, 'string');
  assert.equal(musicTrackField?.format, 'uuid');
  assert.equal(musicTrackField?.nullable, true);
  assert.ok(client.includes('music_track_id?: string | null'), 'generated client принимает string|null');

  // POST /v1/review/{draftVersionId}/decision: Idempotency-Key обязателен (TZ §4).
  const decision = spec.paths['/v1/review/{draftVersionId}/decision']!.post as {
    parameters?: Array<{ name?: string; in?: string; required?: boolean }>;
    responses: Record<string, unknown>;
  };
  const idemParam = decision.parameters?.find((param) => param.name === 'Idempotency-Key' && param.in === 'header');
  assert.ok(idemParam?.required, 'Idempotency-Key обязателен для review decision');
  assert.ok(decision.responses['200'], 'review decision возвращает 200');

  // Ручной отчёт observer — 202, а не 200.
  const reportsPost = spec.paths['/v1/monitoring/reports']!.post as { responses: Record<string, unknown> };
  assert.ok(reportsPost.responses['202'], 'POST /v1/monitoring/reports — 202');
  assert.ok(!reportsPost.responses['200'], 'POST /v1/monitoring/reports не описан как 200');

  for (const schema of [
    'TemplateSpecDto',
    'TemplateSpecInputDto',
    'TemplateVersionsResponseDto',
    'MusicTrackDto',
    'RenderRequestDto',
    'RenderAcceptedDto',
    'DraftDto',
    'DraftVersionDto',
    'ReviewDecisionResponseDto',
    'ExportResponseDto',
    'MonitoringSummaryDto',
    'MonitoringRequestsResponseDto',
    'MonitoringRequestDetailDto',
    'MonitoringBudgetResponseDto',
    'MonitoringAskResponseDto',
    'MonitoringManualReportResponseDto',
  ]) {
    assert.ok(spec.components.schemas[schema], `S3 schema ${schema} в OpenAPI`);
  }

  // F-04: аддитивные поля monitoring detail и whitelist-issues.
  const monitoringDetail = spec.components.schemas.MonitoringRequestDetailDto;
  for (const field of ['issues', 'retry_events', 'failure', 'stage', 'attempt']) {
    assert.ok(monitoringDetail?.properties?.[field], `MonitoringRequestDetailDto.${field} аддитивен`);
  }
  for (const schema of ['MonitoringIssueDto', 'MonitoringRetryEventDto', 'MonitoringFailureDto']) {
    assert.ok(spec.components.schemas[schema], `F-04 schema ${schema} в OpenAPI`);
  }
  assert.ok(client.includes('MonitoringIssueDto'), 'generated client содержит MonitoringIssueDto');
  assert.ok(client.includes('retry_events:'), 'generated client содержит retry_events');
  // F-14: аддитивные безопасные provider-поля monitoring detail (call/error/failure).
  const monitoringCall = spec.components.schemas.MonitoringModelCallDto;
  const monitoringFailure = spec.components.schemas.MonitoringFailureDto;
  for (const field of ['provider_code', 'provider_type', 'provider_status']) {
    assert.ok(monitoringCall?.properties?.[field], `MonitoringModelCallDto.${field} аддитивен`);
    assert.ok(monitoringFailure?.properties?.[field], `MonitoringFailureDto.${field} аддитивен`);
    assert.ok(client.includes(`${field}:`), `generated client содержит ${field}`);
  }

  const jobSchema = spec.components.schemas.JobResponseDto;
  assert.ok(jobSchema?.properties?.parent_job_id, 'JobResponseDto.parent_job_id аддитивен');
  const metricsSchema = spec.components.schemas.MetricsResponseDto;
  assert.ok(metricsSchema?.properties?.assistant && metricsSchema?.properties?.rag, 'метрики S2 аддитивны');
  assert.ok(spec.components.schemas.AssistantChatResponseDto);
  assert.ok(spec.components.schemas.ThreadListResponseDto);
  assert.ok(spec.components.schemas.ThreadSummaryDto);
  assert.ok(spec.components.schemas.PendingActionConfirmResponseDto);
  assert.ok(spec.components.schemas.RagDocumentDto);
  assert.ok(spec.components.schemas.ErrorEnvelopeDto);
  assert.ok(client.includes('AssistantChatResponseDto'));

  // F-15: единый assistant-чат; отдельный RAG-чат удалён из OpenAPI и клиента.
  assert.equal(spec.paths['/v1/knowledge/chat'], undefined, 'F-15: POST /v1/knowledge/chat удалён');
  assert.equal(spec.paths['/v1/knowledge/chat/threads'], undefined, 'F-15: RAG-треды удалены');
  assert.equal(spec.paths['/v1/knowledge/chat/threads/{id}'], undefined);
  assert.ok(!spec.components.schemas.RagChatResponseDto, 'F-15: RagChatResponseDto удалена');
  assert.ok(!spec.components.schemas.RagChatHistoryDto, 'F-15: RagChatHistoryDto удалена');
  assert.ok(!client.includes('/v1/knowledge/chat'), 'generated client не содержит удалённый RAG-чат');
  const assistantRequest = spec.components.schemas.AssistantChatRequestDto;
  assert.ok(assistantRequest?.properties?.attachments, 'F-15: attachments в assistant-чате');
  const assistantReply = spec.components.schemas.AssistantReplyDto;
  assert.ok(assistantReply?.properties?.grounding, 'F-15: grounding в ответе assistant');
  assert.ok(assistantReply?.properties?.fallback_message, 'F-15: fallback_message в ответе assistant');
  const attachmentsPost = spec.paths['/v1/assistant/attachments']!.post as {
    parameters?: Array<{ name?: string; in?: string; required?: boolean }>;
  };
  assert.ok(
    attachmentsPost.parameters?.some((param) => param.name === 'Idempotency-Key' && param.in === 'header' && param.required),
    'F-15: POST /v1/assistant/attachments: Idempotency-Key обязателен',
  );

  // F-18/A: видимая repair-пометка variant и безопасные поля repair в monitoring.
  const scriptVariant = spec.components.schemas.ScriptVariantDto;
  assert.ok(scriptVariant?.properties?.repair, 'F-18: ScriptVariantDto.repair в OpenAPI');
  assert.ok(spec.components.schemas.ScriptVariantRepairDto, 'F-18: ScriptVariantRepairDto в OpenAPI');
  assert.ok(spec.components.schemas.ScriptVariantRepairSlotDto, 'F-18: ScriptVariantRepairSlotDto в OpenAPI');
  assert.ok(client.includes('ScriptVariantRepairDto'), 'generated client содержит repair-типы');
  for (const field of ['rounds', 'slots', 'issues']) {
    assert.ok(
      spec.components.schemas.ScriptVariantRepairDto?.properties?.[field],
      `F-18: ScriptVariantRepairDto.${field}`,
    );
  }
  for (const field of ['purpose', 'repair_round']) {
    assert.ok(
      spec.components.schemas.MonitoringModelCallDto?.properties?.[field],
      `F-18: MonitoringModelCallDto.${field}`,
    );
    assert.ok(client.includes(`${field}:`), `generated client содержит ${field}`);
  }

  // F-16: per-user стилевой профиль, 4 шкалы, style layer.
  const f16Paths: Record<string, string[]> = {
    '/v1/me/style-profile': ['get', 'put'],
    '/v1/me/style-profile/preview': ['post'],
    '/v1/me/style-profile/activate': ['post'],
  };
  for (const [p, methods] of Object.entries(f16Paths)) {
    assert.ok(spec.paths[p], `F-16 path ${p} в OpenAPI`);
    for (const method of methods) {
      assert.ok(spec.paths[p]![method], `${method.toUpperCase()} ${p} в OpenAPI`);
      assert.ok(client.includes(p), `generated client содержит ${p}`);
    }
  }
  for (const schema of [
    'StyleProfileResponseDto',
    'StyleProfileVersionDto',
    'StyleProfileVersionSummaryDto',
    'StyleProfilePutDto',
    'StylePreviewDto',
    'StyleActivateDto',
    'StyleAnswersDto',
    'StyleVariantsDto',
    'JobStyleMetadataDto',
  ]) {
    assert.ok(spec.components.schemas[schema], `F-16 schema ${schema} в OpenAPI`);
  }
  const styleSettings = spec.components.schemas.JobSettingsDto?.properties ?? {};
  assert.deepEqual(Object.keys(styleSettings).sort(), ['formality', 'harshness', 'humor', 'temperature']);
  assert.ok(!('tone' in styleSettings) && !('seriousness' in styleSettings) && !('length' in styleSettings));
  const jobStyleField = spec.components.schemas.JobResponseDto?.properties?.style;
  assert.ok(jobStyleField, 'JobResponseDto.style аддитивен');

  // Day 34 (TZ FR-D34-43, §2.9): аддитивные 429/Retry-After на AI-эндпоинтах;
  // RATE_LIMITED/BUDGET_EXCEEDED описаны, S1–S3.5 paths сохранены (проверено выше).
  for (const [p, method] of [
    ['/v1/jobs', 'post'],
    ['/v1/jobs/{id}/script-variants/{variantId}/revise', 'post'],
    ['/v1/jobs/{id}/select-script', 'post'],
    ['/v1/assistant/chat', 'post'],
    ['/v1/me/style-profile/preview', 'post'],
    ['/v1/knowledge/reindex', 'post'],
    ['/v1/knowledge/documents/{id}/reindex', 'post'],
  ] as const) {
    const op = spec.paths[p]?.[method] as {
      responses?: Record<string, unknown>;
      parameters?: Array<{ name?: string }>;
    } | undefined;
    assert.ok(op, `Day 34: ${method.toUpperCase()} ${p} в OpenAPI`);
    assert.ok(op.responses?.['429'], `Day 34: ${method.toUpperCase()} ${p} описывает 429 (RATE_LIMITED/BUDGET_EXCEEDED)`);
    assert.ok(
      op.parameters?.some((param) => param.name === 'Retry-After'),
      `Day 34: ${method.toUpperCase()} ${p} описывает заголовок Retry-After`,
    );
  }
  assert.ok(client.includes('/v1/jobs'), 'generated client сохранён после Day 34');
});
