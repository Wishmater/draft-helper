import type { Match, Player, ProviderResult, SeriesRef, Team } from '../../../domain/types';
import { resolveProviderCacheConfig } from '../../storage/db/backend';
import { getOrFetch, type CacheSource } from '../../storage/db/cache';
import { createDatabaseCacheStore, createMemoryCacheStore } from '../../storage/db/cache-store';
import type { ProviderCacheStore } from '../../storage/db/cache-store';
import { getNeonDatabase } from '../../storage/db/client';
import { closePgliteDatabaseForTests, getPgliteDatabase } from '../../storage/db/pglite';
import { Ggd2lClient, type Ggd2lClientOptions, type Ggd2lEntityKind } from './client';
import { parseMatchPage, parsePlayerPage, parseTeamPage } from './parser';

export type Ggd2lLookup = { playerId: string } | { teamId: string };

/** Roster, next-series, and scoreboard discovery changes faster than history. */
export const GGD2L_DISCOVERY_FRESH_MS = 15 * 60 * 1000;

export interface Ggd2lPageResult<T> extends ProviderResult<T> {
	fetchedAt: string;
	stale: boolean;
	source: CacheSource;
}

/**
 * Read-only contract for the GGD2L public adapter.
 *
 * Implementations must use public pages only (never the disallowed /api
 * endpoints), return partial results with warnings for missing fields, and
 * keep HTML-specific details inside this provider.
 */
export interface Ggd2lProvider {
	getPlayer(playerId: string): Promise<Ggd2lPageResult<Player>>;
	getTeam(teamId: string): Promise<Ggd2lPageResult<Team>>;
	getMatch(matchId: string): Promise<Ggd2lPageResult<Match>>;
	getNextSeries(lookup: Ggd2lLookup): Promise<Ggd2lPageResult<SeriesRef | null>>;
	getLeagueHistory(lookup: Ggd2lLookup): Promise<Ggd2lPageResult<SeriesRef[]>>;
}

export interface Ggd2lProviderOptions {
	client?: Pick<Ggd2lClient, 'getPage'>;
	cache?: ProviderCacheStore;
	now?: () => Date;
	freshMs?: number;
}

export class DefaultGgd2lProvider implements Ggd2lProvider {
	private readonly client: Pick<Ggd2lClient, 'getPage'>;
	private readonly cache: ProviderCacheStore;
	private readonly now: () => Date;
	private readonly freshMs: number;

	constructor(options: Ggd2lProviderOptions = {}) {
		this.client = options.client ?? new Ggd2lClient();
		this.cache = options.cache ?? createMemoryCacheStore();
		this.now = options.now ?? (() => new Date());
		this.freshMs = options.freshMs ?? GGD2L_DISCOVERY_FRESH_MS;
	}

	getPlayer(playerId: string): Promise<Ggd2lPageResult<Player>> {
		return this.getPage('player', playerId, parsePlayerPage);
	}

	getTeam(teamId: string): Promise<Ggd2lPageResult<Team>> {
		return this.getPage('team', teamId, parseTeamPage);
	}

	getMatch(matchId: string): Promise<Ggd2lPageResult<Match>> {
		return this.getPage('match', matchId, parseMatchPage);
	}

	async getNextSeries(lookup: Ggd2lLookup): Promise<Ggd2lPageResult<SeriesRef | null>> {
		if ('playerId' in lookup) {
			const player = await this.getPlayer(lookup.playerId);
			if (player.data.nextSeries) {
				return { ...player, data: player.data.nextSeries };
			}

			if (!player.data.team) return { ...player, data: null };
			const team = await this.getTeam(player.data.team.id);
			return {
				...team,
				data: team.data.nextSeries ?? null,
				warnings: [...player.warnings, ...team.warnings]
			};
		}

		const team = await this.getTeam(lookup.teamId);
		return { ...team, data: team.data.nextSeries ?? null };
	}

	async getLeagueHistory(lookup: Ggd2lLookup): Promise<Ggd2lPageResult<SeriesRef[]>> {
		if ('playerId' in lookup) {
			const player = await this.getPlayer(lookup.playerId);
			return { ...player, data: player.data.matchHistory };
		}

		const team = await this.getTeam(lookup.teamId);
		return { ...team, data: team.data.matchHistory };
	}

	private async getPage<T>(
		resource: 'player' | 'team' | 'match',
		id: string,
		parser: (html: string, id: string) => ProviderResult<T>
	): Promise<Ggd2lPageResult<T>> {
		const kind: Ggd2lEntityKind =
			resource === 'player' ? 'players' : resource === 'team' ? 'teams' : 'matches';
		const cached = await getOrFetch(this.cache, {
			key: `ggd2l:${resource}:v1:${id}`,
			provider: 'ggd2l',
			resource,
			freshForMs: this.freshMs,
			now: this.now,
			fetch: async () => parser(await this.client.getPage(kind, id), id)
		});

		return {
			...cached.value,
			fetchedAt: cached.fetchedAt,
			stale: cached.stale,
			source: cached.source
		};
	}
}

let sharedProvider: Promise<Ggd2lProvider> | undefined;

/** Process-wide provider using the same PGlite/Neon cache as OpenDota. */
export function getGgd2lProvider(): Promise<Ggd2lProvider> {
	sharedProvider ??= createProviderFromEnvironment().catch((error: unknown) => {
		sharedProvider = undefined;
		throw error;
	});
	return sharedProvider;
}

/** Test helper; also closes the process-wide PGlite connection. */
export async function resetGgd2lProviderForTests(): Promise<void> {
	const pending = sharedProvider;
	sharedProvider = undefined;
	await pending?.catch(() => undefined);
	await closePgliteDatabaseForTests();
}

export function createGgd2lProvider(
	options: Ggd2lProviderOptions & { clientOptions?: Ggd2lClientOptions } = {}
): Ggd2lProvider {
	return new DefaultGgd2lProvider({
		...options,
		client: options.client ?? new Ggd2lClient(options.clientOptions)
	});
}

async function createProviderFromEnvironment(): Promise<Ggd2lProvider> {
	const config = resolveProviderCacheConfig();

	if (config.backend === 'pglite') {
		const db = await getPgliteDatabase(config.dataDir);
		return new DefaultGgd2lProvider({ cache: createDatabaseCacheStore(db) });
	}

	if (config.backend === 'neon') {
		const db = getNeonDatabase(config.databaseUrl);
		return new DefaultGgd2lProvider({ cache: createDatabaseCacheStore(db) });
	}

	return new DefaultGgd2lProvider({ cache: createMemoryCacheStore() });
}
