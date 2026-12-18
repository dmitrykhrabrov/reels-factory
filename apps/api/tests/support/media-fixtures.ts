import { spawnSync } from 'node:child_process';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { http } from './harness';

/** Есть ли в окружении ffmpeg/ffprobe (иначе медиа-сценарии честно skip). */
export function hasMediaBinaries(): boolean {
  for (const bin of [process.env.FFMPEG_PATH || 'ffmpeg', process.env.FFPROBE_PATH || 'ffprobe']) {
    const result = spawnSync(bin, ['-version'], { stdio: 'ignore', windowsHide: true });
    if (result.error || result.status !== 0) return false;
  }
  return true;
}

/** Короткий WAV (PCM 16-bit mono) без внешних файлов и без ffmpeg на этапе подготовки. */
export function makeToneWav(durationSec = 0.5, sampleRate = 8000, frequency = 440): Buffer {
  const samples = Math.max(1, Math.floor(durationSec * sampleRate));
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    const value = Math.round(Math.sin((2 * Math.PI * frequency * i) / sampleRate) * 0.25 * 32767);
    data.writeInt16LE(value, i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** Синтетический S3-шаблон: 3 сцены, 3 секунды, один обязательный слот. */
export function activeTemplateInput(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: 'Короткая цитата S3',
    description: 'Синтетический шаблон для интеграционных тестов медиа-контура',
    category: 'quote',
    durationSec: 3,
    sceneCount: 3,
    slots: [{ id: 'hook_text', kind: 'text', required: true, maxChars: 80, description: 'Хук' }],
    visualStyle: 'quote_card',
    textStyle: 'bold',
    colorPalette: ['#111111', '#ffffff'],
    fonts: ['DejaVu Sans'],
    rights: 'own',
    source: 'test-owner',
    ...overrides,
  };
}

export async function waitForDraftVersion(
  app: NestFastifyApplication,
  token: string,
  draftId: string,
  version: number,
  statuses: string[],
  timeoutMs = 90_000,
): Promise<any> {
  const deadline = Date.now() + timeoutMs;
  let last: any;
  while (Date.now() < deadline) {
    const result = await http(app, { method: 'GET', url: `/v1/drafts/${draftId}/versions/${version}`, token });
    last = result.body;
    if (result.status === 200 && statuses.includes(last?.status)) return last;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(
    `draft version ${draftId}/v${version} не достигла статуса ${statuses.join('/')} за ${timeoutMs}ms; последний: ${last?.status} (${last?.error_code ?? ''})`,
  );
}
