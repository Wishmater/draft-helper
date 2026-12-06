/**
 * Database connection for durable league history.
 *
 * Durable records must never use the process-local memory cache backend. Local
 * development reuses the persistent PGlite connection; deployed environments
 * use the same shared Neon database and migration set as the provider cache.
 */

import { resolveProviderCacheConfig, ProviderStorageConfigError } from './backend';
import type { ProviderDatabase } from './cache-store';
import { getNeonDatabase } from './client';
import { getPgliteDatabase } from './pglite';

export async function getLeagueDatabase(): Promise<ProviderDatabase> {
	const config = resolveProviderCacheConfig();

	if (config.backend === 'pglite') {
		return getPgliteDatabase(config.dataDir);
	}

	if (config.backend === 'neon') {
		return getNeonDatabase(config.databaseUrl);
	}

	throw new ProviderStorageConfigError(
		'Durable league history requires the pglite or neon database backend; the memory provider cache cannot store it.'
	);
}
