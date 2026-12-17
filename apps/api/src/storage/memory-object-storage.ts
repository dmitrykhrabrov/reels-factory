import { StorageError, type ObjectStorage, type PutObjectInput } from './object-storage.port';

/**
 * In-memory реализация порта только для тестов/локальной разработки без MinIO.
 * В production не используется (readiness/конфиг требуют S3_ENDPOINT).
 *
 * Хранилище общее на процесс: API и worker в тестовом harness — два Nest-контекста,
 * а S3-порт должен быть единым хранилищем (как реальный bucket). В production
 * используется S3/MinIO, а не этот класс.
 */
const sharedObjects = new Map<string, { body: Buffer; contentType: string }>();

export class MemoryObjectStorage implements ObjectStorage {
  readonly kind = 'memory';
  private readonly objects = sharedObjects;

  async putObject(input: PutObjectInput): Promise<void> {
    this.objects.set(input.key, { body: Buffer.from(input.body), contentType: input.contentType });
  }

  async getObject(key: string): Promise<Buffer> {
    const object = this.objects.get(key);
    if (!object) throw new StorageError('Объект не найден в хранилище', 404);
    return Buffer.from(object.body);
  }

  async deleteObject(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async headBucket(): Promise<boolean> {
    return true;
  }

  /** Только для тестов/диагностики; не отдаётся через API. */
  keys(): string[] {
    return [...this.objects.keys()];
  }
}
