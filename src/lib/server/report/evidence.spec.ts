import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { describe, expect, it, vi } from 'vitest';
import { createDatabaseCacheStore, createMemoryCacheStore } from '../storage/db/cache-store';
import { createLeagueRepository } from '../storage/db/league-repository';
import * as schema from '../storage/db/schema';
import {
	DefaultOpenDotaProvider,
	type OpenDotaClientLike,
	type OpenDotaProvider
} from '../providers/opendota/provider';
import { buildReportEvidence, validateEvidenceRequest } from './evidence';

const MIGRATIONS_FOLDER = join(process.cwd(), 'drizzle');
const T0 = new Date('2026-12-06T12:00:00.000Z');
const T1 = new Date('2026-12-06T13:00:00.000Z');
const MATCH_SOURCE = '8984811584';
const PUB_MATCH_ID = 9100000001;

async function openDatabase() {
	const client = new PGlite();
	const db = drizzle(client, { schema });
	await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
	return { client, db };
}

async function seedLeague(db: Awaited<ReturnType<typeof openDatabase>>['db']) {
	const repo = createLeagueRepository(db);
	const context = await repo.upsertContext(
		{ source: 'ggd2l', sourceId: 'season-a', name: 'Season A' },
		T0
	);
	const ourTeam = await repo.upsertTeam(
		{ contextId: context.row.id, source: 'ggd2l', sourceId: 'our-team', name: 'Our Team' },
		T0
	);
	const oppTeam = await repo.upsertTeam(
		{
			contextId: context.row.id,
			source: 'ggd2l',
			sourceId: 'opp-team',
			name: 'Opponent Team'
		},
		T0
	);
	const series = await repo.upsertSeries(
		{
			contextId: context.row.id,
			source: 'ggd2l',
			sourceId: 'series-1',
			status: 'completed',
			warnings: []
		},
		T0
	);

	await repo.saveMatch(
		{
			contextId: context.row.id,
			seriesId: series.row.id,
			source: 'opendota',
			sourceId: MATCH_SOURCE,
			url: `https://www.opendota.com/matches/${MATCH_SOURCE}`,
			startTime: T0,
			radiantWin: true,
			radiantTeamId: ourTeam.row.id,
			direTeamId: oppTeam.row.id,
			warnings: [],
			players: [
				{
					accountId: 1000,
					name: 'Our Player',
					playerSlot: 0,
					teamId: ourTeam.row.id,
					side: 'radiant',
					heroId: 10,
					laneRole: 1,
					position: 1,
					isWin: true
				},
				{
					accountId: 2000,
					name: 'Opp Player',
					playerSlot: 128,
					teamId: oppTeam.row.id,
					side: 'dire',
					heroId: 30,
					laneRole: 2,
					position: 2,
					isWin: false
				}
			],
			actions: [
				{
					order: 0,
					isPick: true,
					heroId: 30,
					side: 'dire',
					teamId: oppTeam.row.id
				},
				{
					order: 1,
					isPick: false,
					heroId: 31,
					side: 'dire',
					teamId: oppTeam.row.id
				},
				{
					order: 2,
					isPick: true,
					heroId: 10,
					side: 'radiant',
					teamId: ourTeam.row.id
				}
			]
		},
		T0
	);

	return { context, ourTeam, oppTeam };
}

function fakeClient(overrides: Partial<OpenDotaClientLike> = {}): OpenDotaClientLike {
	return {
		getPlayerMatches: () =>
			Promise.resolve({
				matches: [
					{
						matchId: Number(MATCH_SOURCE),
						heroId: 30,
						playerSlot: 128,
						radiantWin: true,
						startTime: Math.floor(T0.getTime() / 1000),
						lobbyType: 7,
						gameMode: 1,
						leagueId: 0
					},
					{
						matchId: PUB_MATCH_ID,
						heroId: 30,
						playerSlot: 128,
						radiantWin: false,
						startTime: Math.floor(T0.getTime() / 1000),
						lobbyType: 7,
						gameMode: 1,
						leagueId: 0
					}
				],
				skipped: 0
			}),
		getMatchDetails: () => Promise.reject(new Error('not used')),
		getHeroConstants: () => Promise.reject(new Error('not used')),
		getHeroMatchups: (heroId) =>
			Promise.resolve({
				heroId,
				matchups: [
					{ enemyHeroId: 30, games: 400, wins: 120 },
					{ enemyHeroId: 99, games: 400, wins: 120 }
				],
				skipped: 0
			}),
		getHeroStats: () =>
			Promise.resolve({
				heroes: [
					{ heroId: 10, games: 10_000, wins: 4_400 },
					{ heroId: 11, games: 10_000, wins: 4_400 },
					{ heroId: 30, games: 10_000, wins: 5_600 },
					{ heroId: 99, games: 10_000, wins: 5_600 }
				],
				skipped: 0
			}),
		...overrides
	};
}

