import { Global, Module } from '@nestjs/common';
import { AppConfigService } from '../config';
import { MemoryObjectStorage } from './memory-object-storage';
import { OBJECT_STORAGE, StorageError, type ObjectStorage } from './object-storage.port';
import { S3ObjectStorage } from './s3-object-storage';

/** Хранилище недоступно по конфигурации (production без S3): операции отклоняются. */
class UnavailableObjectStorage implements ObjectStorage {
  readonly kind = 'unavailable';
  async putObject(): Promise<void> {
    throw new StorageError('Хранилище RAG не настроено (S3_ENDPOINT)');
  }
  async getObject(): Promise<Buffer> {
    throw new StorageError('Хранилище RAG не настроено (S3_ENDPOINT)');
  }
  async deleteObject(): Promise<void> {
    throw new StorageError('Хранилище RAG не настроено (S3_ENDPOINT)');
  }
  async headBucket(): Promise<boolean> {
    return false;
  }
}

@Global()
@Module({
  providers: [
    {
      provide: OBJECT_STORAGE,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): ObjectStorage => {
        const c = config.get();
        if (c.S3_ENDPOINT) return new S3ObjectStorage(c);
        if (c.isProduction) return new UnavailableObjectStorage();
        // Тесты/локальная разработка без MinIO: порт тот же, реализация in-memory.
        return new MemoryObjectStorage();
      },
    },
  ],
  exports: [OBJECT_STORAGE],
})
export class StorageModule {}
