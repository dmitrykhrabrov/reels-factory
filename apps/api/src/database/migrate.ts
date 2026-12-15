import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { loadConfig } from '../config';
import * as schema from './schema';

/**
 * Миграции Drizzle. Идемпотентны: drizzle ведёт журнал в __drizzle_migrations.
 * Запускается как `node dist/database/migrate.js` (production image: dist + drizzle/).
 */
export async function runMigrations(databaseUrl: string, migrationsFolder?: string): Promise<void> {
  const folder = migrationsFolder ?? path.resolve(__dirname, '../../drizzle');
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    const db = drizzle(pool, { schema });
    await migrate(db, { migrationsFolder: folder });
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  const config = loadConfig(process.env);
  runMigrations(config.DATABASE_URL)
    .then(() => {
      console.log('migrations: ok');
    })
    .catch((error: unknown) => {
      console.error('migrations: failed', error instanceof Error ? error.message : error);
      process.exitCode = 1;
    });
}
