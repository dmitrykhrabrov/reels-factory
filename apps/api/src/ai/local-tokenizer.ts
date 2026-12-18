import fs from 'node:fs';

/**
 * Локальный токенизатор e5-base (intfloat/multilingual-e5-base).
 *
 * Модель использует tokenizer.json (Unigram/XLM-R) либо vocab.txt (WordPiece).
 * Реализация без сетевых зависимостей и без Hugging Face в рантайме: файлы
 * читаются только из локального артефакта модели. Поддерживаются:
 *  - Unigram (sentencepiece-подобная Viterbi-сегментация, маркер ▁);
 *  - WordPiece (BERT-подобная, ##-продолжения).
 * Токенизация точная настолько, насколько это задаёт локальный vocab модели;
 * для e5-base используется tokenizer.json из закреплённого артефакта.
 */

export type TokenizerKind = 'unigram' | 'wordpiece';

export interface LocalTokenizer {
  readonly kind: TokenizerKind;
  readonly vocabSize: number;
  readonly clsId: number;
  readonly sepId: number;
  readonly unkId: number;
  encode(text: string, maxTokens: number): number[];
}

interface TokenizerJson {
  model?: {
    type?: string;
    vocab?: unknown;
    unk_id?: number;
  };
  added_tokens?: Array<{ id?: number; content?: string }>;
  normalizer?: unknown;
  pre_tokenizer?: unknown;
}

class UnigramTokenizer implements LocalTokenizer {
  readonly kind = 'unigram' as const;
  readonly clsId: number;
  readonly sepId: number;
  readonly unkId: number;
  readonly vocabSize: number;
  private readonly vocab = new Map<string, { id: number; score: number }>();
  private readonly maxTokenChars: number;

