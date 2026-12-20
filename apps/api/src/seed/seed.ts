import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { and, eq } from 'drizzle-orm';
import type * as schema from '../database/schema';
import { profiles, promptVersions, prompts, templateVersions, templates, toneSettings, users } from '../database/schema';
import { specFromLegacyTemplate } from '../media/template-spec';
import { hashPassword } from '../auth/password';
import type { ObjectStorage } from '../storage/object-storage.port';
import {
  FIX03D_TEMPLATE_DEFINITIONS,
  buildFix03dTemplateSpecs,
  loadFix03dSeedMedia,
  seedFix03dMedia,
} from './fix03d-media';
import {
  SEED_ARCHIVED_TEMPLATE_IDS,
  SEED_COMPOSITION_CONVERSIONS,
  SEED_PROFILE,
  SEED_QUOTE_CARD_V6,
  SEED_QUOTE_CARD_V7,
  SEED_QUOTE_CARD_V8,
  SEED_QUOTE_MICRO_V6,
  SEED_QUOTE_MICRO_V7,
  SEED_TEMPLATE_IDS,
  SEED_PROFILE_ID,
  SEED_PROMPTS,
  SEED_MEDIA_RAG_TEMPLATES,
  SEED_SCALES,
  SEED_TEMPLATES,
  SEED_TEMPLATE_MAX_CHARS_V4,
  SEED_TONE_DEFAULTS,
  SEED_TONE_LIMITS,
  SEED_TONE_SETTINGS_ID,
  templateContract,
} from './seed-data';

export interface SeedInput {
  ownerEmail: string;
  ownerPassword: string;
  authorEmail: string;
  authorPassword: string;
}

export interface SeedSummary {
  profileId: string;
  templates: number;
  prompts: number;
  usersCreated: number;
}

/**
 * Идемпотентный seed: один профиль, шкалы, версии промптов, 4 шаблона,
 * owner и author. Повторный запуск не создаёт дублей и не перезаписывает
 * существующие данные (пароли/промпты/шаблоны остаются как были).
 * Пароли приходят только из окружения; в репозитории их нет.
 */
export interface SeedOptions {
  /** F-10/F-11: приватный S3 для бинарников курируемых медиа (production/CI). */
  storage?: ObjectStorage;
  mediaPrefix?: string;
}

