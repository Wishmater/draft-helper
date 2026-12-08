/**
 * Narrow server-facing OpenDota provider.
 *
 * The report pages need recent player history, hero constants, matchup tables,
 * and the shared hero-strength baseline. All are cached as validated upstream
 * payloads, so repeated calls for the same key do not spend the free API budget,
 * and an upstream failure can fall back to the last cached row with
 * `stale: true`.
 */

import { getOrFetch, type CacheSource } from '../../storage/db/cache';
import { createDatabaseCacheStore, createMemoryCacheStore } from '../../storage/db/cache-store';
import type { ProviderCacheStore } from '../../storage/db/cache-store';
import { resolveProviderCacheConfig } from '../../storage/db/backend';
import { getNeonDatabase } from '../../storage/db/client';
import { closePgliteDatabaseForTests, getPgliteDatabase } from '../../storage/db/pglite';
import { DEFAULT_MATCH_LIMIT, MAX_MATCH_LIMIT, OpenDotaClient } from './client';
import { OpenDotaError } from './errors';
import { normalizePlayerHeroHistory, type PlayerHeroHistoryResult } from './history';
import type {
	HeroConstantsResult,
	HeroMatchupsResult,
	HeroStatsResult,
	ParsedHeroConstants,
	ParsedHeroMatchups,
	ParsedHeroStats,
	ParsedMatchDetails,
	ParsedMatches
} from './types';

/** OpenDota history is a pub scouting window, not live data. */
export const PLAYER_HISTORY_FRESH_MS = 6 * 60 * 60 * 1000;
/** Match details are immutable once public, but still cached for retries. */
export const MATCH_DETAILS_FRESH_MS = 6 * 60 * 60 * 1000;
/** Hero ids and roles change only with a Dota patch. */
export const HERO_CONSTANTS_FRESH_MS = 7 * 24 * 60 * 60 * 1000;
/** Matchup tables and hero-strength baselines change with the data patch. */
export const MATCHUP_FRESH_MS = 24 * 60 * 60 * 1000;

export interface MatchDetailsResult extends ParsedMatchDetails {
	fetchedAt: string;
	stale: boolean;
	source: CacheSource;
}

export interface PlayerHistoryOptions {
	limit?: number;
	knownLeagueMatchIds?: readonly number[];
}

export interface OpenDotaProvider {
	getPlayerHeroHistory(
		accountId: number,
		options?: PlayerHistoryOptions
	): Promise<PlayerHeroHistoryResult>;
	getMatchDetails(matchId: number): Promise<MatchDetailsResult>;
	getHeroConstants(): Promise<HeroConstantsResult>;
	getHeroMatchups(heroId: number): Promise<HeroMatchupsResult>;
	getHeroStats(): Promise<HeroStatsResult>;
}

export interface OpenDotaClientLike {
	getPlayerMatches(accountId: number, limit?: number): Promise<ParsedMatches>;
	getMatchDetails(matchId: number): Promise<ParsedMatchDetails>;
	getHeroConstants(): Promise<ParsedHeroConstants>;
	getHeroMatchups(heroId: number): Promise<ParsedHeroMatchups>;
	getHeroStats(): Promise<ParsedHeroStats>;
}

export interface OpenDotaProviderOptions {
	client?: OpenDotaClientLike;
	cache?: ProviderCacheStore;
	now?: () => Date;
	historyFreshMs?: number;
	matchDetailsFreshMs?: number;
	constantsFreshMs?: number;
	matchupFreshMs?: number;
}

export class DefaultOpenDotaProvider implements OpenDotaProvider {
	private readonly client: OpenDotaClientLike;
	private readonly cache: ProviderCacheStore;
	private readonly now: () => Date;
	private readonly historyFreshMs: number;
	private readonly matchDetailsFreshMs: number;
	private readonly constantsFreshMs: number;
	private readonly matchupFreshMs: number;

