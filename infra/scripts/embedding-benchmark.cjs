#!/usr/bin/env node
'use strict';

// Standalone diagnostic benchmark for the local e5-base ONNX model.
// Runs inside the throw-away diagnostic image (infra/Dockerfile.embedding-bench),
// never inside production API/worker containers. It has no app/business logic:
// it loads the pinned model + tokenizer, measures cold session load, RSS/peak
// RSS, CPU and p50/p95 latency for a short query and a 512-token passage, and
// performs a small quality sanity check (relevant passage must rank above an
// unrelated one). Output is a single JSON document on stdout.
//
// Required env:
//   BENCH_MODEL_DIR      model artifact root (default /bench/model)
//   BENCH_MODEL_FILE     onnx/model_quantized.onnx (selected) or fp32 for comparison
// Optional env:
//   BENCH_LABEL          fp32|quantized (for the report)
//   BENCH_THREADS        ONNX intra-op threads (default 2, matches production default)
//   BENCH_QUERY_ITERS    default 30
//   BENCH_PASSAGE_ITERS  default 10
//   BENCH_WARMUP         default 5
//   BENCH_MAX_TOKENS     default 512
//   BENCH_E5_DIMENSIONS  default 768

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { performance } = require('node:perf_hooks');

const modelDir = process.env.BENCH_MODEL_DIR || '/bench/model';
const modelFileRel = process.env.BENCH_MODEL_FILE || 'onnx/model_quantized.onnx';
const label = process.env.BENCH_LABEL || 'unknown';
const threads = Number(process.env.BENCH_THREADS || 2);
const queryIters = Number(process.env.BENCH_QUERY_ITERS || 30);
const passageIters = Number(process.env.BENCH_PASSAGE_ITERS || 10);
const warmup = Number(process.env.BENCH_WARMUP || 5);
const maxTokens = Number(process.env.BENCH_MAX_TOKENS || 512);
const expectedDimensions = Number(process.env.BENCH_E5_DIMENSIONS || 768);
const modelFile = path.resolve(modelDir, modelFileRel);

function readProcStatus() {
  try {
    const text = fs.readFileSync('/proc/self/status', 'utf8');
    const valueMb = (key) => {
      const match = text.match(new RegExp(`^${key}:\\s+(\\d+)\\s+kB$`, 'm'));
      return match ? Number(match[1]) / 1024 : null;
    };
    const count = (key) => {
      const match = text.match(new RegExp(`^${key}:\\s+(\\d+)\\s*$`, 'm'));
      return match ? Number(match[1]) : null;
    };
    return {
      rss_mb: valueMb('VmRSS'),
      peak_rss_mb: valueMb('VmHWM'),
      threads: count('Threads'),
    };
  } catch {
    return { rss_mb: null, peak_rss_mb: null, threads: null };
  }
}

function dirBytes(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += dirBytes(full);
    else if (entry.isFile()) total += fs.statSync(full).size;
  }
  return total;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

// ---------------------------------------------------------------------------
// Minimal local tokenizer (mirrors apps/api/src/ai/local-tokenizer.ts). It is
// duplicated here so the diagnostic image needs neither app source nor network.
// ---------------------------------------------------------------------------
class UnigramTokenizer {
  constructor(json) {
    const vocab = Array.isArray(json.model?.vocab) ? json.model.vocab : [];
    let maxLen = 1;
    let cls;
    let sep;
    let unk = typeof json.model?.unk_id === 'number' ? json.model.unk_id : 0;
    this.vocab = new Map();
    vocab.forEach((entry, index) => {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string') return;
      const token = entry[0];
      const score = typeof entry[1] === 'number' ? entry[1] : 0;
      this.vocab.set(token, { id: index, score });
      maxLen = Math.max(maxLen, token.length);
      if (token === '<s>' || token === '[CLS]') cls = index;
      if (token === '</s>' || token === '[SEP]') sep = index;
      if (token === '<unk>' || token === '[UNK]') unk = index;
    });
    for (const added of json.added_tokens ?? []) {
      const id = typeof added.id === 'number' ? added.id : undefined;
      const content = added.content;
      if (id === undefined || !content) continue;
      if (content === '<s>' || content === '[CLS]') cls = id;
      if (content === '</s>' || content === '[SEP]') sep = id;
      if (content === '<unk>' || content === '[UNK]') unk = id;
    }
    this.maxTokenChars = Math.min(64, maxLen);
    this.clsId = cls ?? 0;
    this.sepId = sep ?? 2;
    this.unkId = unk;
    this.vocabSize = Math.max(vocab.length, 1);
  }