export async function seedDatabase(
  db: NodePgDatabase<typeof schema>,
  input: SeedInput,
  options: SeedOptions = {},
): Promise<SeedSummary> {
  const ownerEmail = input.ownerEmail.trim().toLowerCase();
  const authorEmail = input.authorEmail.trim().toLowerCase();
  if (!ownerEmail || !authorEmail) throw new Error('SEED_OWNER_EMAIL и SEED_AUTHOR_EMAIL обязательны');
  if (ownerEmail === authorEmail) throw new Error('SEED_OWNER_EMAIL и SEED_AUTHOR_EMAIL должны различаться');
  if (!input.ownerPassword || !input.authorPassword) {
    throw new Error('SEED_OWNER_PASSWORD и SEED_AUTHOR_PASSWORD обязательны');
  }

  const existingUsers = await db
    .select({ email: users.email, role: users.role })
    .from(users)
    .where(eq(users.profileId, SEED_PROFILE_ID));
  const existingEmails = new Set(existingUsers.map((u) => u.email));

  const ownerHash = existingEmails.has(ownerEmail) ? null : await hashPassword(input.ownerPassword);
  const authorHash = existingEmails.has(authorEmail) ? null : await hashPassword(input.authorPassword);

  let usersCreated = 0;
  await db.transaction(async (tx) => {
    await tx
      .insert(profiles)
      .values({
        id: SEED_PROFILE_ID,
        name: SEED_PROFILE.name,
        language: SEED_PROFILE.language,
        audience: SEED_PROFILE.audience,
        themes: [...SEED_PROFILE.themes],
        taboos: [...SEED_PROFILE.taboos],
        cta: SEED_PROFILE.cta,
        disclaimer: SEED_PROFILE.disclaimer,
      })
      .onConflictDoNothing();
    // D-14: профиль не задаёт фиксированную CTA-фразу; штатный seed обновляет
    // активный production-профиль (старая фраза не должна оставаться активной).
    await tx
      .update(profiles)
      .set({ cta: '' })
      .where(eq(profiles.id, SEED_PROFILE_ID));

    await tx
      .insert(toneSettings)
      .values({
        id: SEED_TONE_SETTINGS_ID,
        profileId: SEED_PROFILE_ID,
        defaults: SEED_TONE_DEFAULTS,
        limits: SEED_TONE_LIMITS,
        scales: SEED_SCALES,
      })
      .onConflictDoNothing();

    for (const prompt of SEED_PROMPTS) {
      await tx
        .insert(prompts)
        .values({
          id: prompt.promptId,
          profileId: prompt.kind === 'system' || prompt.kind === 'invariants' ? null : SEED_PROFILE_ID,
          kind: prompt.kind,
          name: prompt.name,
        })
        .onConflictDoNothing();
      await tx
        .insert(promptVersions)
        .values({
          id: prompt.versionId,
          promptId: prompt.promptId,
          version: prompt.version,
          content: prompt.content,
        })
        .onConflictDoNothing();
    }

    // Пользователи создаются до seed-медиа: owner_risk_by должен ссылаться на owner.
    if (!existingEmails.has(ownerEmail) && ownerHash) {
      const inserted = await tx
        .insert(users)
        .values({
          email: ownerEmail,
          passwordHash: ownerHash,
          role: 'owner',
          profileId: SEED_PROFILE_ID,
        })
        .onConflictDoNothing()
        .returning({ id: users.id });
      usersCreated += inserted.length;
    }
    if (!existingEmails.has(authorEmail) && authorHash) {
      const inserted = await tx
        .insert(users)
        .values({
          email: authorEmail,
          passwordHash: authorHash,
          role: 'author',
          profileId: SEED_PROFILE_ID,
        })
        .onConflictDoNothing()
        .returning({ id: users.id });
      usersCreated += inserted.length;
    }
    const ownerRows = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, ownerEmail))
      .limit(1);
    const ownerId = ownerRows[0]?.id;
    if (!ownerId) throw new Error('seed: owner user не найден после создания');
    // F-10/F-11: курируемая выборка (не массовый импорт) + owner_risk/аудит.
    await seedFix03dMedia(tx, {
      ownerId,
      storage: options.storage,
      ...(options.mediaPrefix !== undefined ? { mediaPrefix: options.mediaPrefix } : {}),
    });

    for (const template of SEED_TEMPLATES) {
      const contract = templateContract(template);
      await tx
        .insert(templates)
        .values({
          id: template.id,
          profileId: SEED_PROFILE_ID,
          title: template.title,
          description: template.description,
          category: template.category,
          style: template.style,
          durationSec: template.durationSec,
          sceneCount: template.sceneCount,
          aspectRatio: '9:16',
          resolution: '1080x1920',
          fps: 30,
          slots: template.slots,
          schema: contract as unknown as Record<string, unknown>,
          rights: 'own',
          source: 'seed Sprint 1 (собственный шаблон)',
          status: 'active',
          version: 'v2',
        })
        .onConflictDoNothing();
      // S3: неизменяемый снимок TemplateSpec для S1-шаблона (история версий).
      const baseSpec = specFromLegacyTemplate({
        id: template.id,
        title: template.title,
        description: template.description,
        category: template.category,
        style: template.style,
        durationSec: template.durationSec,
        sceneCount: template.sceneCount,
        slots: template.slots.map((s) => ({
          id: s.id,
          required: s.required,
          maxChars: s.maxChars,
          description: s.description,
        })),
        rights: 'own',
        source: 'seed Sprint 1 (собственный шаблон)',
        status: 'active',
        version: 'v2',
      });

      // ------------------------------------------------------------ Sprint 3.5 (Q-S35-1=B)
      const currentRows = await tx
        .select({ version: templates.version, status: templates.status })
        .from(templates)
        .where(eq(templates.id, template.id))
        .limit(1);
      const current = currentRows[0];
      if (!current) continue;
      const conversion = SEED_COMPOSITION_CONVERSIONS[template.id];
      // F-05/B2: v2–v4 остаются историей с прежними бюджетами (13/35/25/20).
      // v5 получает реалистичные maxChars (30/81/59/42); существующие версии
      // не перезаписываются (onConflictDoNothing).
      const legacySpec = conversion
        ? {
            ...baseSpec,
            slots: baseSpec.slots.map((slot) => {
              const maxChars = SEED_TEMPLATE_MAX_CHARS_V4[slot.id as keyof typeof SEED_TEMPLATE_MAX_CHARS_V4];
              return maxChars === undefined ? slot : { ...slot, maxChars };
            }),
          }
        : baseSpec;
      await tx
        .insert(templateVersions)
        .values({ templateId: template.id, version: 'v2', spec: legacySpec })
        .onConflictDoNothing();

      if (conversion) {
        // Новая версия quote_card (v3), версия с согласованными maxChars (v4)
        // и активная v5 с реалистичными maxChars (F-05/B2);
        // v2–v4 остаются неизменяемой историей.
        const v3Spec = {
          ...legacySpec,
          version: 'v3',
          status: 'active' as const,
          composition_type: conversion.composition_type,
          design_code_version: conversion.design_code_version,
          composition: conversion.composition,
        };
        await tx
          .insert(templateVersions)
          .values({ templateId: template.id, version: 'v3', spec: v3Spec })
          .onConflictDoNothing();
        const v4Spec = {
          ...legacySpec,
          version: 'v4',
          status: 'active' as const,
          composition_type: conversion.composition_type,
          design_code_version: conversion.design_code_version,
          composition: conversion.composition,
        };
        await tx
          .insert(templateVersions)
          .values({ templateId: template.id, version: 'v4', spec: v4Spec })
          .onConflictDoNothing();
        const v5Spec = {
          ...baseSpec,
          version: 'v5',
          status: 'active' as const,
          composition_type: conversion.composition_type,
          design_code_version: conversion.design_code_version,
          composition: conversion.composition,
        };
        await tx
          .insert(templateVersions)
          .values({ templateId: template.id, version: 'v5', spec: v5Spec })
          .onConflictDoNothing();
        if (template.id === SEED_TEMPLATE_IDS.quote_card) {
          // F-09/F-12: quote_card v6 — design-code.v2, 4 сцены B, бюджеты
          // 30/120/80/80/60; F-18: v7 — design-code.v3, hook 60. v2–v6 — история.
          const v6Spec = {
            ...baseSpec,
            version: 'v6',
            status: 'active' as const,
            slots: SEED_QUOTE_CARD_V6.slots,
            composition_type: SEED_QUOTE_CARD_V6.composition_type,
            design_code_version: SEED_QUOTE_CARD_V6.design_code_version,
            composition: SEED_QUOTE_CARD_V6.composition,
          };
          await tx
            .insert(templateVersions)
            .values({ templateId: template.id, version: 'v6', spec: v6Spec })
            .onConflictDoNothing();
          const v7Spec = {
            ...baseSpec,
            version: 'v7',
            status: 'active' as const,
            slots: SEED_QUOTE_CARD_V7.slots,
            composition_type: SEED_QUOTE_CARD_V7.composition_type,
            design_code_version: SEED_QUOTE_CARD_V7.design_code_version,
            composition: SEED_QUOTE_CARD_V7.composition,
          };
          await tx
            .insert(templateVersions)
            .values({ templateId: template.id, version: 'v7', spec: v7Spec })
            .onConflictDoNothing();
          // F-18 residual: quote_card v8 (design-code.v4) — зоны под ёмкость
          // бюджетов hook 60/caption 80/CTA 60; v2–v7 остаются историей.
          const v8Spec = {
            ...baseSpec,
            version: 'v8',
            status: 'active' as const,
            slots: SEED_QUOTE_CARD_V8.slots,
            composition_type: SEED_QUOTE_CARD_V8.composition_type,
            design_code_version: SEED_QUOTE_CARD_V8.design_code_version,
            composition: SEED_QUOTE_CARD_V8.composition,
          };
          await tx
            .insert(templateVersions)
            .values({ templateId: template.id, version: 'v8', spec: v8Spec })
            .onConflictDoNothing();
          if (['v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7'].includes(current.version)) {
            await tx
              .update(templates)
              .set({
                version: 'v8',
                status: 'active',
                slots: SEED_QUOTE_CARD_V8.slots as unknown as typeof templates.$inferInsert['slots'],
                schema: {
                  ...(contract as unknown as Record<string, unknown>),
                  slots: SEED_QUOTE_CARD_V8.slots,
                  composition_type: SEED_QUOTE_CARD_V8.composition_type,
                  design_code_version: SEED_QUOTE_CARD_V8.design_code_version,
                },
              })
              .where(and(eq(templates.id, template.id), eq(templates.version, current.version)));
          }
        } else {
          // F-18: quote_micro v6 — design-code.v3, 3 сцены, hook 60/quote 120/CTA 60;
          // остаётся в каталоге и обновляется, не legacy. v2–v5 — история.
          const microV6Spec = {
            ...baseSpec,
            version: 'v6',
            status: 'active' as const,
            slots: SEED_QUOTE_MICRO_V6.slots,
            composition_type: SEED_QUOTE_MICRO_V6.composition_type,
            design_code_version: SEED_QUOTE_MICRO_V6.design_code_version,
            composition: SEED_QUOTE_MICRO_V6.composition,
          };
          await tx
            .insert(templateVersions)
            .values({ templateId: template.id, version: 'v6', spec: microV6Spec })
            .onConflictDoNothing();
          // F-18 residual: quote_micro v7 (design-code.v4); v2–v6 — история.
          const microV7Spec = {
            ...baseSpec,
            version: 'v7',
            status: 'active' as const,
            slots: SEED_QUOTE_MICRO_V7.slots,
            composition_type: SEED_QUOTE_MICRO_V7.composition_type,
            design_code_version: SEED_QUOTE_MICRO_V7.design_code_version,
            composition: SEED_QUOTE_MICRO_V7.composition,
          };
          await tx
            .insert(templateVersions)
            .values({ templateId: template.id, version: 'v7', spec: microV7Spec })
            .onConflictDoNothing();
          if (['v1', 'v2', 'v3', 'v4', 'v5', 'v6'].includes(current.version)) {
            await tx
              .update(templates)
              .set({
                version: 'v7',
                status: 'active',
                slots: SEED_QUOTE_MICRO_V7.slots as unknown as typeof templates.$inferInsert['slots'],
                schema: {
                  ...(contract as unknown as Record<string, unknown>),
                  slots: SEED_QUOTE_MICRO_V7.slots,
                  composition_type: SEED_QUOTE_MICRO_V7.composition_type,
                  design_code_version: SEED_QUOTE_MICRO_V7.design_code_version,
                },
              })
              .where(and(eq(templates.id, template.id), eq(templates.version, current.version)));
          }
        }
      } else if (SEED_ARCHIVED_TEMPLATE_IDS.includes(template.id)) {
        // Legacy-шаблоны вне 4 типов архивируются; версии/история не удаляются.
        // Активными для новых job могут быть только шаблоны 4 типов, поэтому
        // seed-шаблон вне 4 типов остаётся archived независимо от номера версии.
        if (current.status !== 'archived') {
          await tx
            .update(templates)
            .set({ status: 'archived' })
            .where(eq(templates.id, template.id));
        }
      }
    }

    // F-01 C / F-10 / F-11: 3 новых активных типа (photo_slideshow, meme_caption,
    // author_intro_memes) с фиксированными медиа из курируемой выборки.
    const fix03dSeed = loadFix03dSeedMedia();
    const fix03dTemplates = buildFix03dTemplateSpecs(fix03dSeed.entries, fix03dSeed.manifest);
    for (const { definition, spec } of fix03dTemplates) {
      const contract = {
        category: definition.category,
        style: definition.style,
        duration_sec: definition.durationSec,
        scene_count: definition.sceneCount,
        aspect_ratio: '9:16',
        resolution: '1080x1920',
        fps: 30,
        slots: definition.slots,
        scene_note:
          'Фиксированные медиа из курируемой выборки fix-03d (F-10/F-11); только текстовые слоты, медиа без звука.',
      };
      await tx
        .insert(templates)
        .values({
          id: definition.id,
          profileId: SEED_PROFILE_ID,
          title: definition.title,
          description: definition.description,
          category: definition.category,
          style: definition.style,
          durationSec: definition.durationSec,
          sceneCount: definition.sceneCount,
          aspectRatio: '9:16',
          resolution: '1080x1920',
          fps: 30,
          slots: definition.slots,
          schema: {
            ...contract,
            composition_type: definition.compositionType,
            design_code_version: definition.designCodeVersion,
          } as unknown as Record<string, unknown>,
          rights: 'licensed',
          source: spec.source,
          status: 'active',
          version: 'v1',
        })
        .onConflictDoNothing();
      await tx
        .insert(templateVersions)
        .values({ templateId: definition.id, version: 'v1', spec })
        .onConflictDoNothing();
    }

    // F-18/B2+H2: v2-версии 3 новых типов (design-code.v3, hook 60/main 120);
    // v1 остаётся историей; owner-шаблоны вне seed не мигрируются.
    const fix03dTemplatesV2 = buildFix03dTemplateSpecs(fix03dSeed.entries, fix03dSeed.manifest, { version: 'v2' });
    for (const { definition, spec } of fix03dTemplatesV2) {
      const contract = {
        category: definition.category,
        style: definition.style,
        duration_sec: definition.durationSec,
        scene_count: definition.sceneCount,
        aspect_ratio: '9:16',
        resolution: '1080x1920',
        fps: 30,
        slots: definition.slots,
        scene_note:
          'F-18/B2: design-code.v3; фиксированные медиа из курируемой выборки fix-03d (F-10/F-11); только текстовые слоты, медиа без звука.',
      };
      await tx
        .insert(templateVersions)
        .values({ templateId: definition.id, version: 'v2', spec })
        .onConflictDoNothing();
      const currentRows = await tx
        .select({ version: templates.version })
        .from(templates)
        .where(eq(templates.id, definition.id))
        .limit(1);
      const current = currentRows[0];
      if (current?.version === 'v1') {
        await tx
          .update(templates)
          .set({
            version: 'v2',
            status: 'active',
            slots: definition.slots as unknown as typeof templates.$inferInsert['slots'],
            schema: {
              ...contract,
              composition_type: definition.compositionType,
              design_code_version: definition.designCodeVersion,
            } as unknown as Record<string, unknown>,
          })
          .where(and(eq(templates.id, definition.id), eq(templates.version, 'v1')));
      }
    }

    // F-18 residual: v3-версии 3 новых типов (design-code.v4, те же бюджеты);
    // v1/v2 остаются историей; owner-шаблоны вне seed не мигрируются.
    const fix03dTemplatesV3 = buildFix03dTemplateSpecs(fix03dSeed.entries, fix03dSeed.manifest, { version: 'v3' });
    for (const { definition, spec } of fix03dTemplatesV3) {
      const contract = {
        category: definition.category,
        style: definition.style,
        duration_sec: definition.durationSec,
        scene_count: definition.sceneCount,
        aspect_ratio: '9:16',
        resolution: '1080x1920',
        fps: 30,
        slots: definition.slots,
        scene_note:
          'F-18 residual: design-code.v4; фиксированные медиа из курируемой выборки fix-03d (F-10/F-11); только текстовые слоты, медиа без звука.',
      };
      await tx
        .insert(templateVersions)
        .values({ templateId: definition.id, version: 'v3', spec })
        .onConflictDoNothing();
      const currentRows = await tx
        .select({ version: templates.version })
        .from(templates)
        .where(eq(templates.id, definition.id))
        .limit(1);
      const current = currentRows[0];
      if (current && ['v1', 'v2'].includes(current.version)) {
        await tx
          .update(templates)
          .set({
            version: 'v3',
            status: 'active',
            slots: definition.slots as unknown as typeof templates.$inferInsert['slots'],
            schema: {
              ...contract,
              composition_type: definition.compositionType,
              design_code_version: definition.designCodeVersion,
            } as unknown as Record<string, unknown>,
          })
          .where(and(eq(templates.id, definition.id), eq(templates.version, current.version)));
      }
    }
    // Media-RAG (ADR-025): новые активные шаблоны 4 типов с storyboard_mode=llm_tools.
    // Отдельные UUID; старые шаблоны/версии не переписываются. Повторный seed идемпотентен.
    for (const mediaTemplate of SEED_MEDIA_RAG_TEMPLATES) {
      const spec = mediaTemplate.spec;
      await tx
        .insert(templates)
        .values({
          id: mediaTemplate.id,
          profileId: SEED_PROFILE_ID,
          title: mediaTemplate.title,
          description: mediaTemplate.description,
          category: mediaTemplate.category,
          style: mediaTemplate.style,
          durationSec: mediaTemplate.durationSec,
          sceneCount: mediaTemplate.sceneCount,
          aspectRatio: '9:16',
          resolution: '1080x1920',
          fps: 30,
          slots: mediaTemplate.slots as unknown as typeof templates.$inferInsert['slots'],
          schema: {
            category: mediaTemplate.category,
            style: mediaTemplate.style,
            duration_sec: mediaTemplate.durationSec,
            scene_count: mediaTemplate.sceneCount,
            aspect_ratio: '9:16',
            resolution: '1080x1920',
            fps: 30,
            slots: mediaTemplate.slots,
            composition_type: mediaTemplate.compositionType,
            design_code_version: 'design-code.v4',
            storyboard_mode: 'llm_tools',
            duration_range: spec.duration_range,
            scenes: spec.scenes,
            audio_policy: spec.audio_policy,
          } as unknown as Record<string, unknown>,
          rights: 'licensed',
          source: spec.source,
          status: 'active',
          version: 'v1',
        })
        .onConflictDoNothing();
      await tx
        .insert(templateVersions)
        .values({ templateId: mediaTemplate.id, version: 'v1', spec })
        .onConflictDoNothing();
    }
  });

  return {
    profileId: SEED_PROFILE_ID,
    templates: SEED_TEMPLATES.length + FIX03D_TEMPLATE_DEFINITIONS.length + SEED_MEDIA_RAG_TEMPLATES.length,
    prompts: SEED_PROMPTS.length,
    usersCreated,
  };
}
