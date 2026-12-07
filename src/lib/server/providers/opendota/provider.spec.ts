import { describe, expect, it, vi } from 'vitest';
import { createMemoryCacheStore } from '../../storage/db/cache-store';
import { PROVIDER_CACHE_SCHEMA_VERSION } from '../../storage/db/schema';
import { OpenDotaClient } from './client';
import { DefaultOpenDotaProvider, type OpenDotaClientLike } from './provider';
import type { OpenDotaMatch } from './types';

const ACCOUNT_ID = 70388657;
const T0 = new Date('2026-12-06T12:00:00.000Z');
const T1 = new Date('2026-12-06T20:00:00.000Z');
const LATER = new Date('2026-12-20T12:00:00.000Z');

const MATCH: OpenDotaMatch = {
	matchId: 9001,
	heroId: 10,
	playerSlot: 0,
	radiantWin: true,
	startTime: 1765000000,
	lobbyType: 7,
	gameMode: 1,
	leagueId: 0
};

const MATCH_DETAILS = {
	match: {
		matchId: 9001,
		startTime: 1765000000,
		radiantWin: true,
		players: [
			{
				playerSlot: 0,
				accountId: 70388657,
				heroId: 10,
				isRadiant: true,
				isWin: true
			}
		],
		picksBans: [{ order: 0, isPick: false, heroId: 10, team: 0 as const }]
	},
	skippedPlayers: 0,
	skippedDraftActions: 0,
	warnings: []
};

function createClient(overrides: Partial<OpenDotaClientLike> = {}) {
	const getPlayerMatches = vi.fn(() => Promise.resolve({ matches: [MATCH], skipped: 0 }));
	const getMatchDetails = vi.fn(() => Promise.resolve(MATCH_DETAILS));
	const getHeroConstants = vi.fn(() =>
		Promise.resolve({
			heroes: [
				{
					id: 10,
					internalName: 'npc_dota_hero_morphling',
					name: 'Morphling',
					primaryAttribute: 'agi',
					roles: ['Carry', 'Escape']
				}
			],
			skipped: 0
		})
	);
	const getHeroMatchups = vi.fn((heroId: number) =>
		Promise.resolve({
			heroId,
			matchups: [{ enemyHeroId: 2, games: 42, wins: 21 }],
			skipped: 0
		})
	);
	const getHeroStats = vi.fn(() =>
		Promise.resolve({
			heroes: [
				{ heroId: 10, games: 1000, wins: 520 },
				{ heroId: 2, games: 1000, wins: 480 }
			],
			skipped: 0
		})
	);
	const client: OpenDotaClientLike = {
		getPlayerMatches,
		getMatchDetails,
		getHeroConstants,
		getHeroMatchups,
		getHeroStats,
		...overrides
	};

	return {
		client,
		getPlayerMatches,
		getMatchDetails,
		getHeroConstants,
		getHeroMatchups,
		getHeroStats
	};
}

