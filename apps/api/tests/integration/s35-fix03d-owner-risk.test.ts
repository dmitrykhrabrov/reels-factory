import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  TEST_OWNER,
  createRuntime,
  hasDatabase,
  http,
  httpMultipart,
  login,
  resetDatabase,
} from '../support/harness';
import { sqlRows } from '../support/rag-fixtures';
import { hasMediaBinaries } from '../support/media-fixtures';
import { generateImage, makeTempMediaDir, templateMediaForm } from '../support/s35-fixtures';
import { SEED_TEMPLATE_IDS } from '../../src/seed/seed-data';

const skip = !hasDatabase || !hasMediaBinaries();

test(
  'fix-03d F-11: owner_risk PATCH (флаг/основание/кто/когда/аудит), взаимоисключение с rights_confirmed, seed активирует 4 типа',
  { skip },
  async (t) => {
    await resetDatabase();
    const runtime = await createRuntime();
    t.after(() => runtime.close());
    const app = runtime.app;
    const ownerToken = await login(app, TEST_OWNER);

    // F-01 C: автор видит 4 типа / 5 активных шаблонов (quote_card ×2 + 3 новых).
    const author = await http(app, {
      method: 'GET',
      url: '/v1/templates?status=active',
      token: ownerToken,
    });
    assert.equal(author.status, 200);
    assert.deepEqual(
      [...new Set(author.body.items.map((item: { composition_type?: string }) => item.composition_type))].sort(),
      ['author_intro_memes', 'meme_caption', 'photo_slideshow', 'quote_card'],
    );
    for (const type of ['photo_slideshow', 'meme_caption', 'author_intro_memes', 'quote_card']) {
      assert.ok(
        author.body.items.some((item: { composition_type?: string }) => item.composition_type === type),
        `активный шаблон типа ${type} есть`,
      );
    }

    // seed-медиа: описания/теги/источник/атрибуция/owner_risk доступны owner.
    const mediaList = await http(app, {
      method: 'GET',
      url: '/v1/template-media?limit=100',
      token: ownerToken,
    });
    assert.equal(mediaList.status, 200);
    assert.ok(mediaList.body.items.length >= 37, 'курируемая выборка импортирована seed');
    const curated = mediaList.body.items.find((item: { kind: string; owner_risk: boolean }) => item.kind === 'author_video');
    assert.ok(curated, 'есть seed author_video');
    assert.equal(curated.owner_risk, true);
    assert.equal(curated.rights_confirmed, false, 'owner_risk не равен rights_confirmed=true');
    assert.ok(curated.owner_risk_basis.length > 0);
    assert.ok(curated.owner_risk_by, 'кто установил owner_risk');
    assert.ok(curated.owner_risk_at, 'когда установлен owner_risk');
    assert.ok(curated.description.length > 0);
    assert.ok(curated.mood.length > 0, 'mood — ручные теги');
    assert.ok(curated.source.length > 0);
    assert.ok(curated.attribution.length > 0);
    assert.equal(curated.screened, true);

    // author_intro_memes: ровно два разных фиксированных медиа с owner_risk.
    const versions = await sqlRows<{
      version: string;
      spec: { design_code_version?: string; composition: { scenes: Array<{ media: Array<{ asset_id: string }> }> } };
    }>(
      'SELECT version, spec FROM template_versions WHERE template_id = $1',
      [SEED_TEMPLATE_IDS.author_intro_memes],
    );
    assert.deepEqual(versions.map((row) => row.version).sort(), ['v1', 'v2', 'v3'], 'F-18 residual: v3 добавлена, v1/v2 — история');
    const activeVersion = versions.find((row) => row.version === 'v3')!;
    assert.equal(activeVersion.spec.design_code_version, 'design-code.v4');
    assert.equal(versions.find((row) => row.version === 'v2')!.spec.design_code_version, 'design-code.v3');
    const assetIds = [
      ...new Set(activeVersion.spec.composition.scenes.flatMap((scene) => scene.media.map((ref) => ref.asset_id))),
    ];
    assert.equal(assetIds.length, 2, 'author_video + meme — два разных asset_id');
    const assets = await sqlRows<{ id: string; kind: string; owner_risk: boolean; rights_confirmed: boolean }>(
      'SELECT id, kind, owner_risk, rights_confirmed FROM template_media WHERE id = ANY($1::uuid[]) ORDER BY kind',
      [assetIds],
    );
    assert.deepEqual(assets.map((row) => row.kind).sort(), ['author_video', 'meme']);
    assert.ok(assets.every((row) => row.owner_risk === true && row.rights_confirmed === false));

    // Владелец загружает фото без подтверждённых прав: загрузка ок, использование — только через owner_risk.
    const dir = makeTempMediaDir('reels-fix03d-owner-risk-');
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const imagePath = path.join(dir, 'photo.png');
    assert.equal(generateImage(imagePath, 64, 64), true);
    const uploaded = await httpMultipart(app, {
      url: '/v1/template-media',
      token: ownerToken,
      form: templateMediaForm({
        buffer: fs.readFileSync(imagePath),
        filename: 'photo.png',
        mime: 'image/png',
        kind: 'photo',
        rights: 'unknown',
        rightsBasis: 'F-11 test: права не подтверждены',
        rightsConfirmed: false,
        description: 'Тестовое фото',
        mood: 'грустные,милые',
        source: 'unit fixture',
        attribution: 'test',
        screened: true,
      }),
      idempotencyKey: randomUUID(),
    });
    assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
    const mediaId = uploaded.body.id as string;
    const meta = await http(app, { method: 'GET', url: `/v1/template-media/${mediaId}`, token: ownerToken });
    assert.equal(meta.status, 200);
    assert.equal(meta.body.owner_risk, false);
    assert.equal(meta.body.rights_confirmed, false);
    assert.deepEqual(meta.body.mood, ['грустные', 'милые']);
    assert.equal(meta.body.description, 'Тестовое фото');

    // owner_risk без основания — 400; с основанием — флаг/кто/когда, rights_confirmed не меняется.
    const withoutBasis = await http(app, {
      method: 'PATCH',
      url: `/v1/template-media/${mediaId}`,
      token: ownerToken,
      payload: { owner_risk: true },
    });
    assert.equal(withoutBasis.status, 400);
    const setRisk = await http(app, {
      method: 'PATCH',
      url: `/v1/template-media/${mediaId}`,
      token: ownerToken,
      payload: {
        owner_risk: true,
        owner_risk_basis: 'F-11/v1.5: права «пока» игнорируются по решению владельца (тест)',
      },
    });
    assert.equal(setRisk.status, 200, JSON.stringify(setRisk.body));
    assert.equal(setRisk.body.owner_risk, true);
    assert.equal(setRisk.body.rights_confirmed, false, 'owner_risk не подменяет rights_confirmed=true');
    assert.ok(setRisk.body.owner_risk_basis.length > 0);
    assert.ok(setRisk.body.owner_risk_by);
    assert.ok(setRisk.body.owner_risk_at);

    const audit = await sqlRows<{ action: string; actor_id: string }>(
      'SELECT action, actor_id FROM template_media_audit WHERE media_id = $1 ORDER BY created_at',
      [mediaId],
    );
    assert.ok(audit.some((row) => row.action === 'owner_risk_set'));
    assert.ok(audit.every((row) => typeof row.actor_id === 'string'));

    // Взаимоисключение флагов (обратное направление): rights_confirmed=true при
    // уже установленном owner_risk=true запрещён; аудит попытки, строка не меняется.
    const setRightsWhileRisk = await http(app, {
      method: 'PATCH',
      url: `/v1/template-media/${mediaId}`,
      token: ownerToken,
      payload: { rights_confirmed: true },
    });
    assert.equal(setRightsWhileRisk.status, 409, JSON.stringify(setRightsWhileRisk.body));
    assert.equal(setRightsWhileRisk.body.error.code, 'TEMPLATE_MEDIA_RIGHTS_CONFLICT');
    const afterRightsConflict = await http(app, {
      method: 'GET',
      url: `/v1/template-media/${mediaId}`,
      token: ownerToken,
    });
    assert.equal(afterRightsConflict.body.owner_risk, true);
    assert.equal(afterRightsConflict.body.rights_confirmed, false);

    const clearRisk = await http(app, {
      method: 'PATCH',
      url: `/v1/template-media/${mediaId}`,
      token: ownerToken,
      payload: { owner_risk: false },
    });
    assert.equal(clearRisk.status, 200);
    assert.equal(clearRisk.body.owner_risk, false);
    assert.equal(clearRisk.body.rights_confirmed, false);
    const auditAfter = await sqlRows<{ action: string }>(
      'SELECT action FROM template_media_audit WHERE media_id = $1',
      [mediaId],
    );
    assert.ok(auditAfter.some((row) => row.action === 'owner_risk_cleared'));

    // Прямое направление: owner_risk=true при уже подтверждённых правах запрещён.
    const confirmRights = await http(app, {
      method: 'PATCH',
      url: `/v1/template-media/${mediaId}`,
      token: ownerToken,
      payload: { rights_confirmed: true },
    });
    assert.equal(confirmRights.status, 200, JSON.stringify(confirmRights.body));
    assert.equal(confirmRights.body.rights_confirmed, true);
    assert.equal(confirmRights.body.owner_risk, false);
    const setRiskWhileRights = await http(app, {
      method: 'PATCH',
      url: `/v1/template-media/${mediaId}`,
      token: ownerToken,
      payload: {
        owner_risk: true,
        owner_risk_basis: 'F-11/v1.5: попытка при уже подтверждённых правах (тест)',
      },
    });
    assert.equal(setRiskWhileRights.status, 409, JSON.stringify(setRiskWhileRights.body));
    assert.equal(setRiskWhileRights.body.error.code, 'TEMPLATE_MEDIA_RIGHTS_CONFLICT');
    const afterOwnerConflict = await http(app, {
      method: 'GET',
      url: `/v1/template-media/${mediaId}`,
      token: ownerToken,
    });
    assert.equal(afterOwnerConflict.body.rights_confirmed, true);
    assert.equal(afterOwnerConflict.body.owner_risk, false);

    const conflictAudit = await sqlRows<{ action: string; payload: { reason?: string } }>(
      `SELECT action, payload FROM template_media_audit
       WHERE media_id = $1 AND action = 'rights_conflict_rejected' ORDER BY created_at`,
      [mediaId],
    );
    assert.equal(conflictAudit.length, 2, 'обе отклонённые попытки зафиксированы в аудите');
    assert.deepEqual(
      conflictAudit.map((row) => row.payload.reason),
      ['rights_confirmed_with_owner_risk', 'owner_risk_with_rights_confirmed'],
    );

    // author не управляет owner_risk/медиа (403).
    const authorToken = await login(
      app,
      { email: 'author@example.org', password: 'author-test-password' },
    );
    const authorRisk = await http(app, {
      method: 'PATCH',
      url: `/v1/template-media/${mediaId}`,
      token: authorToken,
      payload: { owner_risk: true, owner_risk_basis: 'нельзя' },
    });
    assert.equal(authorRisk.status, 403);
  },
);
