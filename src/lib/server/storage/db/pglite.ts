/**
 * Local PGlite connection for the shared provider cache.
 *
 * PGlite is loaded dynamically so a Neon deployment never needs its WASM or
 * local data files at build time. The same PostgreSQL schema, cache store, and
 * migration SQL are reused; only the connection differs.
 */

import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import type { PgliteDatabase } from 'drizzle-orm/pglite';
import * as schema from './schema';

export type PgliteProviderDatabase = PgliteDatabase<typeof schema>;

interface CachedPgliteDatabase {
	dataDir: string;
	client: PGlite;
	db: PgliteProviderDatabase;
}

let cached: CachedPgliteDatabase | undefined;

/**
 * PGlite 0.6.x creates only the final data directory, so create the parent
 * chain that its non-recursive mkdir needs. Call this before constructing PGlite
 * from either the application connection or the migration CLI.
 */
export function preparePgliteDataDir(dataDir: string): string {
	const resolvedDataDir = resolve(dataDir);
	mkdirSync(dirname(resolvedDataDir), { recursive: true });
	return resolvedDataDir;
}

export async function getPgliteDatabase(dataDir: string): Promise<PgliteProviderDatabase> {
	const resolvedDataDir = preparePgliteDataDir(dataDir);
	if (cached?.dataDir === resolvedDataDir) return cached.db;

	if (cached) await closePgliteDatabaseForTests();

	const [{ PGlite: PGliteClient }, { drizzle }] = await Promise.all([
		import('@electric-sql/pglite'),
		import('drizzle-orm/pglite')
	]);
	const client = new PGliteClient(resolvedDataDir);
	const db = drizzle(client, { schema });

	cached = { dataDir: resolvedDataDir, client, db };
	return db;
}

/** Test and process-shutdown helper. */
export async function closePgliteDatabaseForTests(): Promise<void> {
	const current = cached;
	cached = undefined;
	await current?.client.close();
}
