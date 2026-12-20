import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import { AppModule } from '../app.module';
import { DatabaseService } from '../database/database.service';
import { users } from '../database/schema';
import { MediaLibraryService } from '../media-rag/media-library.service';
import type { AuthenticatedUser } from '../auth/auth.types';

interface ManifestEntry {
  id?: string;
  file: string;
  kind: string;
  source: string;
  mime?: string;
  metadata?: Record<string, unknown>;
}

interface Manifest {
  entries: ManifestEntry[];
}

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

function extensionOf(fileName: string): string {
  return path.extname(fileName).toLowerCase();
}

function mimeOf(entry: ManifestEntry): string {
  if (entry.mime && entry.mime.includes('/')) return entry.mime;
  return MIME_BY_EXT[extensionOf(entry.file)] ?? 'application/octet-stream';
}

/**
 * Собирает multipart/form-data Buffer для того же сервиса импорта, что и owner API:
 * валидация/дедуп/ffprobe/права/индексация e5+FTS — один код. API/worker не ходят
 * во внешнюю сеть; файлы читает owner-контур локально (manifest) и кладёт в S3.
 */
function buildMultipart(entry: ManifestEntry, buffer: Buffer, mime: string): { body: Buffer; contentType: string } {
  const boundary = `----reels-media-${randomUUID()}`;
  const chunks: Buffer[] = [];
  const pushField = (name: string, value: string): void => {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
        'utf8',
      ),
    );
  };
  pushField('kind', entry.kind);
  pushField('source', entry.source);
  if (entry.metadata) pushField('metadata', JSON.stringify(entry.metadata));
  chunks.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${path.basename(entry.file).replace(/"/g, '_')}"\r\nContent-Type: ${mime}\r\n\r\n`,
      'utf8',
    ),
  );
  chunks.push(buffer);
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'));
  return { body: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}

async function main(): Promise<void> {
  const manifestPath = process.argv[2];
  if (!manifestPath) throw new Error('Использование: import-media-library <manifest.json>');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Partial<Manifest>;
  if (!Array.isArray(manifest.entries)) throw new Error('manifest.entries должен быть массивом');
  const ownerEmail = process.env.SEED_OWNER_EMAIL?.trim().toLowerCase();
  if (!ownerEmail) throw new Error('SEED_OWNER_EMAIL обязателен (owner-контур импорта)');

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  const summary = { total: manifest.entries.length, created: 0, duplicates: 0, failed: 0, errors: [] as Array<{ file: string; error: string }> };
  try {
    const database = app.get(DatabaseService);
    const mediaLibrary = app.get(MediaLibraryService);
    const ownerRows = await database.db.select().from(users).where(eq(users.email, ownerEmail)).limit(1);
    const owner = ownerRows[0];
    if (!owner || owner.role !== 'owner') throw new Error('owner не найден или роль не owner');
    const user = {
      id: owner.id,
      profileId: owner.profileId,
      role: owner.role,
      email: owner.email,
    } as AuthenticatedUser;

    for (const entry of manifest.entries) {
      try {
        if (!entry.file || !entry.kind || !entry.source) throw new Error('entry: обязательны file/kind/source');
        const buffer = fs.readFileSync(entry.file);
        const mime = mimeOf(entry);
        const multipart = buildMultipart(entry, buffer, mime);
        const result = await mediaLibrary.importUpload(
          user,
          multipart.body,
          multipart.contentType,
          `cli-${entry.id ?? randomUUID()}`,
          randomUUID(),
        );
        if (result.created) summary.created += 1;
        else summary.duplicates += 1;
        if (result.status === 'failed') {
          summary.failed += 1;
          summary.errors.push({ file: entry.file, error: 'MEDIA_INDEX_FAILED' });
        }
      } catch (error) {
        summary.failed += 1;
        summary.errors.push({
          file: String(entry.file ?? 'unknown'),
          error: error instanceof Error ? error.message.slice(0, 300) : 'unknown',
        });
      }
    }
  } finally {
    await app.close();
  }
  console.log(JSON.stringify({ import: summary }, null, 2));
  if (summary.failed > 0) process.exitCode = 1;
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error('import-media-library: failed', error instanceof Error ? error.message : 'unknown error');
    process.exitCode = 1;
  });
}