describe('buildReportEvidence', () => {
	it('wires known league ids into pub normalization and exposes current-team actions', async () => {
		const { client, db } = await openDatabase();
		try {
			await seedLeague(db);
			const provider = new DefaultOpenDotaProvider({
				client: fakeClient(),
				cache: createMemoryCacheStore(),
				now: () => T0
			});

			const evidence = await buildReportEvidence(
				{
					contextSourceId: 'season-a',
					contextName: 'Season A',
					ownTeamSourceId: 'our-team',
					opponentTeamSourceId: 'opp-team',
					opponentTeamName: 'Opponent Team',
					players: [
						{
							playerId: 'opp-1',
							side: 'opponent',
							name: 'Opp Player',
							position: 2,
							teamSourceId: 'opp-team',
							openDotaAccountId: 2000
						},
						{
							playerId: 'us-1',
							side: 'us',
							name: 'Our Player',
							position: 1,
							teamSourceId: 'our-team',
							openDotaAccountId: 1000
						}
					]
				},
				{ db, openDota: provider, now: () => T0 }
			);

			expect(evidence.team.find((entry) => entry.heroId === 30)).toMatchObject({
				games: 1,
				picks: 1,
				bans: 0,
				headToHeadGames: 1,
				headToHeadPicks: 1,
				headToHeadBans: 0
			});
			expect(evidence.team.find((entry) => entry.heroId === 31)).toMatchObject({
				picks: 0,
				bans: 1,
				headToHeadGames: 1,
				headToHeadPicks: 0,
				headToHeadBans: 1
			});

			const opponent = evidence.players.find((entry) => entry.playerId === 'opp-1');
			expect(opponent?.league).toEqual([
				expect.objectContaining({
					heroId: 30,
					teamRelation: 'current',
					games: 1,
					wins: 0,
					positionGames: 1
				})
			]);
			// The stored league match id is excluded from pub even though its
			// OpenDota lobby fields look public, so only PUB_MATCH_ID remains.
			expect(opponent?.pub).toEqual([expect.objectContaining({ heroId: 30, games: 1, wins: 1 })]);
			expect(opponent?.warnings).toEqual([]);
		} finally {
			await client.close();
		}
	});

	it('does not fabricate head-to-head matches when our team id is absent', async () => {
		const { client, db } = await openDatabase();
		try {
			await seedLeague(db);
			const provider = new DefaultOpenDotaProvider({
				client: fakeClient(),
				cache: createMemoryCacheStore(),
				now: () => T0
			});

			const evidence = await buildReportEvidence(
				{
					contextSourceId: 'season-a',
					opponentTeamSourceId: 'opp-team',
					players: []
				},
				{ db, openDota: provider, now: () => T0 }
			);

			expect(evidence.team.length).toBeGreaterThan(0);
			for (const hero of evidence.team) {
				expect(hero.headToHeadGames).toBe(0);
				expect(hero.headToHeadPicks).toBe(0);
				expect(hero.headToHeadBans).toBe(0);
			}
			expect(new Set(evidence.team.map((hero) => hero.heroId)).size).toBe(evidence.team.length);
		} finally {
			await client.close();
		}
	});

	it('warns instead of silently treating unconfirmed current-team history as certain', async () => {
		const { client, db } = await openDatabase();
		try {
			await seedLeague(db);
			const provider = new DefaultOpenDotaProvider({
				client: fakeClient(),
				cache: createMemoryCacheStore(),
				now: () => T0
			});

			const evidence = await buildReportEvidence(
				{
					contextSourceId: 'season-a',
					opponentTeamSourceId: 'opp-team',
					players: [
						{
							playerId: 'opp-1',
							side: 'opponent',
							name: 'Opp Player',
							position: 2,
							openDotaAccountId: 2000
						}
					]
				},
				{ db, openDota: provider, now: () => T0 }
			);

			const opponent = evidence.players[0];
			expect(opponent?.league.every((sample) => sample.teamRelation === 'earlier')).toBe(true);
			expect(opponent?.warnings.join(' ')).toContain('current-team relation is unconfirmed');
		} finally {
			await client.close();
		}
	});

	it('keeps league evidence and a warning when pub history fails', async () => {
		const { client, db } = await openDatabase();
		try {
			await seedLeague(db);
			const failing: OpenDotaProvider = {
				getPlayerHeroHistory: () => Promise.reject(new Error('private profile')),
				getMatchDetails: () => Promise.reject(new Error('not used')),
				getHeroConstants: () => Promise.reject(new Error('not used')),
				getHeroMatchups: () => Promise.reject(new Error('not used')),
				getHeroStats: () => Promise.reject(new Error('not used'))
			};

			const evidence = await buildReportEvidence(
				{
					contextSourceId: 'season-a',
					opponentTeamSourceId: 'opp-team',
					players: [
						{
							playerId: 'opp-1',
							side: 'opponent',
							name: 'Opp Player',
							position: 2,
							teamSourceId: 'opp-team',
							openDotaAccountId: 2000
						}
					]
				},
				{ db, openDota: failing, now: () => T0 }
			);

			const opponent = evidence.players[0];
			expect(opponent?.league).toHaveLength(1);
			expect(opponent?.pub).toEqual([]);
			expect(opponent?.warnings.join(' ')).toContain('Recent pub history could not be loaded');
		} finally {
			await client.close();
		}
	});

	it('warns when league/custom pub rows were omitted and not durably imported', async () => {
		const { client, db } = await openDatabase();
		try {
			const openDota: OpenDotaProvider = {
				getPlayerHeroHistory: (accountId) =>
					Promise.resolve({
						accountId,
						league: [],
						pub: [],
						totals: {
							fetched: 3,
							unique: 3,
							league: 2,
							custom: 1,
							pub: 0,
							knownLeague: 0,
							duplicates: 0,
							skipped: 0
						},
						fetchedAt: T0.toISOString(),
						stale: false
					}),
				getMatchDetails: () => Promise.reject(new Error('not used')),
				getHeroConstants: () => Promise.reject(new Error('not used')),
				getHeroMatchups: () => Promise.reject(new Error('not used')),
				getHeroStats: () => Promise.reject(new Error('not used'))
			};

			const evidence = await buildReportEvidence(
				{
					players: [
						{
							playerId: 'opp-1',
							side: 'opponent',
							name: 'Opp Player',
							openDotaAccountId: 2000
						}
					]
				},
				{ db, openDota, now: () => T0 }
			);

			expect(evidence.players[0]?.pub).toEqual([]);
			expect(evidence.players[0]?.warnings.join(' ')).toContain(
				'2 league/custom game(s) that were omitted from pub evidence'
			);
		} finally {
			await client.close();
		}
	});

	it('fetches matchups only for distinct active planned heroes and reuses the 24-hour cache', async () => {
		const { client, db } = await openDatabase();
		try {
			await seedLeague(db);
			const base = fakeClient();
			const getHeroMatchups = vi.fn((heroId: number) => base.getHeroMatchups(heroId));
			const provider = new DefaultOpenDotaProvider({
				client: fakeClient({ getHeroMatchups }),
				cache: createDatabaseCacheStore(db),
				now: () => T0
			});
			const request = {
				contextSourceId: 'season-a',
				opponentTeamSourceId: 'opp-team',
				plannedHeroIds: [10, 10, 11],
				players: [
					{
						playerId: 'opp-1',
						side: 'opponent' as const,
						name: 'Opp Player',
						position: 2 as const,
						teamSourceId: 'opp-team',
						openDotaAccountId: 2000
					}
				]
			};

			const first = await buildReportEvidence(request, {
				db,
				openDota: provider,
				now: () => T0
			});
			const second = await buildReportEvidence(request, {
				db,
				openDota: provider,
				now: () => T1
			});

			expect(getHeroMatchups.mock.calls.map(([heroId]) => heroId)).toEqual([10, 11]);
			expect(first.matchups?.rows.map((row) => [row.plannedHeroId, row.enemyHeroId])).toEqual([
				[10, 30],
				[11, 30]
			]);
			expect(first.matchups?.rows.some((row) => row.enemyHeroId === 99)).toBe(false);
			expect(second.matchups?.rows).toEqual(first.matchups?.rows);
			expect(second.matchups?.stale).toBe(false);
			// A fresh cache repeat must not look newly fetched.
			expect(first.matchups?.fetchedAt).toBe(T0.toISOString());
			expect(second.matchups?.fetchedAt).toBe(T0.toISOString());
			expect(second.fetchedAt).toBe(T1.toISOString());
		} finally {
			await client.close();
		}
	});

	it('clamps matchup fetching above 25 planned heroes without losing other evidence', async () => {
		const { client, db } = await openDatabase();
		try {
			await seedLeague(db);
			const plannedHeroIds = Array.from({ length: 30 }, (_, index) => index + 1);
			const getHeroMatchups = vi.fn((heroId: number) =>
				Promise.resolve({
					heroId,
					matchups: [{ enemyHeroId: 30, games: 400, wins: 120 }],
					skipped: 0
				})
			);
			const getHeroStats = vi.fn(() =>
				Promise.resolve({
					heroes: plannedHeroIds.map((heroId) => ({
						heroId,
						games: 10_000,
						wins: 5_000
					})),
					skipped: 0
				})
			);
			const provider = new DefaultOpenDotaProvider({
				client: fakeClient({ getHeroMatchups, getHeroStats }),
				cache: createMemoryCacheStore(),
				now: () => T0
			});

			const evidence = await buildReportEvidence(
				{
					contextSourceId: 'season-a',
					opponentTeamSourceId: 'opp-team',
					plannedHeroIds,
					players: [
						{
							playerId: 'opp-1',
							side: 'opponent',
							name: 'Opp Player',
							position: 2,
							teamSourceId: 'opp-team',
							openDotaAccountId: 2000
						}
					]
				},
				{ db, openDota: provider, now: () => T0 }
			);

			expect(getHeroMatchups).toHaveBeenCalledTimes(25);
			expect(getHeroMatchups.mock.calls.map(([heroId]) => heroId)).toEqual(
				plannedHeroIds.slice(0, 25)
			);
			expect(evidence.matchups?.rows).toHaveLength(25);
			expect(evidence.players[0]?.league).toHaveLength(1);
			expect(evidence.team.length).toBeGreaterThan(0);
			expect(evidence.warnings.join(' ')).toContain('additional id(s) were skipped');
		} finally {
			await client.close();
		}
	});

	it('warns when an opponent hero has matchup rows but no strength baseline', async () => {
		const { client, db } = await openDatabase();
		try {
			await seedLeague(db);
			const provider = new DefaultOpenDotaProvider({
				client: fakeClient({
					getHeroStats: () =>
						Promise.resolve({
							heroes: [{ heroId: 10, games: 10_000, wins: 4_400 }],
							skipped: 0
						})
				}),
				cache: createMemoryCacheStore(),
				now: () => T0
			});

			const evidence = await buildReportEvidence(
				{
					contextSourceId: 'season-a',
					opponentTeamSourceId: 'opp-team',
					plannedHeroIds: [10],
					players: [
						{
							playerId: 'opp-1',
							side: 'opponent',
							name: 'Opp Player',
							position: 2,
							teamSourceId: 'opp-team',
							openDotaAccountId: 2000
						}
					]
				},
				{ db, openDota: provider, now: () => T0 }
			);

			expect(evidence.matchups?.rows).toEqual([
				{ plannedHeroId: 10, enemyHeroId: 30, games: 400, wins: 120 }
			]);
			expect(evidence.matchups?.baselines).toEqual([{ heroId: 10, games: 10_000, wins: 4_400 }]);
			expect(evidence.warnings.join(' ')).toContain('enemy hero id(s) 30');
			expect(evidence.players[0]?.league).toHaveLength(1);
		} finally {
			await client.close();
		}
	});

	it('skips matchup fetching when baselines fail and keeps other evidence intact', async () => {
		const { client, db } = await openDatabase();
		try {
			await seedLeague(db);
			const base = fakeClient();
			const getHeroMatchups = vi.fn((heroId: number) => base.getHeroMatchups(heroId));
			const provider = new DefaultOpenDotaProvider({
				client: fakeClient({
					getHeroMatchups,
					getHeroStats: () => Promise.reject(new Error('stats unavailable'))
				}),
				cache: createMemoryCacheStore(),
				now: () => T0
			});

			const evidence = await buildReportEvidence(
				{
					contextSourceId: 'season-a',
					opponentTeamSourceId: 'opp-team',
					plannedHeroIds: [10],
					players: [
						{
							playerId: 'opp-1',
							side: 'opponent',
							name: 'Opp Player',
							position: 2,
							teamSourceId: 'opp-team',
							openDotaAccountId: 2000
						}
					]
				},
				{ db, openDota: provider, now: () => T0 }
			);

			expect(evidence.matchups?.rows).toEqual([]);
			expect(evidence.matchups?.baselines).toEqual([]);
			expect(getHeroMatchups).not.toHaveBeenCalled();
			expect(evidence.team.length).toBeGreaterThan(0);
			expect(evidence.players[0]?.league).toHaveLength(1);
			expect(evidence.warnings.join(' ')).toContain('baselines could not be loaded');
		} finally {
			await client.close();
		}
	});

	it('warns and keeps team/player evidence when one matchup fetch fails', async () => {
		const { client, db } = await openDatabase();
		try {
			await seedLeague(db);
			const getHeroMatchups = vi.fn((heroId: number) =>
				heroId === 11
					? Promise.reject(new Error('matchup table unavailable'))
					: fakeClient().getHeroMatchups(heroId)
			);
			const provider = new DefaultOpenDotaProvider({
				client: fakeClient({ getHeroMatchups }),
				cache: createMemoryCacheStore(),
				now: () => T0
			});

			const evidence = await buildReportEvidence(
				{
					contextSourceId: 'season-a',
					opponentTeamSourceId: 'opp-team',
					plannedHeroIds: [10, 11],
					players: [
						{
							playerId: 'opp-1',
							side: 'opponent',
							name: 'Opp Player',
							position: 2,
							teamSourceId: 'opp-team',
							openDotaAccountId: 2000
						}
					]
				},
				{ db, openDota: provider, now: () => T0 }
			);

			expect(evidence.matchups?.rows.map((row) => row.plannedHeroId)).toEqual([10]);
			expect(evidence.team.length).toBeGreaterThan(0);
			expect(evidence.players[0]?.league).toHaveLength(1);
			expect(evidence.warnings.join(' ')).toContain(
				'Matchups for planned hero id 11 could not be loaded'
			);
		} finally {
			await client.close();
		}
	});

	it('validates planned hero ids and deduplicates them', () => {
		expect(
			validateEvidenceRequest({ plannedHeroIds: [10, 10, 11], players: [] }).plannedHeroIds
		).toEqual([10, 11]);
		expect(() => validateEvidenceRequest({ plannedHeroIds: [0], players: [] })).toThrow(
			/planned hero id/
		);
		expect(
			validateEvidenceRequest({
				plannedHeroIds: Array.from({ length: 30 }, (_, i) => i + 1),
				players: []
			}).plannedHeroIds
		).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
	});

	it('validates ids, sides, positions, and account ids', () => {
		expect(() =>
			validateEvidenceRequest({
				players: [{ playerId: 'p1', side: 'enemy', name: 'X' }]
			})
		).toThrow(/side/);
		expect(() =>
			validateEvidenceRequest({
				players: [{ playerId: 'p1', side: 'us', name: 'X', position: 9 }]
			})
		).toThrow(/position/);
		expect(() =>
			validateEvidenceRequest({
				players: [{ playerId: 'p1', side: 'us', name: 'X', openDotaAccountId: -1 }]
			})
		).toThrow(/openDotaAccountId/);
	});
});
