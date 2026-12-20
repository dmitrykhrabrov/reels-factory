import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRenderMediaAssets, type RenderMediaAsset } from '../../src/media/render-media-gate';

const ASSET_ID = '00000000-0000-4000-8000-000000000306';
const CHECKSUM = 'a'.repeat(64);

function imageAsset(overrides: Partial<RenderMediaAsset> = {}): RenderMediaAsset {
  return {
    id: ASSET_ID,
    kind: 'meme',
    status: 'active',
    checksum: CHECKSUM,
    rightsConfirmed: false,
    rights: '',
    rightsBasis: '',
    ownerRisk: false,
    ownerRiskBasis: '',
    ownerRiskBy: null,
    ownerRiskAt: null,
    ...overrides,
  };
}

function manifest(overrides: { checksum?: string; mute?: boolean; kind?: RenderMediaAsset['kind'] } = {}) {
  return {
    scenes: [
      {
        ordinal: 1,
        media: [
          {
            asset_id: ASSET_ID,
            kind: overrides.kind ?? 'meme',
            checksum: overrides.checksum ?? CHECKSUM,
            mute: overrides.mute ?? true,
          },
        ],
      },
    ],
  };
}

function codes(asset: RenderMediaAsset | undefined, ref = manifest()): string[] {
  const assets = new Map<string, RenderMediaAsset>();
  if (asset) assets.set(asset.id, asset);
  return validateRenderMediaAssets(ref, assets).map((issue) => issue.code);
}

test('S3.5 fix-20: render-путь принимает owner_risk вместо rights_confirmed (F-11/v1.5)', () => {
  // Ассет 306: rights_confirmed=false, owner_risk=true с основанием/кем/когда.
  const ownerRisk = imageAsset({
    ownerRisk: true,
    ownerRiskBasis: 'F-11/v1.5: принятый риск владельца',
    ownerRiskBy: '00000000-0000-4000-8000-000000000001',
    ownerRiskAt: new Date('2026-12-20T00:00:00.000Z'),
  });
  assert.deepEqual(codes(ownerRisk), []);
  assert.equal(ownerRisk.rightsConfirmed, false, 'owner_risk не выставляет rights_confirmed=true');

  // Обычное подтверждение прав продолжает проходить.
  const rightsConfirmed = imageAsset({
    rightsConfirmed: true,
    rights: 'own',
    rightsBasis: 'Собственный ассет',
  });
  assert.deepEqual(codes(rightsConfirmed), []);

  // Ни одного основания — рендер падает TEMPLATE_MEDIA_RIGHTS_REQUIRED.
  assert.deepEqual(codes(imageAsset()), ['TEMPLATE_MEDIA_RIGHTS_REQUIRED']);
  assert.deepEqual(codes(undefined), ['TEMPLATE_MEDIA_UNAVAILABLE']);
});

test('S3.5 fix-20: owner_risk/rights_confirmed без доказательств не проходят', () => {
  const validOwnerRisk = {
    ownerRisk: true,
    ownerRiskBasis: 'Основание',
    ownerRiskBy: '00000000-0000-4000-8000-000000000001',
    ownerRiskAt: new Date('2026-12-20T00:00:00.000Z'),
  };
  // owner_risk: нужны основание, кто и когда (аудит).
  assert.deepEqual(codes(imageAsset({ ...validOwnerRisk, ownerRiskBasis: '' })), ['TEMPLATE_MEDIA_RIGHTS_REQUIRED']);
  assert.deepEqual(codes(imageAsset({ ...validOwnerRisk, ownerRiskBy: null })), ['TEMPLATE_MEDIA_RIGHTS_REQUIRED']);
  assert.deepEqual(codes(imageAsset({ ...validOwnerRisk, ownerRiskAt: null })), ['TEMPLATE_MEDIA_RIGHTS_REQUIRED']);
  // rights_confirmed: нужны заполненные права и основание (как media-gate).
  const validRights = { rightsConfirmed: true, rights: 'own', rightsBasis: 'Основание' };
  assert.deepEqual(codes(imageAsset(validRights)), []);
  assert.deepEqual(codes(imageAsset({ ...validRights, rights: '' })), ['TEMPLATE_MEDIA_RIGHTS_REQUIRED']);
  assert.deepEqual(codes(imageAsset({ ...validRights, rightsBasis: '' })), ['TEMPLATE_MEDIA_RIGHTS_REQUIRED']);
});

test('S3.5 fix-20: owner_risk не ослабляет остальные проверки render-пути', () => {
  const ownerRisk = imageAsset({
    ownerRisk: true,
    ownerRiskBasis: 'Основание',
    ownerRiskBy: '00000000-0000-4000-8000-000000000001',
    ownerRiskAt: new Date('2026-12-20T00:00:00.000Z'),
  });

  // Наличие.
  assert.deepEqual(codes(undefined), ['TEMPLATE_MEDIA_UNAVAILABLE']);
  // kind.
  assert.deepEqual(codes(imageAsset({ ...ownerRisk, kind: 'photo' }), manifest({ kind: 'meme' })), [
    'TEMPLATE_MEDIA_UNSUPPORTED',
  ]);
  // active.
  assert.deepEqual(codes(imageAsset({ ...ownerRisk, status: 'archived' })), ['TEMPLATE_MEDIA_UNAVAILABLE']);
  // checksum.
  assert.deepEqual(codes(ownerRisk, manifest({ checksum: 'b'.repeat(64) })), ['TEMPLATE_MEDIA_CHECKSUM_MISMATCH']);
  // mute.
  assert.deepEqual(codes(ownerRisk, manifest({ mute: false })), ['TEMPLATE_AUDIO_UNSUPPORTED']);
});
