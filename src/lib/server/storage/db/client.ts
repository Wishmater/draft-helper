/**
 * Lazy Neon connection for server-only code.
 *
 * Manual workspaces never import this module. The backend resolver guarantees a
 * `DATABASE_URL` before this runs; the guard here makes a direct misuse produce
 * a clear configuration error instead of a confusing driver failure.
 */

import { neon } from '@neondatabase/serverless';
import { drizzle, type NeonHttpDatabase } from 'drizzle-orm/neon-http';
import { DATABASE_URL_ENV, ProviderStorageConfigError } from './backend';
import * as schema from './schema';

export type NeonProviderDatabase = NeonHttpDatabase<typeof schema>;

let cachedDatabase: { url: string; db: NeonProviderDatabase } | undefined;

export function getNeonDatabase(databaseUrl: string): NeonProviderDatabase {
	const url = databaseUrl.trim();
	if (!url) {
		throw new ProviderStorageConfigError(
			`The Neon provider cache backend requires ${DATABASE_URL_ENV}.`
		);
	}

	if (cachedDatabase?.url === url) return cachedDatabase.db;

	const db = drizzle(neon(url), { schema });
	cachedDatabase = { url, db };
	return db;
}

/** Test helper: forget a connection created with a different environment. */
export function resetNeonDatabaseForTests(): void {
	cachedDatabase = undefined;
}
