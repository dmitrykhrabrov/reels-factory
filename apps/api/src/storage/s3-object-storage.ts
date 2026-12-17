import { createHash, createHmac } from 'node:crypto';
import type { AppConfig } from '../config';
import { StorageError, type ObjectStorage, type PutObjectInput } from './object-storage.port';

function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data).digest();
}

function awsEncode(value: string): string {
  return encodeURIComponent(value)
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function encodeKeyPath(key: string): string {
  return key
    .split('/')
    .map((segment) => awsEncode(segment))
    .join('/');
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const amzDate = date.toISOString().replace(/[:-]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return { amzDate, dateStamp: amzDate.slice(0, 8) };
}

interface SignedRequest {
  url: string;
  headers: Record<string, string>;
}

/**
 * Минимальный S3-клиент (SigV4) без внешних зависимостей. Поддерживает
 * path-style (MinIO) и virtual-host-style, PUT/GET/DELETE/HEAD bucket.
 * Использует только приватный bucket; ACL/публичные политики не задаются.
 */
export class S3ObjectStorage implements ObjectStorage {
  readonly kind = 's3';

  constructor(private readonly config: AppConfig) {}

  private sign(method: string, key: string | null, body: Buffer | null, contentType?: string): SignedRequest {
    const c = this.config;
    if (!c.S3_ENDPOINT) throw new StorageError('S3_ENDPOINT не задан');
    if (!c.S3_ACCESS_KEY_ID || !c.S3_SECRET_ACCESS_KEY) {
      throw new StorageError('S3-ключи не заданы');
    }
    const endpoint = new URL(c.S3_ENDPOINT);
    const basePath = endpoint.pathname.replace(/\/+$/, '');
    const pathStyle = c.S3_FORCE_PATH_STYLE;
    const host = pathStyle ? endpoint.host : `${c.S3_BUCKET}.${endpoint.host}`;
    const canonicalUri = pathStyle
      ? `${basePath}/${awsEncode(c.S3_BUCKET)}${key ? `/${encodeKeyPath(key)}` : ''}`
      : `${basePath}${key ? `/${encodeKeyPath(key)}` : ''}`;
    const url = `${endpoint.protocol}//${host}${canonicalUri}`;

    const now = new Date();
    const { amzDate, dateStamp } = formatAmzDate(now);
    const payloadHash = sha256Hex(body ?? Buffer.alloc(0));
    const headers: Record<string, string> = {
      host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
    };
    if (contentType) headers['content-type'] = contentType;

    const signedHeaderNames = Object.keys(headers)
      .map((h) => h.toLowerCase())
      .sort();
    const canonicalHeaders = signedHeaderNames
      .map((name) => `${name}:${String(headers[name] ?? '').trim()}\n`)
      .join('');
    const signedHeaders = signedHeaderNames.join(';');
    const canonicalRequest = [method, canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');

    const region = c.S3_REGION;
    const service = 's3';
    const scope = `${dateStamp}/${region}/${service}/aws4_request`;
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
    const keyDate = hmac(`AWS4${c.S3_SECRET_ACCESS_KEY}`, dateStamp);
    const keyRegion = hmac(keyDate, region);
    const keyService = hmac(keyRegion, service);
    const keySigning = hmac(keyService, 'aws4_request');
    const signature = createHmac('sha256', keySigning).update(stringToSign).digest('hex');

    const outHeaders: Record<string, string> = {
      ...headers,
      authorization: `AWS4-HMAC-SHA256 Credential=${c.S3_ACCESS_KEY_ID}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    };
    delete outHeaders.host;
    return { url, headers: outHeaders };
  }

  async putObject(input: PutObjectInput): Promise<void> {
    const signed = this.sign('PUT', input.key, input.body, input.contentType);
    await this.request('PUT', signed, input.body);
  }

  async getObject(key: string): Promise<Buffer> {
    const signed = this.sign('GET', key, null);
    const response = await this.request('GET', signed);
    return Buffer.from(await response.arrayBuffer());
  }

  async deleteObject(key: string): Promise<void> {
    const signed = this.sign('DELETE', key, null);
    await this.request('DELETE', signed);
  }

  async headBucket(): Promise<boolean> {
    try {
      const signed = this.sign('HEAD', null, null);
      const response = await fetch(signed.url, {
        method: 'HEAD',
        headers: signed.headers,
        signal: AbortSignal.timeout(10_000),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  private async request(method: string, signed: SignedRequest, body?: Buffer): Promise<Response> {
    let response: Response;
    try {
      response = await fetch(signed.url, {
        method,
        headers: signed.headers,
        ...(body ? { body: new Uint8Array(body) } : {}),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new StorageError('Хранилище S3/MinIO недоступно');
    }
    if (!response.ok) {
      // Тело ответа не логируем/не возвращаем клиенту.
      throw new StorageError(`S3/MinIO вернул HTTP ${response.status}`, response.status);
    }
    return response;
  }
}