  segment(text) {
    const normalized = text.normalize('NFKC').replace(/\s+/gu, ' ').trim();
    if (!normalized) return [];
    const chars = [...('▁' + normalized).replace(/ /gu, '▁')];
    const n = chars.length;
    const best = new Array(n + 1).fill(null);
    best[0] = { score: 0, prev: -1, id: -1 };
    for (let i = 0; i < n; i++) {
      const state = best[i];
      if (!state) continue;
      let matched = false;
      const maxLen = Math.min(this.maxTokenChars, n - i);
      for (let len = maxLen; len >= 1; len--) {
        const piece = chars.slice(i, i + len).join('');
        const entry = this.vocab.get(piece);
        if (!entry) continue;
        matched = true;
        const candidate = { score: state.score + entry.score, prev: i, id: entry.id };
        const existing = best[i + len];
        if (!existing || candidate.score > existing.score) best[i + len] = candidate;
      }
      if (!matched) {
        const candidate = { score: state.score - 100, prev: i, id: this.unkId };
        const existing = best[i + 1];
        if (!existing || candidate.score > existing.score) best[i + 1] = candidate;
      }
    }
    const ids = [];
    let cursor = n;
    while (cursor > 0) {
      const state = best[cursor];
      if (!state) break;
      ids.push(state.id);
      cursor = state.prev;
    }
    return ids.reverse();
  }

  encode(text, maxTokensValue) {
    const limit = Math.max(2, maxTokensValue);
    const content = this.segment(text).slice(0, Math.max(0, limit - 2));
    return [this.clsId, ...content, this.sepId];
  }
}

class WordPieceTokenizer {
  constructor(vocab, lowercase) {
    this.vocab = vocab;
    this.lowercase = lowercase;
    this.clsId = vocab.get('[CLS]') ?? 101;
    this.sepId = vocab.get('[SEP]') ?? 102;
    this.unkId = vocab.get('[UNK]') ?? 100;
    this.vocabSize = vocab.size;
  }

  basicTokenize(text) {
    let value = text.normalize('NFKC');
    if (this.lowercase) value = value.toLowerCase();
    return [...value.matchAll(/[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu)].map((m) => m[0]);
  }

  wordpiece(word) {
    if (!word) return [];
    const direct = this.vocab.get(word);
    if (direct !== undefined) return [direct];
    const ids = [];
    let start = 0;
    while (start < word.length) {
      let end = word.length;
      let found;
      while (start < end) {
        const piece = start > 0 ? `##${word.slice(start, end)}` : word.slice(start, end);
        const id = this.vocab.get(piece);
        if (id !== undefined) {
          found = id;
          break;
        }
        end -= 1;
      }
      if (found === undefined) return [this.unkId];
      ids.push(found);
      start = end;
    }
    return ids.length ? ids : [this.unkId];
  }

  encode(text, maxTokensValue) {
    const limit = Math.max(2, maxTokensValue);
    const ids = [];
    for (const word of this.basicTokenize(text)) {
      for (const id of this.wordpiece(word)) {
        ids.push(id);
        if (ids.length >= limit - 2) break;
      }
      if (ids.length >= limit - 2) break;
    }
    return [this.clsId, ...ids, this.sepId];
  }
}

function loadLocalTokenizer(dir) {
  for (const candidate of [path.join(dir, 'tokenizer.json'), path.join(dir, 'onnx', 'tokenizer.json')]) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const json = JSON.parse(fs.readFileSync(candidate, 'utf8'));
      if (json.model?.type === 'WordPiece') {
        const vocab = new Map();
        if (json.model?.vocab && typeof json.model.vocab === 'object' && !Array.isArray(json.model.vocab)) {
          for (const [token, id] of Object.entries(json.model.vocab)) {
            if (typeof id === 'number') vocab.set(token, id);
          }
        } else {
          const vocabFile = path.join(path.dirname(candidate), 'vocab.txt');
          if (fs.existsSync(vocabFile)) {
            fs.readFileSync(vocabFile, 'utf8').split(/\r?\n/).forEach((line, index) => {
              const token = line.split('\t')[0] ?? line;
              if (token) vocab.set(token, index);
            });
          }
        }
        return new WordPieceTokenizer(vocab, true);
      }
      return new UnigramTokenizer(json);
    } catch {
      // try next candidate
    }
  }
  throw new Error(`tokenizer.json/vocab.txt not found in ${dir}`);
}

