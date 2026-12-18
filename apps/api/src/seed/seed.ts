import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import type * as schema from '../database/schema';
import { profiles, promptVersions, prompts, templateVersions, templates, toneSettings, users } from '../database/schema';
import { specFromLegacyTemplate } from '../media/template-spec';
import { hashPassword } from '../auth/password';
import {
  SEED_PROFILE,
  SEED_PROFILE_ID,
  SEED_PROMPTS,
  SEED_SCALES,
  SEED_TEMPLATES,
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
export async function seedDatabase(
  db: NodePgDatabase<typeof schema>,
  input: SeedInput,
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
          version: 1,
          content: prompt.content,
        })
        .onConflictDoNothing();
    }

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
      const spec = specFromLegacyTemplate({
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
      await tx
        .insert(templateVersions)
        .values({ templateId: template.id, version: 'v2', spec })
        .onConflictDoNothing();
    }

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
  });

  return {
    profileId: SEED_PROFILE_ID,
    templates: SEED_TEMPLATES.length,
    prompts: SEED_PROMPTS.length,
    usersCreated,
  };
}