  constructor(json: TokenizerJson) {
    const vocab = Array.isArray(json.model?.vocab) ? (json.model!.vocab as unknown[]) : [];
    let maxLen = 1;
    let cls: number | undefined;
    let sep: number | undefined;
    let unk = typeof json.model?.unk_id === 'number' ? json.model.unk_id : 0;
    vocab.forEach((entry, index) => {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string') return;
      const token = entry[0];
      const score = typeof entry[1] === 'number' ? entry[1] : 0;
      const id = index;
      this.vocab.set(token, { id, score });
      maxLen = Math.max(maxLen, token.length);
      if (token === '<s>' || token === '[CLS]') cls = id;
      if (token === '</s>' || token === '[SEP]') sep = id;
      if (token === '<unk>' || token === '[UNK]') unk = id;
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

  private segment(text: string): number[] {
    // SentencePiece-подобная подготовка: NFKC, пробел → ▁, ведущий ▁.
    const normalized = text.normalize('NFKC').replace(/\s+/gu, ' ').trim();
    if (!normalized) return [];
    const chars = [...('▁' + normalized).replace(/ /gu, '▁')];
    const n = chars.length;
    // Viterbi: best[i] = { score, prev, id }.
    const best: Array<{ score: number; prev: number; id: number } | null> = new Array(n + 1).fill(null);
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
    const ids: number[] = [];
    let cursor = n;
    while (cursor > 0) {
      const state = best[cursor];
      if (!state) break;
      ids.push(state.id);
      cursor = state.prev;
    }
    return ids.reverse();
  }

  encode(text: string, maxTokens: number): number[] {
    const limit = Math.max(2, maxTokens);
    const content = this.segment(text).slice(0, Math.max(0, limit - 2));
    return [this.clsId, ...content, this.sepId];
  }
}

class WordPieceTokenizer implements LocalTokenizer {
  readonly kind = 'wordpiece' as const;
  readonly clsId: number;
  readonly sepId: number;
  readonly unkId: number;
  readonly vocabSize: number;
  private readonly vocab: Map<string, number>;
  private readonly lowercase: boolean;

  constructor(vocab: Map<string, number>, options: { lowercase: boolean; clsId?: number; sepId?: number; unkId?: number }) {
    this.vocab = vocab;
    this.lowercase = options.lowercase;
    this.clsId = options.clsId ?? vocab.get('[CLS]') ?? 101;
    this.sepId = options.sepId ?? vocab.get('[SEP]') ?? 102;
    this.unkId = options.unkId ?? vocab.get('[UNK]') ?? 100;
    this.vocabSize = vocab.size;
  }

  private basicTokenize(text: string): string[] {
    let value = text.normalize('NFKC');
    if (this.lowercase) value = value.toLowerCase();
    // Пунктуация — отдельные токены (BERT).
    const words: string[] = [];
    const re = /[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu;
    for (const match of value.matchAll(re)) words.push(match[0]);
    return words;
  }

  private wordpiece(word: string): number[] {
    if (word.length === 0) return [];
    const direct = this.vocab.get(word);
    if (direct !== undefined) return [direct];
    const ids: number[] = [];
    let start = 0;
    let failed = false;
    while (start < word.length) {
      let end = word.length;
      let found: number | undefined;
      while (start < end) {
        const piece = start > 0 ? `##${word.slice(start, end)}` : word.slice(start, end);
        const id = this.vocab.get(piece);
        if (id !== undefined) {
          found = id;
          break;
        }
        end -= 1;
      }
      if (found === undefined) {
        failed = true;
        break;
      }
      ids.push(found);
      start = end;
    }
    if (failed || ids.length === 0) return [this.unkId];
    return ids;
  }

  encode(text: string, maxTokens: number): number[] {
    const limit = Math.max(2, maxTokens);
    const ids: number[] = [];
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

function loadVocabTxt(filePath: string): Map<string, number> {
  const text = fs.readFileSync(filePath, 'utf8');
  const map = new Map<string, number>();
  let index = 0;
  for (const line of text.split(/\r?\n/)) {
    const token = line.split('\t')[0] ?? line;
    if (!token) continue;
    map.set(token, index);
    index += 1;
  }
  return map;
}

function tokenizerFromJson(json: TokenizerJson, filePath: string): LocalTokenizer {
  const type = json.model?.type;
  const dir = filePath.replace(/[\\/][^\\/]+$/, '');
  if (type === 'WordPiece') {
    let vocab = new Map<string, number>();
    if (json.model?.vocab && typeof json.model.vocab === 'object' && !Array.isArray(json.model.vocab)) {
      for (const [token, id] of Object.entries(json.model.vocab as Record<string, unknown>)) {
        if (typeof id === 'number') vocab.set(token, id);
      }
    } else if (fs.existsSync(`${dir}/vocab.txt`)) {
      vocab = loadVocabTxt(`${dir}/vocab.txt`);
    }
    return new WordPieceTokenizer(vocab, { lowercase: true });
  }
  return new UnigramTokenizer(json);
}

/**
 * Загружает токенизатор из локального каталога модели: tokenizer.json или vocab.txt.
 * Сеть не используется.
 */
export function loadLocalTokenizer(modelDir: string): LocalTokenizer {
  const candidates = [`${modelDir}/tokenizer.json`, `${modelDir}/onnx/tokenizer.json`];
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const json = JSON.parse(fs.readFileSync(candidate, 'utf8')) as TokenizerJson;
      return tokenizerFromJson(json, candidate);
    } catch {
      // Пробуем следующий кандидат.
    }
  }
  const vocabCandidates = [`${modelDir}/vocab.txt`, `${modelDir}/onnx/vocab.txt`];
  for (const candidate of vocabCandidates) {
    if (!fs.existsSync(candidate)) continue;
    const vocab = loadVocabTxt(candidate);
    return new WordPieceTokenizer(vocab, { lowercase: true });
  }
  throw new Error('Токенизатор модели не найден (tokenizer.json/vocab.txt)');
}

export interface TokenizerInspection {
  kind: TokenizerKind;
  vocabSize: number;
  clsId: number;
  sepId: number;
  unkId: number;
}

export function inspectLocalTokenizer(tokenizer: LocalTokenizer): TokenizerInspection {
  return {
    kind: tokenizer.kind,
    vocabSize: tokenizer.vocabSize,
    clsId: tokenizer.clsId,
    sepId: tokenizer.sepId,
    unkId: tokenizer.unkId,
  };
}
