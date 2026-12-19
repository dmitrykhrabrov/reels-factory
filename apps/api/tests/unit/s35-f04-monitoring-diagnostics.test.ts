import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeMonitoringIssues,
  monitoringRetryReason,
  safeMonitoringAttempt,
  safeMonitoringBackoffMs,
  safeMonitoringErrorCode,
  safeMonitoringNextAttempt,
  safeMonitoringStage,
  sanitizeMonitoringIssues,
} from '../../src/monitoring/monitoring-diagnostics';

test('F-04: issues — только whitelist path/message/scene/slot, без сырых полей/секретов', () => {
  const issues = sanitizeMonitoringIssues([
    {
      path: '/slots/2/content',
      message: 'TEXT_OVERFLOW quote_text длиннее 81 (сцена 2) (слот quote_text)',
      raw_response: 'RAW_PROVIDER_BODY_SECRET',
      prompt: 'FULL_PROMPT_SECRET',
      value: 'user text secret',
    },
    { path: '/scenes/0', message: 'ошибка сцены' },
    { path: '/x', message: '  строка\nс переносом\u0000  ' },
    { path: '/only-path' },
    { message: 'только сообщение' },
    null,
    'not-an-object',
  ]);

  assert.equal(issues.length, 5);
  for (const issue of issues) {
    assert.deepEqual(Object.keys(issue).sort(), ['message', 'path', 'scene', 'slot']);
  }
  assert.deepEqual(issues[0], {
    path: '/slots/2/content',
    message: 'TEXT_OVERFLOW quote_text длиннее 81 (сцена 2) (слот quote_text)',
    scene: 2,
    slot: 'quote_text',
  });
  assert.equal(issues[1]!.scene, 1, 'сцена берётся из /scenes/0');
  assert.equal(issues[2]!.message, 'строка с переносом', 'управляющие символы нормализованы');
  assert.ok(!JSON.stringify(issues).includes('RAW_PROVIDER_BODY_SECRET'));
  assert.ok(!JSON.stringify(issues).includes('FULL_PROMPT_SECRET'));
  assert.ok(!JSON.stringify(issues).includes('user text secret'));
});

test('F-04: причина retry — закрытый текст по коду, неизвестный код не раскрывается', () => {
  assert.equal(monitoringRetryReason('AI_INVALID_OUTPUT'), 'Ответ модели не прошёл валидацию');
  assert.equal(monitoringRetryReason('AI_PROVIDER_ERROR'), 'Ошибка AI-провайдера');
  assert.equal(monitoringRetryReason('AI_TIMEOUT'), 'Таймаут стадии AI');
  assert.equal(monitoringRetryReason('RAG_TIMEOUT'), 'Таймаут индексации документа');
  assert.equal(monitoringRetryReason('UNKNOWN_RAW_BODY'), 'Ошибка обработки запроса');
  assert.equal(monitoringRetryReason(null), 'Причина не указана');
});

test('F-04: безопасные коды/стадии/числа и дедупликация issues', () => {
  assert.equal(safeMonitoringErrorCode('AI_INVALID_OUTPUT'), 'AI_INVALID_OUTPUT');
  assert.equal(safeMonitoringErrorCode('sk-secret-token'), null);
  assert.equal(safeMonitoringErrorCode('error with spaces'), null);
  assert.equal(safeMonitoringStage('storyboard'), 'storyboard');
  assert.equal(safeMonitoringStage('raw response'), null);
  assert.equal(safeMonitoringAttempt(2), 2);
  assert.equal(safeMonitoringAttempt(0), null);
  assert.equal(safeMonitoringNextAttempt('3'), 3);
  assert.equal(safeMonitoringNextAttempt(-1), null);
  assert.equal(safeMonitoringBackoffMs(10), 10);
  assert.equal(safeMonitoringBackoffMs(1e9), null);

  const merged = sanitizeMonitoringIssues([
    { path: '/slots/0/content', message: 'TEXT_OVERFLOW hook_text (сцена 1) (слот hook_text)' },
  ]);
  mergeMonitoringIssues(
    merged,
    sanitizeMonitoringIssues([
      { path: '/slots/0/content', message: 'TEXT_OVERFLOW hook_text (сцена 1) (слот hook_text)' },
      { path: '/slots/1/content', message: 'TEXT_OVERFLOW (слот cta)' },
    ]),
  );
  assert.equal(merged.length, 2);
  assert.equal(merged[1]!.slot, 'cta');
  assert.equal(merged[1]!.scene, null);
});
