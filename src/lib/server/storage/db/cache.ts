/**
 * Fresh-cache read-through with stale fallback and in-process request
 * coalescing.
 *
 * Cache failures are never allowed to mask a working upstream or a manual
 * workspace: a broken cache read is treated as a miss, and a broken write still
 * returns the freshly fetched data. Only an upstream failure with no cached row
 * is surfaced to the caller.
 */

import type { ProviderCacheEntry, ProviderCacheStore } from './cache-store';
import { PROVIDER_CACHE_SCHEMA_VERSION } from './schema';

export type CacheSource = 'cache' | 'stale' | 'upstream';

export interface CacheFetchResult<T> {
	value: T;
	fetchedAt: string;
	expiresAt: string;
	stale: boolean;
	source: CacheSource;
}

export interface CacheFetchOptions<T> {
	key: string;
	provider: string;
	resource: string;
	/** How long a successful fetch stays fresh. */
	freshForMs: number;
	fetch: () => Promise<T>;
	now?: () => Date;
}

const inflightByStore = new WeakMap<
	ProviderCacheStore,
	Map<string, Promise<CacheFetchResult<unknown>>>
>();

export async function getOrFetch<T>(
	store: ProviderCacheStore,
	options: CacheFetchOptions<T>
): Promise<CacheFetchResult<T>> {
	const inflight = getInflight(store);
	const pending = inflight.get(options.key);
	if (pending) return pending as Promise<CacheFetchResult<T>>;

	const request = runFetch(store, options);
	inflight.set(options.key, request);

	try {
		return await request;
	} finally {
		if (inflight.get(options.key) === request) inflight.delete(options.key);
	}
}

async function runFetch<T>(
	store: ProviderCacheStore,
	options: CacheFetchOptions<T>
): Promise<CacheFetchResult<T>> {
	const now = options.now?.() ?? new Date();
	const existing = await readEntry(store, options.key);

	if (existing && existing.expiresAt.getTime() > now.getTime()) {
		return {
			value: existing.payload as T,
			fetchedAt: existing.fetchedAt.toISOString(),
			expiresAt: existing.expiresAt.toISOString(),
			stale: false,
			source: 'cache'
		};
	}

	try {
		const value = await options.fetch();
		const expiresAt = new Date(now.getTime() + options.freshForMs);
		await writeEntry(store, {
			key: options.key,
			provider: options.provider,
			resource: options.resource,
			schemaVersion: PROVIDER_CACHE_SCHEMA_VERSION,
			payload: value,
			fetchedAt: now,
			expiresAt
		});

		return {
			value,
			fetchedAt: now.toISOString(),
			expiresAt: expiresAt.toISOString(),
			stale: false,
			source: 'upstream'
		};
	} catch (error) {
		if (!existing) throw error;

		return {
			value: existing.payload as T,
			fetchedAt: existing.fetchedAt.toISOString(),
			expiresAt: existing.expiresAt.toISOString(),
			stale: true,
			source: 'stale'
		};
	}
}

async function readEntry(
	store: ProviderCacheStore,
	key: string
): Promise<ProviderCacheEntry | null> {
	try {
		return await store.get(key);
	} catch {
		return null;
	}
}

async function writeEntry(store: ProviderCacheStore, entry: ProviderCacheEntry): Promise<void> {
	try {
		await store.put(entry);
	} catch {
		// The cache is an optimization; a database hiccup must not fail a request
		// that already has valid upstream data.
	}
}

function getInflight(store: ProviderCacheStore): Map<string, Promise<CacheFetchResult<unknown>>> {
	let inflight = inflightByStore.get(store);
	if (!inflight) {
		inflight = new Map();
		inflightByStore.set(store, inflight);
	}

	return inflight;
}