// ---------------------------------------------------------------------------
// ONNX helpers (same shape/mean-pooling/L2-normalization as the provider).
// ---------------------------------------------------------------------------
function buildFeeds(ort, session, ids) {
  const dims = [1, ids.length];
  const big = BigInt64Array.from(ids.map((id) => BigInt(id)));
  const feeds = {};
  const names = session.inputNames;
  if (names.includes('input_ids')) feeds.input_ids = new ort.Tensor('int64', big, dims);
  else feeds[names[0] ?? 'input_ids'] = new ort.Tensor('int64', big, dims);
  if (names.includes('attention_mask')) {
    feeds.attention_mask = new ort.Tensor('int64', BigInt64Array.from(ids.map(() => 1n)), dims);
  }
  if (names.includes('token_type_ids')) {
    feeds.token_type_ids = new ort.Tensor('int64', BigInt64Array.from(ids.map(() => 0n)), dims);
  }
  return feeds;
}

function meanPoolAndNormalize(tensor, tokenCount) {
  const dims = tensor.dims;
  const data = tensor.data;
  if (dims.length === 2) {
    const hidden = dims[1] ?? dims[0] ?? 0;
    const vector = [];
    for (let i = 0; i < hidden; i++) vector.push(Number(data[i] ?? 0));
    if (vector.length !== expectedDimensions) throw new Error(`dimension ${vector.length}, expected ${expectedDimensions}`);
    return l2Normalize(vector);
  }
  if (dims.length !== 3) throw new Error('unsupported ONNX output shape');
  const seq = dims[1] ?? 0;
  const hidden = dims[2] ?? 0;
  if (hidden !== expectedDimensions) throw new Error(`dimension ${hidden}, expected ${expectedDimensions}`);
  const vector = new Array(hidden).fill(0);
  const used = Math.min(seq, tokenCount);
  for (let pos = 0; pos < used; pos++) {
    for (let h = 0; h < hidden; h++) vector[h] += Number(data[pos * hidden + h] ?? 0);
  }
  const denom = Math.max(used, 1);
  for (let h = 0; h < hidden; h++) vector[h] /= denom;
  return l2Normalize(vector);
}

function l2Normalize(vector) {
  let norm = 0;
  for (const value of vector) norm += value * value;
  norm = Math.sqrt(norm);
  if (norm === 0 || !Number.isFinite(norm)) return vector;
  return vector.map((value) => value / norm);
}

function cosine(a, b) {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}

function summarize(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const sum = values.reduce((acc, value) => acc + value, 0);
  return {
    n: values.length,
    min_ms: sorted[0] ?? null,
    p50_ms: percentile(sorted, 50),
    p95_ms: percentile(sorted, 95),
    max_ms: sorted[sorted.length - 1] ?? null,
    mean_ms: values.length ? sum / values.length : null,
  };
}

const QUERY_TEXT = 'Как справиться с тревогой перед публичным выступлением?';
const GOOD_PASSAGE = 'Глубокое дыхание, подготовка и репетиция помогают снизить тревогу перед выступлением.';
const BAD_PASSAGE = 'Для борща нужны свёкла, капуста, картофель, морковь и немного уксуса.';
const PASSAGE_BASE =
  'Психотерапия и практики осознанности помогают человеку замечать тревожные мысли, ' +
  'снижать напряжение в теле и постепенно возвращаться к обычной жизни. ' +
  'Сон, режим дня и поддержка близких также важны для эмоционального равновесия. ' +
  'Специалист помогает разобраться в причинах страха и выработать реалистичные шаги. ';

