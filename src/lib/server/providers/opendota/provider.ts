/**
 * Narrow server-facing OpenDota provider.
 *
 * Task 06 and later report pages only need recent player history and hero
 * constants. Both are cached as validated upstream payloads, so repeated calls
 * for the same account id do not spend the free API budget, and an upstream
 * failure can fall back to the last cached row with `stale: true`.
 */

import { getOrFetch } from '../../storage/db/cache';
import { createDatabaseCacheStore, createMemoryCacheStore } from '../../storage/db/cache-store';
import type { ProviderCacheStore } from '../../storage/db/cache-store';
import { getDatabase } from '../../storage/db/client';
import { DEFAULT_MATCH_LIMIT, MAX_MATCH_LIMIT, OpenDotaClient } from './client';
import { OpenDotaError } from './errors';
import { normalizePlayerHeroHistory, type PlayerHeroHistoryResult } from './history';
import type { HeroConstantsResult, ParsedHeroConstants, ParsedMatches } from './types';

/** OpenDota history is a pub scouting window, not live data. */
export const PLAYER_HISTORY_FRESH_MS = 6 * 60 * 60 * 1000;
/** Hero ids and roles change only with a Dota patch. */
export const HERO_CONSTANTS_FRESH_MS = 7 * 24 * 60 * 60 * 1000;

export interface PlayerHistoryOptions {
	limit?: number;
	knownLeagueMatchIds?: readonly number[];
}

export interface OpenDotaProvider {
	getPlayerHeroHistory(
		accountId: number,
		options?: PlayerHistoryOptions
	): Promise<PlayerHeroHistoryResult>;
	getHeroConstants(): Promise<HeroConstantsResult>;
}

export interface OpenDotaClientLike {
	getPlayerMatches(accountId: number, limit?: number): Promise<ParsedMatches>;
	getHeroConstants(): Promise<ParsedHeroConstants>;
}

export interface OpenDotaProviderOptions {
	client?: OpenDotaClientLike;
	cache?: ProviderCacheStore;
	now?: () => Date;
	historyFreshMs?: number;
	constantsFreshMs?: number;
}

export class DefaultOpenDotaProvider implements OpenDotaProvider {
	private readonly client: OpenDotaClientLike;
	private readonly cache: ProviderCacheStore;
	private readonly now: () => Date;
	private readonly historyFreshMs: number;
	private readonly constantsFreshMs: number;

	constructor(options: OpenDotaProviderOptions = {}) {
		this.client = options.client ?? new OpenDotaClient();
		this.cache = options.cache ?? createMemoryCacheStore();
		this.now = options.now ?? (() => new Date());
		this.historyFreshMs = options.historyFreshMs ?? PLAYER_HISTORY_FRESH_MS;
		this.constantsFreshMs = options.constantsFreshMs ?? HERO_CONSTANTS_FRESH_MS;
	}

	async getPlayerHeroHistory(
		accountId: number,
		options: PlayerHistoryOptions = {}
	): Promise<PlayerHeroHistoryResult> {
		assertAccountId(accountId);
		const limit = options.limit ?? DEFAULT_MATCH_LIMIT;
		assertLimit(limit);

		const cached = await getOrFetch(this.cache, {
			key: `opendota:player-matches:v1:${accountId}:${limit}`,
			provider: 'opendota',
			resource: 'player-matches',
			freshForMs: this.historyFreshMs,
			now: this.now,
			fetch: () => this.client.getPlayerMatches(accountId, limit)
		});

		const history = normalizePlayerHeroHistory(accountId, cached.value.matches, {
			knownLeagueMatchIds: options.knownLeagueMatchIds,
			skippedRows: cached.value.skipped
		});

		return {
			...history,
			fetchedAt: cached.fetchedAt,
			stale: cached.stale
		};
	}

	async getHeroConstants(): Promise<HeroConstantsResult> {
		const cached = await getOrFetch(this.cache, {
			key: 'opendota:hero-constants:v1',
			provider: 'opendota',
			resource: 'hero-constants',
			freshForMs: this.constantsFreshMs,
			now: this.now,
			fetch: () => this.client.getHeroConstants()
		});

		return {
			...cached.value,
			fetchedAt: cached.fetchedAt,
			stale: cached.stale
		};
	}
}

let sharedProvider: OpenDotaProvider | undefined;
let sharedMemoryCache: ProviderCacheStore | undefined;

/**
 * Process-wide provider. Uses Neon when `DATABASE_URL` is set, otherwise a
 * process-local memory cache so local development works without a database.
 */
export function getOpenDotaProvider(): OpenDotaProvider {
	if (sharedProvider) return sharedProvider;

	const db = getDatabase();
	sharedProvider = db
		? new DefaultOpenDotaProvider({ cache: createDatabaseCacheStore(db) })
		: new DefaultOpenDotaProvider({ cache: getSharedMemoryCache() });

	return sharedProvider;
}

/** Test helper; also useful if a server process changes environment in tests. */
export function resetOpenDotaProviderForTests(): void {
	sharedProvider = undefined;
	sharedMemoryCache = undefined;
}

function getSharedMemoryCache(): ProviderCacheStore {
	sharedMemoryCache ??= createMemoryCacheStore();
	return sharedMemoryCache;
}

function assertAccountId(accountId: number): void {
	if (!Number.isSafeInteger(accountId) || accountId <= 0) {
		throw new OpenDotaError('invalid-input', 'OpenDota account id must be a positive integer.');
	}
}

function assertLimit(limit: number): void {
	if (!Number.isInteger(limit) || limit < 1 || limit > MAX_MATCH_LIMIT) {
		throw new OpenDotaError(
			'invalid-input',
			`OpenDota match limit must be an integer from 1 to ${MAX_MATCH_LIMIT}.`
		);
	}
}
