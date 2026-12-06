import { defineConfig } from 'drizzle-kit';
import { resolveProviderCacheConfig } from './src/lib/server/storage/db/backend';
import { preparePgliteDataDir } from './src/lib/server/storage/db/pglite';

const base = {
	schema: './src/lib/server/storage/db/schema.ts',
	out: './drizzle',
	dialect: 'postgresql' as const,
	strict: true,
	verbose: true
};

const cache = resolveProviderCacheConfig(process.env);

function pgliteConfig(dataDir: string) {
	return defineConfig({
		...base,
		driver: 'pglite',
		dbCredentials: { url: preparePgliteDataDir(dataDir) }
	});
}

export default cache.backend === 'pglite'
	? pgliteConfig(cache.dataDir)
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
