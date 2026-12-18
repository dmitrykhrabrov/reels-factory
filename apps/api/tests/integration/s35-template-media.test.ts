import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  createRuntime,
  hasDatabase,
  http,
  httpMultipart,
  login,
  resetDatabase,
  testBaseUrl,
  TEST_AUTHOR,
  TEST_OWNER,
} from '../support/harness';
import { hasMediaBinaries } from '../support/media-fixtures';
import {
  generateImage,
  generateVideo,
  makeTempMediaDir,
  templateMediaForm,
} from '../support/s35-fixtures';

const skip = !hasDatabase || !hasMediaBinaries();

async function rawGet(
  baseUrl: string,
  url: string,
  token: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; headers: Headers; body: Buffer }> {
  const response = await fetch(`${baseUrl}${url}`, {
    headers: { authorization: `Bearer ${token}`, ...headers },
  });
  return { status: response.status, headers: response.headers, body: Buffer.from(await response.arrayBuffer()) };
}

test(
  'S3.5 template-media: owner upload/права/checksum/приватный S3/list/file/Range/архив; author 403; идемпотентность',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime();
    t.after(() => runtime.close());
    const app = runtime.app;
    const baseUrl = testBaseUrl(app);
    const ownerToken = await login(app, TEST_OWNER);
    const authorToken = await login(app, TEST_AUTHOR);
    const dir = makeTempMediaDir('reels-s35-media-');
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

    const imagePath = path.join(dir, 'photo.png');
    assert.equal(generateImage(imagePath, 64, 64), true, 'ffmpeg генерирует PNG-фикстуру');
    const image = fs.readFileSync(imagePath);

    // author не управляет медиа.
    const authorUpload = await httpMultipart(app, {
      url: '/v1/template-media',
      token: authorToken,
      form: templateMediaForm({ buffer: image, filename: 'photo.png', mime: 'image/png', kind: 'photo' }),
      idempotencyKey: randomUUID(),
    });
    assert.equal(authorUpload.status, 403);

    // Валидное фото: kind/права/checksum/status, приватное хранилище.
    const uploadKey = randomUUID();
    const uploadForm = templateMediaForm({
      buffer: image,
      filename: 'photo.png',
      mime: 'image/png',
      kind: 'photo',
      rights: 'own',
      rightsBasis: 'Собственное синтетическое изображение',
      rightsConfirmed: true,
    });
    const uploaded = await httpMultipart(app, {
      url: '/v1/template-media',
      token: ownerToken,
      form: uploadForm,
      idempotencyKey: uploadKey,
    });
    assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
    assert.equal(uploaded.body.kind, 'photo');
    assert.equal(uploaded.body.status, 'active');
    assert.match(uploaded.body.checksum, /^[0-9a-f]{64}$/);
    assert.ok(uploaded.body.trace_id);
    const mediaId = uploaded.body.id as string;

    const replay = await httpMultipart(app, {
      url: '/v1/template-media',
      token: ownerToken,
      form: templateMediaForm({
        buffer: image,
        filename: 'photo.png',
        mime: 'image/png',
        kind: 'photo',
        rights: 'own',
        rightsBasis: 'Собственное синтетическое изображение',
        rightsConfirmed: true,
      }),
      idempotencyKey: uploadKey,
    });
    assert.equal(replay.status, 201);
    assert.equal(replay.body.id, mediaId, 'повтор загрузки с тем же Idempotency-Key не создал дубль');

    const conflict = await httpMultipart(app, {
      url: '/v1/template-media',
      token: ownerToken,
      form: templateMediaForm({
        buffer: image,
        filename: 'photo.png',
        mime: 'image/png',
        kind: 'meme',
        rights: 'own',
        rightsBasis: 'Другой payload',
        rightsConfirmed: true,
      }),
      idempotencyKey: uploadKey,
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.error.code, 'IDEMPOTENCY_CONFLICT');

    const noRights = await httpMultipart(app, {
      url: '/v1/template-media',
      token: ownerToken,
      form: templateMediaForm({
        buffer: image,
        filename: 'photo.png',
        mime: 'image/png',
        kind: 'photo',
        rightsConfirmed: false,
      }),
      idempotencyKey: randomUUID(),
    });
    assert.equal(noRights.status, 201, 'загрузка без подтверждённых прав допустима, но использование запрещено');
    const noRightsId = noRights.body.id as string;

    // Метаданные: без storage_key/публичного URL.
    const meta = await http(app, { method: 'GET', url: `/v1/template-media/${mediaId}`, token: ownerToken });
    assert.equal(meta.status, 200);
    assert.equal(meta.body.kind, 'photo');
    assert.equal(meta.body.mime, 'image/png');
    assert.equal(meta.body.width, 64);
    assert.equal(meta.body.height, 64);
    assert.equal(meta.body.duration_sec, null);
    assert.equal(meta.body.size, image.length);
    assert.equal(meta.body.rights_confirmed, true);
    assert.ok(!('storage_key' in meta.body), 'storage_key не отдаётся наружу');
    assert.ok(!JSON.stringify(meta.body).includes('templates/'), 'внутренний ключ S3 не утекает');

    const authorMeta = await http(app, { method: 'GET', url: `/v1/template-media/${mediaId}`, token: authorToken });
    assert.equal(authorMeta.status, 403);
    const authorList = await http(app, { method: 'GET', url: '/v1/template-media', token: authorToken });
    assert.equal(authorList.status, 403);

    const list = await http(app, {
      method: 'GET',
      url: '/v1/template-media?kind=photo&status=active&limit=1',
      token: ownerToken,
    });
    assert.equal(list.status, 200);
    assert.equal(list.body.items.length, 1);
    assert.ok(list.body.next_cursor, 'cursor/limit работает');
    const page2 = await http(app, {
      method: 'GET',
      url: `/v1/template-media?kind=photo&status=active&limit=1&cursor=${encodeURIComponent(list.body.next_cursor)}`,
      token: ownerToken,
    });
    assert.equal(page2.status, 200);
    assert.notEqual(page2.body.items[0].id, list.body.items[0].id);
    assert.ok(!('storage_key' in list.body.items[0]));

    // Файл: приватная отдача streaming/Range, inline.
    const file = await rawGet(baseUrl, `/v1/template-media/${mediaId}/file`, ownerToken);
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('content-type'), 'image/png');
    assert.match(file.headers.get('content-disposition') ?? '', /^inline;/);
    assert.ok(!(file.headers.get('content-disposition') ?? '').includes('attachment'));
    assert.equal(file.headers.get('accept-ranges'), 'bytes');
    assert.deepEqual(file.body, image);
    assert.equal(file.headers.get('content-length'), String(image.length));

    const ranged = await rawGet(baseUrl, `/v1/template-media/${mediaId}/file`, ownerToken, { range: 'bytes=0-9' });
    assert.equal(ranged.status, 206);
    assert.equal(ranged.headers.get('content-range'), `bytes 0-9/${image.length}`);
    assert.deepEqual(ranged.body, image.subarray(0, 10));
    const badRange = await rawGet(baseUrl, `/v1/template-media/${mediaId}/file`, ownerToken, {
      range: `bytes=${image.length}-`,
    });
    assert.equal(badRange.status, 416);
    const badRangeBody = JSON.parse(badRange.body.toString('utf8')) as { error: { code: string } };
    assert.equal(badRangeBody.error.code, 'TEMPLATE_MEDIA_RANGE_NOT_SATISFIABLE');
    const authorFile = await rawGet(baseUrl, `/v1/template-media/${mediaId}/file`, authorToken);
    assert.equal(authorFile.status, 403);

    // Неподдерживаемый тип файла.
    const unsupported = await httpMultipart(app, {
      url: '/v1/template-media',
      token: ownerToken,
      form: templateMediaForm({
        buffer: Buffer.from('это не изображение', 'utf8'),
        filename: 'note.txt',
        mime: 'text/plain',
        kind: 'photo',
      }),
      idempotencyKey: randomUUID(),
    });
    assert.equal(unsupported.status, 415);
    assert.equal(unsupported.body.error.code, 'TEMPLATE_MEDIA_UNSUPPORTED');

    // Видео: ffprobe, размеры/длительность, приватный файл.
    const videoPath = path.join(dir, 'clip.mp4');
    assert.equal(generateVideo(videoPath, 160, 160, 1), true, 'ffmpeg генерирует MP4-фикстуру');
    const video = fs.readFileSync(videoPath);
    const videoUpload = await httpMultipart(app, {
      url: '/v1/template-media',
      token: ownerToken,
      form: templateMediaForm({ buffer: video, filename: 'clip.mp4', mime: 'video/mp4', kind: 'video' }),
      idempotencyKey: randomUUID(),
    });
    assert.equal(videoUpload.status, 201, JSON.stringify(videoUpload.body));
    const videoMeta = await http(app, {
      method: 'GET',
      url: `/v1/template-media/${videoUpload.body.id}`,
      token: ownerToken,
    });
    assert.equal(videoMeta.status, 200);
    assert.equal(videoMeta.body.mime, 'video/mp4');
    assert.equal(videoMeta.body.width, 160);
    assert.equal(videoMeta.body.height, 160);
    assert.ok(videoMeta.body.duration_sec >= 0.9 && videoMeta.body.duration_sec <= 1.5);
    const videoFile = await rawGet(baseUrl, `/v1/template-media/${videoUpload.body.id}/file`, ownerToken);
    assert.equal(videoFile.status, 200);
    assert.equal(videoFile.headers.get('content-type'), 'video/mp4');
    assert.deepEqual(videoFile.body, video);

    // Права и архив через PATCH; файл не удаляется.
    const authorPatch = await http(app, {
      method: 'PATCH',
      url: `/v1/template-media/${noRightsId}`,
      token: authorToken,
      payload: { rights_confirmed: true },
    });
    assert.equal(authorPatch.status, 403);
    const confirmRights = await http(app, {
      method: 'PATCH',
      url: `/v1/template-media/${noRightsId}`,
      token: ownerToken,
      payload: { rights: 'licensed', rights_basis: 'Лицензия владельца', rights_confirmed: true },
    });
    assert.equal(confirmRights.status, 200, JSON.stringify(confirmRights.body));
    assert.equal(confirmRights.body.rights_confirmed, true);
    assert.equal(confirmRights.body.rights, 'licensed');

    const archived = await http(app, {
      method: 'PATCH',
      url: `/v1/template-media/${noRightsId}`,
      token: ownerToken,
      payload: { status: 'archived' },
    });
    assert.equal(archived.status, 200);
    assert.equal(archived.body.status, 'archived');
    const archivedMeta = await http(app, { method: 'GET', url: `/v1/template-media/${noRightsId}`, token: ownerToken });
    assert.equal(archivedMeta.body.status, 'archived');
    const archivedFile = await rawGet(baseUrl, `/v1/template-media/${noRightsId}/file`, ownerToken);
    assert.equal(archivedFile.status, 200, 'архив не удаляет файл');
    assert.deepEqual(archivedFile.body, image);

    const notFound = await http(app, {
      method: 'GET',
      url: `/v1/template-media/${randomUUID()}`,
      token: ownerToken,
    });
    assert.equal(notFound.status, 404);
  },
);

