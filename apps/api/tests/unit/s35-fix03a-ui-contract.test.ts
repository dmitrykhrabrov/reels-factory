import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function monitoringPanelPath(): string {
  const candidates = [
    path.resolve(process.cwd(), '../web/src/components/MonitoringPanel.tsx'),
    path.resolve(process.cwd(), 'apps/web/src/components/MonitoringPanel.tsx'),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  assert.ok(found, `MonitoringPanel.tsx не найден: ${candidates.join(', ')}`);
  return found;
}

function jobScreenPath(): string {
  const candidates = [
    path.resolve(process.cwd(), '../web/src/components/JobScreen.tsx'),
    path.resolve(process.cwd(), 'apps/web/src/components/JobScreen.tsx'),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  assert.ok(found, `JobScreen.tsx не найден: ${candidates.join(', ')}`);
  return found;
}

/** F-18/A: UI показывает repair-пометку варианта и итоговый текст без обрезки. */
test('F-18 UI: JobScreen показывает repair rounds/slots/issues и предупреждает, что текст показан без обрезки', () => {
  const source = fs.readFileSync(jobScreenPath(), 'utf8');
  for (const field of [
    'variant.repair',
    'variant.repair.rounds',
    'variant.repair.slots',
    'variant.repair.issues',
    'Текст адаптирован под лимиты',
    'Итоговый текст показан ниже без обрезки',
  ]) {
    assert.ok(source.includes(field), `JobScreen должен показывать ${field}`);
  }
  assert.ok(
    source.includes('variant.content.slots.map((slot)'),
    'JobScreen показывает content слотов целиком (без обрезки)',
  );
});

/** F-04 (fix-03a): UI web-панели показывает только whitelist-диагностику. */
test('F-04 UI: MonitoringPanel рендерит whitelist issues/retry/failure и не сырые поля', () => {
  const source = fs.readFileSync(monitoringPanelPath(), 'utf8');

  for (const field of [
    'detail.stage',
    'detail.attempt',
    'detail.issues',
    'detail.retry_events',
    'detail.failure',
    'issue.path',
    'issue.message',
    'issue.scene',
    'issue.slot',
    'retry.reason',
    'retry.error_code',
    'retry.next_attempt',
    'retry.backoff_ms',
  ]) {
    assert.ok(source.includes(field), `MonitoringPanel должен показывать ${field}`);
  }

  for (const forbidden of ['raw_response', 'prompt_sha256', 'exchange_id', 'error_details']) {
    assert.ok(!source.includes(forbidden), `MonitoringPanel не должен рендерить сырое поле ${forbidden}`);
  }
});
