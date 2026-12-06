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

export async function getPgliteDatabase(dataDir: string): Promise<PgliteProviderDatabase> {
	const resolvedDataDir = resolve(dataDir);
	if (cached?.dataDir === resolvedDataDir) return cached.db;

	if (cached) await closePgliteDatabaseForTests();

	mkdirSync(dirname(resolvedDataDir), { recursive: true });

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
