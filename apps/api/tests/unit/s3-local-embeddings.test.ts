import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { loadLocalTokenizer } from '../../src/ai/local-tokenizer';
import { LocalOnnxEmbeddingClient, meanPoolAndNormalize } from '../../src/ai/local-onnx-embedding.client';
import { FakeEmbeddingClient } from '../../src/ai/fake-embedding.client';
import { EmbeddingError } from '../../src/ai/embedding.port';
import { loadConfig, type AppConfigService } from '../../src/config';

const ortInputs: number[][] = [];

interface FakeOrtTensor {
  type: string;
  data: BigInt64Array | Float32Array;
  dims: number[];
}

/**
 * Подменяет onnxruntime-node в require.cache: реальная ONNX-модель в CI не
 * скачивается. Фейковая сессия фиксирует input_ids и возвращает 768-мерный
 * last_hidden_state, чтобы проверить префиксы/лимит/нормализацию клиента.
 */
function installFakeOnnxRuntime(): () => void {
  class FakeTensor implements FakeOrtTensor {
    constructor(
      public type: string,
      public data: BigInt64Array | Float32Array,
      public dims: number[],
    ) {}
  }
  const fake = {
    Tensor: FakeTensor,
    InferenceSession: {
      async create(): Promise<{
        inputNames: string[];
        outputNames: string[];
        run(feeds: Record<string, FakeTensor>): Promise<Record<string, FakeTensor>>;
      }> {
        return {
          inputNames: ['input_ids', 'attention_mask'],
          outputNames: ['last_hidden_state'],
          async run(feeds) {
            const inputIds = feeds.input_ids;
            if (!inputIds) throw new Error('input_ids не передан');
            ortInputs.push(Array.from(inputIds.data as BigInt64Array).map(Number));
            const seq = inputIds.dims[1] ?? 0;
            const data = new Float32Array(seq * 768);
            for (let pos = 0; pos < seq; pos++) {
              data[pos * 768] = 1;
              data[pos * 768 + 1] = 2;
            }
            return { last_hidden_state: new FakeTensor('float', data, [1, seq, 768]) };
          },
        };
      },
    },
  };
  const req = createRequire(path.join(process.cwd(), 'package.json'));
  const ortPath = req.resolve('onnxruntime-node');
  const previous = req.cache[ortPath];
  req.cache[ortPath] = {
    id: ortPath,
    filename: ortPath,
    loaded: true,
    exports: fake,
  } as unknown as NodeModule;
  return () => {
    if (previous) req.cache[ortPath] = previous;
    else delete req.cache[ortPath];
  };
}

function fakeConfig(overrides: Record<string, unknown> = {}): AppConfigService {
  return {
    get: () => ({
      EMBEDDING_PROVIDER: 'local',
      EMBEDDING_MODEL: 'intfloat/multilingual-e5-base',
      EMBEDDING_MODEL_PATH: '/app/models/multilingual-e5-base',
      EMBEDDING_MODEL_FILE: 'onnx/model_quantized.onnx',
      EMBEDDING_MODEL_REVISION: '1ec9243030a27d1a115d5c340572074c125b58b2',
      EMBEDDING_MODEL_SHA256: 'df7a9a29309e3ad491e1783adf8baee710262cc06079c7cbab63c630277fac94',
      EMBEDDING_DIMENSIONS: 768,
      EMBEDDING_MAX_TOKENS: 512,
      EMBEDDING_QUERY_PREFIX: 'query: ',
      EMBEDDING_PASSAGE_PREFIX: 'passage: ',
      EMBEDDING_BATCH_SIZE: 8,
      EMBEDDING_TIMEOUT_MS: 5000,
      EMBEDDING_MAX_RETRIES: 0,
      EMBEDDING_RETRY_BASE_MS: 10,
      EMBEDDING_ONNX_THREADS: 1,
      FAKE_EMBEDDING_MODE: 'success',
      FAKE_EMBEDDING_DELAY_MS: 0,
      isProduction: false,
      ...overrides,
    }),
  } as unknown as AppConfigService;
}

