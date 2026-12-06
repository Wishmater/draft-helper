import { defineConfig } from 'drizzle-kit';
import { resolveProviderCacheConfig } from './src/lib/server/storage/db/backend';

const base = {
	schema: './src/lib/server/storage/db/schema.ts',
	out: './drizzle',
	dialect: 'postgresql' as const,
	strict: true,
	verbose: true
};

const cache = resolveProviderCacheConfig(process.env);

export default cache.backend === 'pglite'
	? defineConfig({
			...base,
			driver: 'pglite',
			dbCredentials: { url: cache.dataDir }
		})
	: cache.backend === 'neon'
		? defineConfig({
				...base,
				dbCredentials: { url: cache.databaseUrl }
			})
		: (() => {
				throw new Error(
					'The memory cache backend has no database migrations; set PROVIDER_CACHE_BACKEND=pglite or neon.'
				);
			})();