	constructor(options: OpenDotaProviderOptions = {}) {
		this.client = options.client ?? new OpenDotaClient();
		this.cache = options.cache ?? createMemoryCacheStore();
		this.now = options.now ?? (() => new Date());
		this.historyFreshMs = options.historyFreshMs ?? PLAYER_HISTORY_FRESH_MS;
		this.matchDetailsFreshMs = options.matchDetailsFreshMs ?? MATCH_DETAILS_FRESH_MS;
		this.constantsFreshMs = options.constantsFreshMs ?? HERO_CONSTANTS_FRESH_MS;
		this.matchupFreshMs = options.matchupFreshMs ?? MATCHUP_FRESH_MS;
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

	async getMatchDetails(matchId: number): Promise<MatchDetailsResult> {
		assertMatchId(matchId);

		const cached = await getOrFetch(this.cache, {
			key: `opendota:match-details:v1:${matchId}`,
			provider: 'opendota',
			resource: 'match-details',
			freshForMs: this.matchDetailsFreshMs,
			now: this.now,
			fetch: () => this.client.getMatchDetails(matchId)
		});

		return {
			...cached.value,
			fetchedAt: cached.fetchedAt,
			stale: cached.stale,
			source: cached.source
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

	async getHeroMatchups(heroId: number): Promise<HeroMatchupsResult> {
		assertHeroId(heroId);

		const cached = await getOrFetch(this.cache, {
			key: `opendota:hero-matchups:v1:${heroId}`,
			provider: 'opendota',
			resource: 'hero-matchups',
			freshForMs: this.matchupFreshMs,
			now: this.now,
			fetch: () => this.client.getHeroMatchups(heroId)
		});

		return {
			...cached.value,
			fetchedAt: cached.fetchedAt,
			stale: cached.stale
		};
	}

	async getHeroStats(): Promise<HeroStatsResult> {
		const cached = await getOrFetch(this.cache, {
			key: 'opendota:hero-stats:v1',
			provider: 'opendota',
			resource: 'hero-stats',
			freshForMs: this.matchupFreshMs,
			now: this.now,
			fetch: () => this.client.getHeroStats()
		});

		return {
			...cached.value,
			fetchedAt: cached.fetchedAt,
			stale: cached.stale
		};
	}
}

let sharedProvider: Promise<OpenDotaProvider> | undefined;

/**
 * Process-wide provider. Local development uses persistent PGlite by default;
 * Vercel uses Neon and requires `DATABASE_URL`. The backend can be overridden
 * with `PROVIDER_CACHE_BACKEND`.
 */
export function getOpenDotaProvider(): Promise<OpenDotaProvider> {
	sharedProvider ??= createProviderFromEnvironment().catch((error: unknown) => {
		sharedProvider = undefined;
		throw error;
	});
	return sharedProvider;
}

/** Test helper; also closes the process-wide PGlite connection. */
export async function resetOpenDotaProviderForTests(): Promise<void> {
	const pending = sharedProvider;
	sharedProvider = undefined;
	await pending?.catch(() => undefined);
	await closePgliteDatabaseForTests();
}

async function createProviderFromEnvironment(): Promise<OpenDotaProvider> {
	const config = resolveProviderCacheConfig();

	if (config.backend === 'pglite') {
		const db = await getPgliteDatabase(config.dataDir);
		return new DefaultOpenDotaProvider({ cache: createDatabaseCacheStore(db) });
	}

	if (config.backend === 'neon') {
		const db = getNeonDatabase(config.databaseUrl);
		return new DefaultOpenDotaProvider({ cache: createDatabaseCacheStore(db) });
	}

	return new DefaultOpenDotaProvider({ cache: createMemoryCacheStore() });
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

function assertMatchId(matchId: number): void {
	if (!Number.isSafeInteger(matchId) || matchId <= 0) {
		throw new OpenDotaError('invalid-input', 'OpenDota match id must be a positive integer.');
	}
}

function assertHeroId(heroId: number): void {
	if (!Number.isSafeInteger(heroId) || heroId <= 0) {
		throw new OpenDotaError('invalid-input', 'OpenDota hero id must be a positive integer.');
	}
}
