/**
 * Lazy Neon connection for server-only code.
 *
 * Manual workspaces never import this module. If `DATABASE_URL` is absent the
 * provider falls back to a process-local memory cache, so development and tests
 * work without a database; production needs the environment variable for the
 * shared cross-user cache.
 */

import { neon } from '@neondatabase/serverless';
import { drizzle, type NeonHttpDatabase } from 'drizzle-orm/neon-http';
import * as schema from './schema';

export type ProviderDatabase = NeonHttpDatabase<typeof schema>;

let cachedDatabase: ProviderDatabase | null | undefined;

export function isDatabaseConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
	return Boolean(env.DATABASE_URL?.trim());
}

/** Returns null when no database is configured; never logs the connection string. */
export function getDatabase(env: NodeJS.ProcessEnv = process.env): ProviderDatabase | null {
	if (cachedDatabase !== undefined) return cachedDatabase;

	const url = env.DATABASE_URL?.trim();
	if (!url) {
		cachedDatabase = null;
		return null;
	}

	cachedDatabase = drizzle(neon(url), { schema });
	return cachedDatabase;
}

/** Test helper: forget a connection created with a different environment. */
export function resetDatabaseForTests(): void {
	cachedDatabase = undefined;
}
