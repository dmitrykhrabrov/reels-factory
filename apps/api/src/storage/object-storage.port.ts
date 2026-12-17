/**
 * Порт приватного объектного хранилища RAG (S3/MinIO). Ключи и bucket
 * генерируются/задаются сервером; наружу публичных URL нет.
 */
export interface PutObjectInput {
  key: string;
  body: Buffer;
  contentType: string;
}

export interface ObjectStorage {
  readonly kind: string;
  putObject(input: PutObjectInput): Promise<void>;
  getObject(key: string): Promise<Buffer>;
  deleteObject(key: string): Promise<void>;
  /** Проверка доступности bucket без вывода секретов/деталей. */
  headBucket(): Promise<boolean>;
}

export class StorageError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'StorageError';
  }
}

export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');