describe('DefaultOpenDotaProvider', () => {
	it('turns one account id into normalized hero history', async () => {
		const { client } = createClient();
		const provider = new DefaultOpenDotaProvider({
			client,
			cache: createMemoryCacheStore(),
			now: () => T0
		});

		const history = await provider.getPlayerHeroHistory(ACCOUNT_ID);

		expect(history.accountId).toBe(ACCOUNT_ID);
		expect(history.pub[0]).toMatchObject({
			playerId: String(ACCOUNT_ID),
			heroId: 10,
			heroName: 'Morphling',
			scope: 'pub',
			games: 1,
			wins: 1
		});
		expect(history.fetchedAt).toBe(T0.toISOString());
		expect(history.stale).toBe(false);
	});

	it('uses the fresh cache instead of calling the client again', async () => {
		const { client, getPlayerMatches, getHeroConstants } = createClient();
		const provider = new DefaultOpenDotaProvider({
			client,
			cache: createMemoryCacheStore(),
			now: () => T0
		});

		await provider.getPlayerHeroHistory(ACCOUNT_ID);
		const second = await provider.getPlayerHeroHistory(ACCOUNT_ID);
		await provider.getHeroConstants();
		await provider.getHeroConstants();

		expect(getPlayerMatches).toHaveBeenCalledTimes(1);
		expect(getHeroConstants).toHaveBeenCalledTimes(1);
		expect(second.stale).toBe(false);
	});

	it('serves stale history with the old timestamp when upstream fails', async () => {
		let now = T0;
		const getPlayerMatches = vi
			.fn<OpenDotaClientLike['getPlayerMatches']>()
			.mockResolvedValueOnce({ matches: [MATCH], skipped: 0 })
			.mockRejectedValueOnce(new Error('rate limited'));
		const { client } = createClient({ getPlayerMatches });
		const provider = new DefaultOpenDotaProvider({
			client,
			cache: createMemoryCacheStore(),
			now: () => now
		});

		await provider.getPlayerHeroHistory(ACCOUNT_ID);
		now = T1;
		const stale = await provider.getPlayerHeroHistory(ACCOUNT_ID);

		expect(stale.stale).toBe(true);
		expect(stale.fetchedAt).toBe(T0.toISOString());
		expect(stale.pub[0]?.games).toBe(1);
	});

	it('throws when upstream fails and the cache is empty', async () => {
		const { client } = createClient({
			getPlayerMatches: vi.fn(() => Promise.reject(new Error('offline')))
		});
		const provider = new DefaultOpenDotaProvider({
			client,
			cache: createMemoryCacheStore(),
			now: () => T0
		});

		await expect(provider.getPlayerHeroHistory(ACCOUNT_ID)).rejects.toThrow('offline');
	});

	it('rejects invalid account ids and limits before touching the provider', async () => {
		const { client, getPlayerMatches } = createClient();
		const provider = new DefaultOpenDotaProvider({ client, cache: createMemoryCacheStore() });

		await expect(provider.getPlayerHeroHistory(0)).rejects.toMatchObject({
			code: 'invalid-input'
		});
		await expect(provider.getPlayerHeroHistory(1, { limit: 101 })).rejects.toMatchObject({
			code: 'invalid-input'
		});
		expect(getPlayerMatches).not.toHaveBeenCalled();
	});

	it('passes known league ids through to the normalizer', async () => {
		const { client } = createClient();
		const provider = new DefaultOpenDotaProvider({
			client,
			cache: createMemoryCacheStore(),
			now: () => T0
		});

		const history = await provider.getPlayerHeroHistory(ACCOUNT_ID, {
			knownLeagueMatchIds: [MATCH.matchId]
		});

		expect(history.pub).toEqual([]);
		expect(history.league[0]?.games).toBe(1);
	});

	it('caches validated match details and reports the cache source', async () => {
		const { client, getMatchDetails } = createClient();
		const provider = new DefaultOpenDotaProvider({
			client,
			cache: createMemoryCacheStore(),
			now: () => T0
		});

		const first = await provider.getMatchDetails(9001);
		const second = await provider.getMatchDetails(9001);

		expect(first.source).toBe('upstream');
		expect(second.source).toBe('cache');
		expect(second.match.matchId).toBe(9001);
		expect(second.match.picksBans).toHaveLength(1);
		expect(getMatchDetails).toHaveBeenCalledTimes(1);
	});

	it('rejects invalid match ids before touching the client', async () => {
		const { client, getMatchDetails } = createClient();
		const provider = new DefaultOpenDotaProvider({ client, cache: createMemoryCacheStore() });

		await expect(provider.getMatchDetails(0)).rejects.toMatchObject({ code: 'invalid-input' });
		expect(getMatchDetails).not.toHaveBeenCalled();
	});

	it('returns normalized and cached hero constants', async () => {
		const { client } = createClient();
		const provider = new DefaultOpenDotaProvider({
			client,
			cache: createMemoryCacheStore(),
			now: () => T0
		});

		const constants = await provider.getHeroConstants();

		expect(constants.heroes).toEqual([
			{
				id: 10,
				internalName: 'npc_dota_hero_morphling',
				name: 'Morphling',
				primaryAttribute: 'agi',
				roles: ['Carry', 'Escape']
			}
		]);
		expect(constants.fetchedAt).toBe(T0.toISOString());
		expect(constants.stale).toBe(false);
	});

	it('caches matchup tables per planned hero for 24 hours', async () => {
		let now = T0;
		const { client, getHeroMatchups } = createClient();
		const provider = new DefaultOpenDotaProvider({
			client,
			cache: createMemoryCacheStore(),
			now: () => now
		});

		const first = await provider.getHeroMatchups(10);
		const second = await provider.getHeroMatchups(10);
		now = T1;
		const stillFresh = await provider.getHeroMatchups(10);

		expect(first.matchups).toEqual([{ enemyHeroId: 2, games: 42, wins: 21 }]);
		expect(first.fetchedAt).toBe(T0.toISOString());
		expect(second.stale).toBe(false);
		expect(stillFresh.fetchedAt).toBe(T0.toISOString());
		expect(getHeroMatchups).toHaveBeenCalledTimes(1);
		expect(getHeroMatchups).toHaveBeenCalledWith(10);
	});

	it('caches hero-strength baselines separately from matchup tables', async () => {
		const { client, getHeroStats, getHeroMatchups } = createClient();
		const provider = new DefaultOpenDotaProvider({
			client,
			cache: createMemoryCacheStore(),
			now: () => T0
		});

		const first = await provider.getHeroStats();
		const second = await provider.getHeroStats();
		await provider.getHeroMatchups(10);

		expect(first.heroes).toEqual([
			{ heroId: 10, games: 1000, wins: 520 },
			{ heroId: 2, games: 1000, wins: 480 }
		]);
		expect(second.fetchedAt).toBe(T0.toISOString());
		expect(getHeroStats).toHaveBeenCalledTimes(1);
		expect(getHeroMatchups).toHaveBeenCalledTimes(1);
	});

	it('serves stale matchup data when the 24-hour row has expired and upstream fails', async () => {
		let now = T0;
		const getHeroMatchups = vi
			.fn<OpenDotaClientLike['getHeroMatchups']>()
			.mockResolvedValueOnce({
				heroId: 10,
				matchups: [{ enemyHeroId: 2, games: 42, wins: 21 }],
				skipped: 0
			})
			.mockRejectedValueOnce(new Error('rate limited'));
		const { client } = createClient({ getHeroMatchups });
		const provider = new DefaultOpenDotaProvider({
			client,
			cache: createMemoryCacheStore(),
			now: () => now
		});

		await provider.getHeroMatchups(10);
		now = LATER;
		const stale = await provider.getHeroMatchups(10);

		expect(stale.stale).toBe(true);
		expect(stale.fetchedAt).toBe(T0.toISOString());
		expect(stale.matchups[0]?.games).toBe(42);
	});

	it('rejects an invalid hero id before touching the client', async () => {
		const { client, getHeroMatchups } = createClient();
		const provider = new DefaultOpenDotaProvider({ client, cache: createMemoryCacheStore() });

		await expect(provider.getHeroMatchups(0)).rejects.toMatchObject({ code: 'invalid-input' });
		expect(getHeroMatchups).not.toHaveBeenCalled();
	});

	it.each(['{}', '[]'])(
		'does not replace an expired hero-constants cache with an empty %s payload',
		async (body) => {
			const cachedHero = {
				id: 10,
				internalName: 'npc_dota_hero_morphling',
				name: 'Morphling',
				primaryAttribute: 'agi',
				roles: ['Carry', 'Escape']
			};
			const cache = createMemoryCacheStore([
				{
					key: 'opendota:hero-constants:v1',
					provider: 'opendota',
					resource: 'hero-constants',
					schemaVersion: PROVIDER_CACHE_SCHEMA_VERSION,
					payload: { heroes: [cachedHero], skipped: 0 },
					fetchedAt: T0,
					expiresAt: T1
				}
			]);
			const fetchMock = vi.fn(() => Promise.resolve(new Response(body, { status: 200 })));
			const provider = new DefaultOpenDotaProvider({
				client: new OpenDotaClient({ fetch: fetchMock }),
				cache,
				now: () => LATER
			});

			const constants = await provider.getHeroConstants();

			expect(fetchMock).toHaveBeenCalledTimes(1);
			expect(constants.stale).toBe(true);
			expect(constants.fetchedAt).toBe(T0.toISOString());
			expect(constants.heroes).toEqual([cachedHero]);
		}
	);
});
