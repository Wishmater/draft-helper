import { describe, expect, it } from 'vitest';
import {
	DEFAULT_PGLITE_DATA_DIR,
	ProviderStorageConfigError,
	resolveProviderCacheConfig
} from './backend';

describe('resolveProviderCacheConfig', () => {
	it('defaults local development to persistent PGlite', () => {
		expect(resolveProviderCacheConfig({})).toEqual({
			backend: 'pglite',
			dataDir: DEFAULT_PGLITE_DATA_DIR
		});
	});

	it('allows a local PGlite data directory override', () => {
		const config = resolveProviderCacheConfig({ PGLITE_DATA_DIR: '/tmp/custom-pglite' });

		expect(config).toEqual({ backend: 'pglite', dataDir: '/tmp/custom-pglite' });
	});

	it('uses Neon on Vercel when DATABASE_URL is present', () => {
		const config = resolveProviderCacheConfig({
			VERCEL: '1',
			DATABASE_URL: 'postgresql://example/database'
		});

		expect(config).toEqual({
			backend: 'neon',
			databaseUrl: 'postgresql://example/database'
		});
	});

	it('fails clearly when Neon is selected without DATABASE_URL', () => {
		expect(() => resolveProviderCacheConfig({ VERCEL: '1' })).toThrow(ProviderStorageConfigError);
		expect(() => resolveProviderCacheConfig({ PROVIDER_CACHE_BACKEND: 'neon' })).toThrow(
			/DATABASE_URL/
		);
	});

	it('prevents PGlite from running on Vercel', () => {
		expect(() =>
			resolveProviderCacheConfig({ VERCEL: '1', PROVIDER_CACHE_BACKEND: 'pglite' })
		).toThrow(/cannot run on Vercel/);
	});

	it('honours an explicit backend even when another value is available', () => {
		expect(
			resolveProviderCacheConfig({
				PROVIDER_CACHE_BACKEND: 'pglite',
				DATABASE_URL: 'postgresql://example/database'
			})
		).toEqual({ backend: 'pglite', dataDir: DEFAULT_PGLITE_DATA_DIR });

		expect(
			resolveProviderCacheConfig({
				PROVIDER_CACHE_BACKEND: 'neon',
				DATABASE_URL: 'postgresql://example/database'
			})
		).toEqual({ backend: 'neon', databaseUrl: 'postgresql://example/database' });

		expect(resolveProviderCacheConfig({ PROVIDER_CACHE_BACKEND: 'memory' })).toEqual({
			backend: 'memory'
		});
	});

	it('rejects unknown backend names', () => {
		expect(() => resolveProviderCacheConfig({ PROVIDER_CACHE_BACKEND: 'sqlite' })).toThrow(
			/one of: pglite, neon, memory/
		);
	});
});