test('локальный токенизатор WordPiece: vocab.txt, CLS/SEP, ##-продолжения, UNK и лимит токенов', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-tok-'));
  try {
    fs.writeFileSync(
      `${dir}/vocab.txt`,
      ['[PAD]', '[UNK]', '[CLS]', '[SEP]', 'hello', 'world', '##s', 'привет'].join('\n'),
      'utf8',
    );
    const tokenizer = loadLocalTokenizer(dir);
    assert.equal(tokenizer.kind, 'wordpiece');
    assert.equal(tokenizer.clsId, 2);
    assert.equal(tokenizer.sepId, 3);
    const ids = tokenizer.encode('hello worlds', 10);
    assert.equal(ids[0], 2);
    assert.equal(ids[ids.length - 1], 3);
    assert.ok(ids.includes(4)); // hello
    assert.ok(ids.includes(5)); // world
    assert.ok(ids.includes(6)); // ##s
    const unknown = tokenizer.encode('zzz', 10);
    assert.ok(unknown.includes(1));
    const truncated = tokenizer.encode('hello world hello world hello world', 5);
    assert.equal(truncated.length, 5);
    assert.equal(truncated[0], 2);
    assert.equal(truncated[4], 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('локальный токенизатор Unigram (tokenizer.json): ▁-сегментация и максимум 512 включая спецтокены', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-tok-'));
  try {
    const json = {
      model: {
        type: 'Unigram',
        unk_id: 2,
        vocab: [
          ['<s>', 0],
          ['</s>', 0],
          ['<unk>', 0],
          ['▁привет', -1],
          ['▁мир', -1],
          ['п', -2],
          ['р', -2],
          ['и', -2],
          ['в', -2],
          ['е', -2],
          ['т', -2],
        ],
      },
      added_tokens: [
        { id: 0, content: '<s>' },
        { id: 1, content: '</s>' },
        { id: 2, content: '<unk>' },
      ],
    };
    fs.writeFileSync(`${dir}/tokenizer.json`, JSON.stringify(json), 'utf8');
    const tokenizer = loadLocalTokenizer(dir);
    assert.equal(tokenizer.kind, 'unigram');
    const ids = tokenizer.encode('привет мир', 20);
    assert.equal(ids[0], 0);
    assert.equal(ids[ids.length - 1], 1);
    assert.ok(ids.includes(3));
    assert.ok(ids.includes(4));
    const long = tokenizer.encode('привет '.repeat(600), 512);
    assert.equal(long.length, 512);
    assert.equal(long[0], 0);
    assert.equal(long[511], 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('LocalOnnxEmbeddingClient: без модели readiness=false с понятной ошибкой, без сети/HF и без OpenAI', async () => {
  const client = new LocalOnnxEmbeddingClient(fakeConfig({ EMBEDDING_MODEL_PATH: '/nonexistent/reels-e5-model' }));
  const readiness = await client.readiness();
  assert.equal(readiness.ok, false);
  assert.equal(readiness.provider, 'local');
  assert.equal(readiness.model, 'intfloat/multilingual-e5-base');
  assert.equal(readiness.dimensions, 768);
  assert.ok(readiness.error && readiness.error.length > 0);
  assert.equal(client.estimateCostUsd(1000), 0);
  // Без модели embed обязан упасть EmbeddingError, а не уйти в сеть.
  await assert.rejects(
    () => client.embed(['text'], { purpose: 'passage' }),
    /Файл модели|Модель|модель|EMBEDDING_MODEL_PATH/,
  );
});

test('mean pooling/L2: 3D last_hidden_state усредняется по токенам, 2D готовый вектор нормализуется, размерность проверяется', () => {
  const pooled = meanPoolAndNormalize(
    { type: 'float', dims: [1, 2, 2], data: Float32Array.from([1, 1, 3, 3]) },
    2,
    2,
  );
  assert.ok(Math.abs(pooled[0]! - Math.SQRT1_2) < 1e-9);
  assert.ok(Math.abs(pooled[1]! - Math.SQRT1_2) < 1e-9);

  // tokenCount меньше длины последовательности: лишние позиции не усредняются.
  const truncated = meanPoolAndNormalize(
    { type: 'float', dims: [1, 2, 2], data: Float32Array.from([1, 0, 3, 0]) },
    2,
    1,
  );
  assert.deepEqual(truncated, [1, 0]);

  // 2D [1, hidden] — уже sentence embedding, только нормализация.
  const ready = meanPoolAndNormalize({ type: 'float', dims: [1, 2], data: Float32Array.from([3, 4]) }, 2, 1);
  assert.ok(Math.abs(ready[0]! - 0.6) < 1e-9);
  assert.ok(Math.abs(ready[1]! - 0.8) < 1e-9);

  assert.throws(
    () => meanPoolAndNormalize({ type: 'float', dims: [1, 1, 1536], data: new Float32Array(1536) }, 768, 1),
    EmbeddingError,
  );
});

test('LocalOnnxEmbeddingClient: query:/passage: префиксы, лимит 512, checksum/revision/manifest, readiness по локальной модели', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-e5-'));
  const restoreOrt = installFakeOnnxRuntime();
  try {
    fs.writeFileSync(
      `${dir}/vocab.txt`,
      ['[PAD]', '[UNK]', '[CLS]', '[SEP]', 'query', 'passage', 'hello', 'world', ':', 'readiness'].join('\n'),
      'utf8',
    );
    fs.mkdirSync(`${dir}/onnx`, { recursive: true });
    // Оба формата лежат в артефакте; выбранный quantized должен иметь приоритет.
    fs.writeFileSync(`${dir}/onnx/model.onnx`, Buffer.from('historical-fp32-model-should-not-be-used'));
    const modelBytes = Buffer.from('local-e5-quantized-onnx-model-for-unit-test');
    fs.writeFileSync(`${dir}/onnx/model_quantized.onnx`, modelBytes);
    const sha = createHash('sha256').update(modelBytes).digest('hex');
    fs.writeFileSync(
      `${dir}/manifest.json`,
      JSON.stringify({
        model: 'intfloat/multilingual-e5-base',
        revision: 'rev-test',
        sha256: sha,
        dimensions: 768,
        file: 'onnx/model_quantized.onnx',
      }),
      'utf8',
    );
    const config = fakeConfig({
      EMBEDDING_MODEL_PATH: dir,
      EMBEDDING_MODEL_REVISION: undefined,
      EMBEDDING_MODEL_SHA256: undefined,
    });
    const client = new LocalOnnxEmbeddingClient(config);
    const readiness = await client.readiness();
    assert.equal(readiness.ok, true, readiness.error);
    assert.equal(readiness.provider, 'local');
    assert.equal(readiness.model, 'intfloat/multilingual-e5-base');
    assert.equal(readiness.dimensions, 768);
    assert.equal(readiness.revision, 'rev-test');
    assert.equal(readiness.checksum, sha);
    assert.ok(
      (readiness.path ?? '').replace(/\\/g, '/').endsWith('onnx/model_quantized.onnx'),
      'manifest.file выбирает quantized, а не fp32',
    );

    ortInputs.length = 0;
    const query = await client.embed(['hello'], { purpose: 'query' });
    const passage = await client.embed(['hello'], { purpose: 'passage' });
    assert.equal(query.vectors[0]!.length, 768);
    assert.equal(passage.vectors[0]!.length, 768);
    assert.ok(Math.abs(query.vectors[0]![0]! - Math.sqrt(1 / 5)) < 1e-6);
    assert.ok(Math.abs(query.vectors[0]![1]! - Math.sqrt(4 / 5)) < 1e-6);
    const queryIds = ortInputs[0]!;
    const passageIds = ortInputs[1]!;
    assert.ok(queryIds.includes(4) && !queryIds.includes(5), 'query: должен дать токен query, не passage');
    assert.ok(passageIds.includes(5) && !passageIds.includes(4), 'passage: должен дать токен passage, не query');

    await client.embed(['hello '.repeat(600)], { purpose: 'passage' });
    assert.equal(ortInputs[2]!.length, 512, 'лимит 512 токенов включает префикс и спецтокены');
    assert.equal(ortInputs[2]![0], 2, 'CLS');
    assert.equal(ortInputs[2]![511], 3, 'SEP');

    // Checksum локальной модели обязателен и проверяется до выдачи вектора.
    const bad = new LocalOnnxEmbeddingClient(
      fakeConfig({ EMBEDDING_MODEL_PATH: dir, EMBEDDING_MODEL_SHA256: '0'.repeat(64) }),
    );
    const badReadiness = await bad.readiness();
    assert.equal(badReadiness.ok, false);
    assert.match(badReadiness.error ?? '', /Checksum/i);
    await assert.rejects(() => bad.embed(['hello'], { purpose: 'query' }), /Checksum/i);

    // Без manifest файл выбирается через EMBEDDING_MODEL_FILE.
    fs.rmSync(`${dir}/manifest.json`, { force: true });
    const envSelected = new LocalOnnxEmbeddingClient(
      fakeConfig({
        EMBEDDING_MODEL_PATH: dir,
        EMBEDDING_MODEL_FILE: 'onnx/model_quantized.onnx',
        EMBEDDING_MODEL_REVISION: 'rev-env',
        EMBEDDING_MODEL_SHA256: sha,
      }),
    );
    const envReadiness = await envSelected.readiness();
    assert.equal(envReadiness.ok, true, envReadiness.error);
    assert.equal(envReadiness.revision, 'rev-env');
    assert.equal(envReadiness.checksum, sha);
    assert.ok((envReadiness.path ?? '').replace(/\\/g, '/').endsWith('onnx/model_quantized.onnx'));

    // Без manifest и EMBEDDING_MODEL_FILE fallback предпочитает quantized fp32.
    const fallback = new LocalOnnxEmbeddingClient(
      fakeConfig({
        EMBEDDING_MODEL_PATH: dir,
        EMBEDDING_MODEL_SHA256: sha,
        EMBEDDING_MODEL_FILE: undefined,
      }),
    );
    const fallbackReadiness = await fallback.readiness();
    assert.equal(fallbackReadiness.ok, true, fallbackReadiness.error);
    assert.ok((fallbackReadiness.path ?? '').replace(/\\/g, '/').endsWith('onnx/model_quantized.onnx'));

    // EMBEDDING_MODEL_PATH может указывать прямо на onnx/model_quantized.onnx:
    // manifest/tokenizer находятся в корне артефакта.
    fs.writeFileSync(
      `${dir}/manifest.json`,
      JSON.stringify({
        model: 'intfloat/multilingual-e5-base',
        revision: 'rev-test',
        sha256: sha,
        dimensions: 768,
        file: 'onnx/model_quantized.onnx',
      }),
      'utf8',
    );
    const directFile = new LocalOnnxEmbeddingClient(
      fakeConfig({
        EMBEDDING_MODEL_PATH: path.join(dir, 'onnx', 'model_quantized.onnx'),
        EMBEDDING_MODEL_FILE: undefined,
        EMBEDDING_MODEL_REVISION: undefined,
        EMBEDDING_MODEL_SHA256: undefined,
      }),
    );
    const directReadiness = await directFile.readiness();
    assert.equal(directReadiness.ok, true, directReadiness.error);
    assert.equal(directReadiness.checksum, sha);

    // Манифест с другой моделью/размерностью не принимается.
    fs.writeFileSync(
      `${dir}/manifest.json`,
      JSON.stringify({
        model: 'other-model',
        revision: 'rev-test',
        sha256: sha,
        dimensions: 768,
        file: 'onnx/model_quantized.onnx',
      }),
      'utf8',
    );
    const wrongModel = new LocalOnnxEmbeddingClient(
      fakeConfig({ EMBEDDING_MODEL_PATH: dir, EMBEDDING_MODEL_REVISION: undefined, EMBEDDING_MODEL_SHA256: undefined }),
    );
    const wrongReadiness = await wrongModel.readiness();
    assert.equal(wrongReadiness.ok, false);
    assert.match(wrongReadiness.error ?? '', /EMBEDDING_MODEL/);
  } finally {
    restoreOrt();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('config: production local/fake без OPENAI_API_KEY и OPENAI_EMBEDDING_*, размерность только 768', () => {
  const base = {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgres://user:pass@localhost:5432/reels',
    JWT_SECRET: 'x'.repeat(40),
    LLM_PROVIDER: 'deepseek',
    LLM_API_KEY: 'deepseek-test-key',
    S3_ENDPOINT: 'http://minio:9000',
    S3_ACCESS_KEY_ID: 'test-access',
    S3_SECRET_ACCESS_KEY: 'test-secret',
    EMBEDDING_PROVIDER: 'local',
    EMBEDDING_MODEL_PATH: '/app/models/multilingual-e5-base',
    EMBEDDING_MODEL_FILE: 'onnx/model_quantized.onnx',
    EMBEDDING_MODEL_SHA256: 'df7a9a29309e3ad491e1783adf8baee710262cc06079c7cbab63c630277fac94',
  };
  const local = loadConfig(base);
  assert.equal(local.EMBEDDING_PROVIDER, 'local');
  assert.equal(local.EMBEDDING_MODEL, 'intfloat/multilingual-e5-base');
  assert.equal(local.EMBEDDING_DIMENSIONS, 768);
  assert.equal(local.EMBEDDING_MAX_TOKENS, 512);
  assert.equal(local.EMBEDDING_MODEL_FILE, 'onnx/model_quantized.onnx');
  assert.equal(
    local.EMBEDDING_MODEL_SHA256,
    'df7a9a29309e3ad491e1783adf8baee710262cc06079c7cbab63c630277fac94',
    'production pin — SHA quantized onnx/model_quantized.onnx',
  );
  assert.deepEqual(local.configIssues, [], 'production local не требует OPENAI_API_KEY/OPENAI_EMBEDDING_*');

  const fake = loadConfig({ ...base, EMBEDDING_PROVIDER: 'fake' });
  assert.equal(fake.EMBEDDING_PROVIDER, 'fake');
  assert.ok(fake.configIssues.some((issue) => issue.includes('EMBEDDING_PROVIDER=fake')));

  // Корневой env-пример (не .env) согласован с выбранным quantized-пином.
  const envExample = fs.readFileSync(path.resolve(process.cwd(), '../../.env.example'), 'utf8');
  assert.match(envExample, /^EMBEDDING_MODEL_FILE=onnx\/model_quantized\.onnx$/m);
  assert.match(
    envExample,
    /^EMBEDDING_MODEL_SHA256=df7a9a29309e3ad491e1783adf8baee710262cc06079c7cbab63c630277fac94$/m,
  );
  assert.match(envExample, /^EMBEDDING_MODEL_REVISION=1ec9243030a27d1a115d5c340572074c125b58b2$/m);
  assert.ok(!envExample.includes('EMBEDDING_MODEL_SHA256=84a4d426'), 'fp32 SHA не должен быть активным пином');
});

test('FakeEmbeddingClient: 768, префиксы query/passage влияют на вектор, стоимость 0', async () => {
  const config = fakeConfig({
    EMBEDDING_PROVIDER: 'fake',
    EMBEDDING_MODEL: 'intfloat/multilingual-e5-base',
    EMBEDDING_DIMENSIONS: 768,
    EMBEDDING_QUERY_PREFIX: 'query: ',
    EMBEDDING_PASSAGE_PREFIX: 'passage: ',
  });
  const fake = new FakeEmbeddingClient(config);
  assert.equal(fake.dimensions, 768);
  const result = await fake.embed(['текст'], { purpose: 'query' });
  assert.equal(result.vectors[0]!.length, 768);
  assert.equal(fake.estimateCostUsd(result.tokens), 0);
  const passage = await fake.embed(['текст'], { purpose: 'passage' });
  assert.notDeepEqual(result.vectors[0], passage.vectors[0]);
  assert.ok((fake.countTokens?.('текст', 'passage') ?? 0) >= 1);
  const readiness = await fake.readiness();
  assert.equal(readiness.ok, true);
});