async function main() {
  if (!fs.existsSync(modelFile)) throw new Error(`model file not found: ${modelFile}`);
  const ort = require('onnxruntime-node');
  if (!ort || !ort.InferenceSession || !ort.Tensor) throw new Error('onnxruntime-node is not loadable');

  const beforeLoad = readProcStatus();
  const tokenizerStarted = performance.now();
  const tokenizer = loadLocalTokenizer(modelDir);
  const tokenizerLoadMs = performance.now() - tokenizerStarted;

  // Build a passage long enough to hit the 512-token limit (including prefix).
  let passageText = PASSAGE_BASE;
  for (let guard = 0; guard < 100; guard++) {
    if (tokenizer.encode(`passage: ${passageText}`, maxTokens).length >= maxTokens) break;
    passageText += ' ' + PASSAGE_BASE;
  }

  const sessionStarted = performance.now();
  const session = await ort.InferenceSession.create(modelFile, {
    executionProviders: ['cpu'],
    intraOpNumThreads: threads,
    interOpNumThreads: 1,
    graphOptimizationLevel: 'all',
  });
  const coldSessionLoadMs = performance.now() - sessionStarted;
  const afterLoad = readProcStatus();

  async function embedText(prefix, text) {
    const ids = tokenizer.encode(`${prefix}${text}`, maxTokens);
    const feeds = buildFeeds(ort, session, ids);
    const output = await session.run(feeds);
    const preferred =
      output.last_hidden_state ?? output.sentence_embedding ?? output[session.outputNames[0] ?? 'last_hidden_state'] ?? Object.values(output)[0];
    if (!preferred) throw new Error('model returned no output');
    return { vector: meanPoolAndNormalize(preferred, ids.length), tokens: ids.length };
  }

  async function measure(prefix, text, iterations) {
    for (let i = 0; i < warmup; i++) await embedText(prefix, text);
    const times = [];
    const cpuBefore = process.cpuUsage();
    const wallBefore = performance.now();
    for (let i = 0; i < iterations; i++) {
      const started = performance.now();
      await embedText(prefix, text);
      times.push(performance.now() - started);
    }
    const wallMs = performance.now() - wallBefore;
    const cpu = process.cpuUsage(cpuBefore);
    const cpuMs = (cpu.user + cpu.system) / 1000;
    return {
      token_count: tokenizer.encode(`${prefix}${text}`, maxTokens).length,
      ...summarize(times),
      wall_ms_total: wallMs,
      cpu_user_ms: cpu.user / 1000,
      cpu_system_ms: cpu.system / 1000,
      cpu_ms_total: cpuMs,
      cpu_percent_of_wall: wallMs > 0 ? (cpuMs / wallMs) * 100 : null,
    };
  }

  const query = await measure('query: ', QUERY_TEXT, queryIters);
  const passage = await measure('passage: ', passageText, passageIters);

  const queryEmbedding = (await embedText('query: ', QUERY_TEXT)).vector;
  const goodEmbedding = (await embedText('passage: ', GOOD_PASSAGE)).vector;
  const badEmbedding = (await embedText('passage: ', BAD_PASSAGE)).vector;
  const goodScore = cosine(queryEmbedding, goodEmbedding);
  const badScore = cosine(queryEmbedding, badEmbedding);

  const end = readProcStatus();
  const modelFileBytes = fs.statSync(modelFile).size;
  const tokenizerPath = fs.existsSync(path.join(modelDir, 'tokenizer.json'))
    ? path.join(modelDir, 'tokenizer.json')
    : path.join(modelDir, 'onnx', 'tokenizer.json');

  let ortVersion = null;
  try {
    ortVersion = JSON.parse(
      fs.readFileSync(path.join(path.dirname(require.resolve('onnxruntime-node/package.json'))), 'package.json'),
    ).version;
  } catch {
    // optional
  }

  const result = {
    label,
    node: process.version,
    platform: `${process.platform}/${process.arch}`,
    cpu_count_visible: os.cpus().length,
    onnxruntime_node: ortVersion,
    onnx_threads: threads,
    model_dir: modelDir,
    model_file: modelFile,
    model_file_bytes: modelFileBytes,
    tokenizer_file_bytes: fs.existsSync(tokenizerPath) ? fs.statSync(tokenizerPath).size : null,
    model_dir_bytes: dirBytes(modelDir),
    tokenizer_kind: tokenizer.constructor.name,
    tokenizer_vocab_size: tokenizer.vocabSize,
    tokenizer_load_ms: tokenizerLoadMs,
    cold_session_load_ms: coldSessionLoadMs,
    input_names: session.inputNames,
    output_names: session.outputNames,
    rss_mb_before_load: beforeLoad.rss_mb,
    rss_mb_after_load: afterLoad.rss_mb,
    peak_rss_mb_after_load: afterLoad.peak_rss_mb,
    rss_mb_end: end.rss_mb,
    peak_rss_mb_end: end.peak_rss_mb,
    threads_at_end: end.threads,
    query,
    passage,
    quality: {
      query: QUERY_TEXT,
      relevant_cosine: goodScore,
      unrelated_cosine: badScore,
      relevant_ranks_higher: goodScore > badScore,
    },
  };
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

main().catch((error) => {
  console.error(`embedding-benchmark: ${error && error.message ? error.message : String(error)}`);
  process.exit(1);
});
