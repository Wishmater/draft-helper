/**
 * Two implementations of the narrow cache store contract:
 *
 * - Postgres/Drizzle for PGlite locally and Neon in deployed environments.
 * - An in-memory map for tests and an explicit non-persistent fallback.
 *
 * PGlite and Neon share the same schema and query builder code; only their
 * connection modules differ. The rest of the provider only sees
 * `ProviderCacheStore`, so cache behavior is identical and can be tested
 * without a live hosted database.
 */

import { eq } from 'drizzle-orm';
import type { NeonProviderDatabase } from './client';
import type { PgliteProviderDatabase } from './pglite';
import { PROVIDER_CACHE_SCHEMA_VERSION, providerCache } from './schema';

/** Both connections expose the same Drizzle Postgres query builder surface. */
export type ProviderDatabase = NeonProviderDatabase | PgliteProviderDatabase;

export interface ProviderCacheEntry<T = unknown> {
	key: string;
	provider: string;
	resource: string;
	schemaVersion: number;
	payload: T;
	fetchedAt: Date;
	expiresAt: Date;
}

export interface ProviderCacheStore {
	get(key: string): Promise<ProviderCacheEntry | null>;
	put(entry: ProviderCacheEntry): Promise<void>;
}

export function createDatabaseCacheStore(db: ProviderDatabase): ProviderCacheStore {
	return {
		async get(key) {
			const [row] = await db
				.select()
				.from(providerCache)
				.where(eq(providerCache.key, key))
				.limit(1);

			if (!row || row.schemaVersion !== PROVIDER_CACHE_SCHEMA_VERSION) return null;

			return {
				key: row.key,
				provider: row.provider,
				resource: row.resource,
				schemaVersion: row.schemaVersion,
				payload: row.payload,
				fetchedAt: row.fetchedAt,
				expiresAt: row.expiresAt
			};
		},

		async put(entry) {
			const now = new Date();

			await db
				.insert(providerCache)
				.values({
					key: entry.key,
					provider: entry.provider,
					resource: entry.resource,
					schemaVersion: entry.schemaVersion,
					payload: entry.payload,
					fetchedAt: entry.fetchedAt,
					expiresAt: entry.expiresAt,
					updatedAt: now
				})
				.onConflictDoUpdate({
					target: providerCache.key,
					set: {
						provider: entry.provider,
						resource: entry.resource,
						schemaVersion: entry.schemaVersion,
						payload: entry.payload,
						fetchedAt: entry.fetchedAt,
						expiresAt: entry.expiresAt,
						updatedAt: now
					}
				});
		}
	};
}

export function createMemoryCacheStore(
	initial: Iterable<ProviderCacheEntry> = []
): ProviderCacheStore {
	const entries = new Map<string, ProviderCacheEntry>();
	for (const entry of initial) entries.set(entry.key, cloneEntry(entry));

	return {
		get(key) {
			const entry = entries.get(key);
			return Promise.resolve(entry ? cloneEntry(entry) : null);
		},

		put(entry) {
			entries.set(entry.key, cloneEntry(entry));
			return Promise.resolve();
		}
	};
}

function cloneEntry(entry: ProviderCacheEntry): ProviderCacheEntry {
	return {
		...entry,
		payload: structuredClone(entry.payload),
		fetchedAt: new Date(entry.fetchedAt),
		expiresAt: new Date(entry.expiresAt)
	};
}
