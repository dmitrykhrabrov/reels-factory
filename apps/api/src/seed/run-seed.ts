import { z } from 'zod';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../database/schema';
import { seedDatabase } from './seed';

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  SEED_OWNER_EMAIL: z.string().email(),
  SEED_OWNER_PASSWORD: z.string().min(1),
  SEED_AUTHOR_EMAIL: z.string().email(),
  SEED_AUTHOR_PASSWORD: z.string().min(1),
});

/** Seed запускается в production image: node dist/seed/run-seed.js. Пароли — только из env. */
async function main(): Promise<void> {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const missing = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`seed: не заданы обязательные переменные окружения: ${missing}`);
  }
  const env = parsed.data;
  const pool = new Pool({ connectionString: env.DATABASE_URL, max: 1 });
  try {
    const db = drizzle(pool, { schema });
    const summary = await seedDatabase(db, {
      ownerEmail: env.SEED_OWNER_EMAIL,
      ownerPassword: env.SEED_OWNER_PASSWORD,
      authorEmail: env.SEED_AUTHOR_EMAIL,
      authorPassword: env.SEED_AUTHOR_PASSWORD,
    });
    console.log(JSON.stringify({ seed: 'ok', ...summary }));
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error('seed: failed', error instanceof Error ? error.message : 'unknown error');
    process.exitCode = 1;
  });
}
