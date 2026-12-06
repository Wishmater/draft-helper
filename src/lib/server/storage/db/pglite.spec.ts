import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { describe, expect, it, vi } from 'vitest';
import { getOrFetch } from './cache';
import { createDatabaseCacheStore, type ProviderCacheEntry } from './cache-store';
import { closePgliteDatabaseForTests, getPgliteDatabase } from './pglite';
import * as schema from './schema';
import { PROVIDER_CACHE_SCHEMA_VERSION, providerCache } from './schema';

const MIGRATIONS_FOLDER = join(process.cwd(), 'drizzle');
const T0 = new Date('2026-12-06T12:00:00.000Z');
const T1 = new Date('2026-12-06T14:00:00.000Z');

async function openDatabase(dataDir?: string) {
	const client = dataDir ? new PGlite(dataDir) : new PGlite();
	const db = drizzle(client, { schema });
	await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
	return { client, db, store: createDatabaseCacheStore(db) };
}

function cacheEntry(overrides: Partial<ProviderCacheEntry> = {}): ProviderCacheEntry {
	return {
		key: 'test:pglite',
		provider: 'test',
		resource: 'thing',
		schemaVersion: PROVIDER_CACHE_SCHEMA_VERSION,
		payload: { value: 'stored' },
		fetchedAt: T0,
		expiresAt: T1,
		...overrides
	};
}

describe('PGlite provider cache', () => {
	it('applies the committed migration and reads back a written cache entry', async () => {
		const { client, db, store } = await openDatabase();

		try {
			await store.put(cacheEntry());
			const loaded = await store.get('test:pglite');
			const rows = await db.select().from(providerCache);

			expect(loaded).toEqual(cacheEntry());
			expect(rows).toHaveLength(1);
			expect(rows[0]?.payload).toEqual({ value: 'stored' });
		} finally {
			await client.close();
		}
	});

	it('preserves fresh cache hits and stale fallback', async () => {
		const { client, store } = await openDatabase();
		let now = T0;
		const fetcher = vi
			.fn<() => Promise<{ value: string }>>()
			.mockResolvedValueOnce({ value: 'upstream' })
			.mockRejectedValueOnce(new Error('upstream down'));

		try {
			const first = await getOrFetch(store, {
				key: 'test:fresh-stale',
				provider: 'test',
				resource: 'thing',
				freshForMs: 60 * 60 * 1000,
				fetch: fetcher,
				now: () => now
			});
			const fresh = await getOrFetch(store, {
				key: 'test:fresh-stale',
				provider: 'test',
				resource: 'thing',
				freshForMs: 60 * 60 * 1000,
				fetch: fetcher,
				now: () => now
			});

			now = T1;
			const stale = await getOrFetch(store, {
				key: 'test:fresh-stale',
				provider: 'test',
				resource: 'thing',
				freshForMs: 60 * 60 * 1000,
				fetch: fetcher,
				now: () => now
			});

			expect(first.source).toBe('upstream');
			expect(fresh.source).toBe('cache');
			expect(stale.source).toBe('stale');
			expect(stale.value).toEqual({ value: 'upstream' });
			expect(stale.fetchedAt).toBe(T0.toISOString());
			expect(fetcher).toHaveBeenCalledTimes(2);
		} finally {
			await client.close();
		}
	});

	it('persists data in a temporary directory across reopen', async () => {
		const dataDir = mkdtempSync(join('/tmp/opencode', 'draft-helper-pglite-'));

		try {
			const first = await openDatabase(dataDir);
			try {
				await first.store.put(cacheEntry({ key: 'test:persistent' }));
			} finally {
				await first.client.close();
			}

			const second = await openDatabase(dataDir);
			try {
				const loaded = await second.store.get('test:persistent');
				expect(loaded).toEqual(cacheEntry({ key: 'test:persistent' }));
			} finally {
				await second.client.close();
			}
		} finally {
			rmSync(dataDir, { recursive: true, force: true });
		}
	});

	it('creates a nested configured directory through the module connection', async () => {
		const root = mkdtempSync(join('/tmp/opencode', 'draft-helper-pglite-module-'));
		const dataDir = join(root, 'nested', 'pglite');

		try {
			const db = await getPgliteDatabase(dataDir);
			await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
			const store = createDatabaseCacheStore(db);

			await store.put(cacheEntry({ key: 'test:module' }));
			const loaded = await store.get('test:module');

			expect(loaded).toEqual(cacheEntry({ key: 'test:module' }));
		} finally {
			await closePgliteDatabaseForTests();
			rmSync(root, { recursive: true, force: true });
		}
	});
});