test(
  'S3.5 template-media: лимиты стороны изображения и длительности видео — явные коды',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime({
      TEMPLATE_MEDIA_MAX_IMAGE_SIDE_PX: '32',
      TEMPLATE_MEDIA_MAX_VIDEO_DURATION_SEC: '2',
    });
    t.after(() => runtime.close());
    const app = runtime.app;
    const ownerToken = await login(app, TEST_OWNER);
    const dir = makeTempMediaDir('reels-s35-limits-');
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

    const bigImagePath = path.join(dir, 'big.png');
    assert.equal(generateImage(bigImagePath, 64, 64), true);
    const tooBigSide = await httpMultipart(app, {
      url: '/v1/template-media',
      token: ownerToken,
      form: templateMediaForm({
        buffer: fs.readFileSync(bigImagePath),
        filename: 'big.png',
        mime: 'image/png',
        kind: 'photo',
      }),
      idempotencyKey: randomUUID(),
    });
    assert.equal(tooBigSide.status, 413);
    assert.equal(tooBigSide.body.error.code, 'TEMPLATE_MEDIA_TOO_LARGE');

    const smallImagePath = path.join(dir, 'small.png');
    assert.equal(generateImage(smallImagePath, 16, 16), true);
    const smallImage = await httpMultipart(app, {
      url: '/v1/template-media',
      token: ownerToken,
      form: templateMediaForm({
        buffer: fs.readFileSync(smallImagePath),
        filename: 'small.png',
        mime: 'image/png',
        kind: 'photo',
      }),
      idempotencyKey: randomUUID(),
    });
    assert.equal(smallImage.status, 201, JSON.stringify(smallImage.body));

    const longVideoPath = path.join(dir, 'long.mp4');
    assert.equal(generateVideo(longVideoPath, 64, 64, 3), true);
    const tooLong = await httpMultipart(app, {
      url: '/v1/template-media',
      token: ownerToken,
      form: templateMediaForm({
        buffer: fs.readFileSync(longVideoPath),
        filename: 'long.mp4',
        mime: 'video/mp4',
        kind: 'author_video',
      }),
      idempotencyKey: randomUUID(),
    });
    assert.equal(tooLong.status, 413);
    assert.equal(tooLong.body.error.code, 'TEMPLATE_MEDIA_TOO_LARGE');

    const shortVideoPath = path.join(dir, 'short.mp4');
    assert.equal(generateVideo(shortVideoPath, 64, 64, 1), true);
    const shortVideo = await httpMultipart(app, {
      url: '/v1/template-media',
      token: ownerToken,
      form: templateMediaForm({
        buffer: fs.readFileSync(shortVideoPath),
        filename: 'short.mp4',
        mime: 'video/mp4',
        kind: 'author_video',
      }),
      idempotencyKey: randomUUID(),
    });
    assert.equal(shortVideo.status, 201, JSON.stringify(shortVideo.body));
  },
);
