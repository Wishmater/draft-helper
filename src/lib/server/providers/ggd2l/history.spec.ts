import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { describe, expect, it, vi } from 'vitest';
import type { LeagueSyncRequest } from '../../../domain/league';
import type { Match, Player, Team } from '../../../domain/types';
import {
	getHeadToHeadHistory,
	getLeagueMatchDetails,
	getTeamLeagueHistory
} from '../../storage/db/league-queries';
import * as schema from '../../storage/db/schema';
import { leagueMatches, leagueSeries, leagueTeams } from '../../storage/db/schema';
import { OpenDotaError } from '../opendota/errors';
import type { MatchDetailsResult, OpenDotaProvider } from '../opendota/provider';
import type { OpenDotaMatchDetails } from '../opendota/types';
import { syncGgd2lLeagueHistory, validateLeagueSyncRequest } from './history';
import type { Ggd2lPageResult, Ggd2lProvider } from './provider';

const MIGRATIONS_FOLDER = join(process.cwd(), 'drizzle');
const MATCH_ID = 8984811584;
const SERIES_ID = 'cmskytoib0007xhzn9vjojd0d';
const T0 = new Date('2026-12-06T12:00:00.000Z');

async function openDatabase() {
	const client = new PGlite();
	const db = drizzle(client, { schema });
	await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
	return { client, db };
}

interface SeriesFixtureOptions {
	seasonId: string;
	seasonName: string;
	teamA: { id: string; name: string };
	teamB: { id: string; name: string };
	matchIds?: number[];
	status?: Match['status'];
	/** Mirrors GGD2L collapsing one game and rendering only one team side. */
	singleSidedGame?: boolean;
	/** Simulate inverted GGD2L Card sides relative to OpenDota. */
	swapExplicitSides?: boolean;
}

function seriesPage(options: SeriesFixtureOptions): Ggd2lPageResult<Match> {
	const matchIds = options.matchIds ?? [MATCH_ID];
	const cardRadiant = options.swapExplicitSides ? options.teamB : options.teamA;
	const cardDire = options.swapExplicitSides ? options.teamA : options.teamB;
	const games = matchIds.map((matchId, index) => ({
		label: `Game ${index + 1}`,
		status: 'completed' as const,
		radiantTeamId: cardRadiant.id,
		radiantTeamName: cardRadiant.name,
		...(options.singleSidedGame ? {} : { direTeamId: cardDire.id, direTeamName: cardDire.name }),
		winnerTeamId: cardRadiant.id,
		durationSeconds: 2400 + index,
		radiantKills: 40 + index,
		direKills: 30 + index,
		openDotaMatchId: matchId,
		openDotaUrl: `https://www.opendota.com/matches/${matchId}`
	}));

	return {
		data: {
			id: SERIES_ID,
			url: `https://us.ggd2l.com/matches/${SERIES_ID}`,
			label: 'Week 4',
			scheduledAt: T0.toISOString(),
			status: options.status ?? 'completed',
			teams: [
				{ id: options.teamA.id, name: options.teamA.name, url: '' },
				{ id: options.teamB.id, name: options.teamB.name, url: '' }
			],
			season: {
				id: options.seasonId,
				name: options.seasonName,
				url: `https://us.ggd2l.com/seasons/${options.seasonId}`
			},
			games
		},
		warnings: [],
		sourceUrl: `https://us.ggd2l.com/matches/${SERIES_ID}`,
		fetchedAt: T0.toISOString(),
		stale: false,
		source: 'upstream'
	};
}

function playerPage(options: SeriesFixtureOptions): Ggd2lPageResult<Player> {
	return {
		data: {
			id: 'player-1',
			name: 'Alpha',
			url: 'https://us.ggd2l.com/players/player-1',
			team: { id: options.teamA.id, name: options.teamA.name, url: '' },
			season: {
				id: options.seasonId,
				name: options.seasonName,
				url: `https://us.ggd2l.com/seasons/${options.seasonId}`
			},
			matchHistory: [
				{
					id: SERIES_ID,
					url: `https://us.ggd2l.com/matches/${SERIES_ID}`,
					label: 'Week 4',
					status: 'completed'
				}
			],
			openDotaAccountId: 1000
		},
		warnings: [],
		sourceUrl: 'https://us.ggd2l.com/players/player-1',
		fetchedAt: T0.toISOString(),
		stale: false,
		source: 'upstream'
	};
}

function teamPage(options: SeriesFixtureOptions): Ggd2lPageResult<Team> {
	return {
		data: {
			id: options.teamA.id,
			name: options.teamA.name,
			url: '',
			roster: [],
			season: {
				id: options.seasonId,
				name: options.seasonName,
				url: ''
			},
			matchHistory: []
		},
		warnings: [],
		fetchedAt: T0.toISOString(),
		stale: false,
		source: 'upstream'
	};
}

function matchDetails(
	matchId: number,
	options: {
		radiantName: string;
		direName: string;
		radiantWin?: boolean;
		players?: boolean;
		actions?: boolean;
	} = { radiantName: 'Team A', direName: 'Team B' }
): MatchDetailsResult {
	const radiantWin = options.radiantWin ?? true;
	const players = options.players === false ? [] : buildPlayers(radiantWin);
	const picksBans: OpenDotaMatchDetails['picksBans'] =
		options.actions === false
			? []
			: Array.from({ length: 24 }, (_, order) => ({
					order,
					isPick: order >= 7,
					heroId: 50 + order,
					team: order % 2 === 0 ? 0 : 1
				}));

	const details: OpenDotaMatchDetails = {
		matchId,
		startTime: Math.floor(T0.getTime() / 1000),
		durationSeconds: 2629,
		radiantWin,
		leagueId: 20001,
		lobbyType: 1,
		gameMode: 2,
		seriesId: 1138515,
		radiantTeamId: 6901646,
		direTeamId: 10230909,
		radiantName: options.radiantName,
		direName: options.direName,
		radiantScore: 61,
		direScore: 31,
		players,
		picksBans
	};

	const warnings: string[] = [];
	if (players.length === 0) warnings.push('OpenDota returned no valid participating players.');
	if (picksBans.length === 0) warnings.push('OpenDota returned no valid pick/ban actions.');

	return {
		match: details,
		skippedPlayers: 0,
		skippedDraftActions: 0,
		warnings,
		fetchedAt: T0.toISOString(),
		stale: false,
		source: 'upstream'
	};
}

function buildPlayers(radiantWin: boolean) {
	return Array.from({ length: 10 }, (_, index) => {
		const radiant = index < 5;
		return {
			playerSlot: radiant ? index : 128 + (index - 5),
			accountId: (radiant ? 1000 : 2000) + (index % 5),
			heroId: index + 1,
			isRadiant: radiant,
			isWin: radiant === radiantWin,
			laneRole: (index % 5) + 1,
			position: (index % 5) + 1,
			name: radiant ? `Radiant ${index + 1}` : `Dire ${index - 4}`
		};
	});
}

function fakeGgd2l(options: SeriesFixtureOptions) {
	const page = seriesPage(options);
	const player = playerPage(options);
	const team = teamPage(options);
	const getMatch = vi.fn(() => Promise.resolve(page));
	const getPlayer = vi.fn(() => Promise.resolve(player));
	const getTeam = vi.fn(() => Promise.resolve(team));
	const provider: Ggd2lProvider = {
		getPlayer,
		getTeam,
		getMatch,
		getNextSeries: vi.fn(() => Promise.resolve({ ...player, data: null })),
		getLeagueHistory: vi.fn(() => Promise.resolve({ ...player, data: [] }))
	};
	return { provider, getMatch, getPlayer, getTeam };
}

function fakeOpenDota(
	details: (matchId: number) => MatchDetailsResult | Promise<MatchDetailsResult>
) {
	const getMatchDetails = vi.fn(async (matchId: number) => details(matchId));
	const provider: OpenDotaProvider = {
		getPlayerHeroHistory: vi.fn(() =>
			Promise.reject(new Error('player history is not used in this test'))
		),
		getMatchDetails,
		getHeroConstants: vi.fn(() =>
			Promise.reject(new Error('hero constants are not used in this test'))
		),
		getHeroMatchups: vi.fn(() => Promise.reject(new Error('matchups are not used in this test'))),
		getHeroStats: vi.fn(() => Promise.reject(new Error('hero stats are not used in this test')))
	};
	return { provider, getMatchDetails };
}

function explicitRequest(teamA: string, teamB: string): LeagueSyncRequest {
	void teamB;
	return {
		context: { sourceId: 'season-a', name: 'Season A' },
		team: { sourceId: teamA, name: 'Team A' },
		series: [{ id: SERIES_ID, label: 'Week 4', status: 'completed' }]
	};
}

describe('syncGgd2lLeagueHistory', () => {
	it('stores an explicit Task 06A series link and skips a repeated OpenDota fetch', async () => {
		const { client, db } = await openDatabase();
		try {
			const ggd2l = fakeGgd2l({
				seasonId: 'season-a',
				seasonName: 'Season A',
				teamA: { id: 'team-a', name: 'Team A' },
				teamB: { id: 'team-b', name: 'Team B' }
			});
			const openDota = fakeOpenDota((matchId) =>
				matchDetails(matchId, { radiantName: 'Team A', direName: 'Team B' })
			);

			const first = await syncGgd2lLeagueHistory(explicitRequest('team-a', 'team-b'), {
				db,
				ggd2l: ggd2l.provider,
				openDota: openDota.provider,
				now: () => T0
			});

			expect(first.context).toMatchObject({ sourceId: 'season-a', name: 'Season A' });
			expect(first.team).toMatchObject({ sourceId: 'team-a', name: 'Team A' });
			expect(first.series[0]).toMatchObject({
				sourceId: SERIES_ID,
				label: 'Week 4',
				status: 'completed',
				games: 1,
				storedMatches: [String(MATCH_ID)],
				skippedMatches: []
			});
			expect(first.requests).toMatchObject({
				ggd2l: { upstream: 1, cache: 0, stale: 0 },
				openDota: { upstream: 1, cache: 0, stale: 0, skipped: 0 }
			});

			const details = await getLeagueMatchDetails(db, {
				contextSourceId: 'season-a',
				sourceId: String(MATCH_ID)
			});
			expect(details?.participants).toHaveLength(10);
			expect(details?.actions).toHaveLength(24);
			expect(details?.radiantTeam?.name).toBe('Team A');
			expect(details?.direTeam?.name).toBe('Team B');

			const second = await syncGgd2lLeagueHistory(explicitRequest('team-a', 'team-b'), {
				db,
				ggd2l: ggd2l.provider,
				openDota: openDota.provider,
				now: () => T0
			});

			expect(second.series[0]?.skippedMatches).toEqual([String(MATCH_ID)]);
			expect(second.requests.openDota).toMatchObject({ upstream: 0, skipped: 1 });
			expect(openDota.getMatchDetails).toHaveBeenCalledTimes(1);
			expect((await db.select().from(leagueMatches)).length).toBe(1);
		} finally {
			await client.close();
		}
	});

	it('re-fetches a stored match that was left incomplete by a failed child write', async () => {
		const { client, db } = await openDatabase();
		try {
			const ggd2l = fakeGgd2l({
				seasonId: 'season-a',
				seasonName: 'Season A',
				teamA: { id: 'team-a', name: 'Team A' },
				teamB: { id: 'team-b', name: 'Team B' }
			});
			const openDota = fakeOpenDota((matchId) =>
				matchDetails(matchId, { radiantName: 'Team A', direName: 'Team B' })
			);

			await syncGgd2lLeagueHistory(explicitRequest('team-a', 'team-b'), {
				db,
				ggd2l: ggd2l.provider,
				openDota: openDota.provider,
				now: () => T0
			});
			await db
				.update(leagueMatches)
				.set({ childrenComplete: false })
				.where(eq(leagueMatches.sourceId, String(MATCH_ID)));

			const second = await syncGgd2lLeagueHistory(explicitRequest('team-a', 'team-b'), {
				db,
				ggd2l: ggd2l.provider,
				openDota: openDota.provider,
				now: () => T0
			});

			expect(openDota.getMatchDetails).toHaveBeenCalledTimes(2);
			expect(second.series[0]?.storedMatches).toEqual([String(MATCH_ID)]);
			expect(second.series[0]?.skippedMatches).toEqual([]);
			const [match] = await db.select().from(leagueMatches);
			expect(match?.childrenComplete).toBe(true);
		} finally {
			await client.close();
		}
	});

	it('completes a missing game side from OpenDota names and the series header', async () => {
		const { client, db } = await openDatabase();
		try {
			const ggd2l = fakeGgd2l({
				seasonId: 'season-a',
				seasonName: 'Season A',
				teamA: { id: 'team-a', name: 'Team A' },
				teamB: { id: 'team-b', name: 'Team B' },
				singleSidedGame: true
			});
			const openDota = fakeOpenDota((matchId) =>
				matchDetails(matchId, { radiantName: 'Renamed Team A', direName: 'Team B' })
			);

			const result = await syncGgd2lLeagueHistory(explicitRequest('team-a', 'team-b'), {
				db,
				ggd2l: ggd2l.provider,
				openDota: openDota.provider,
				now: () => T0
			});

			expect(result.series[0]?.warnings.join(' ')).toContain(
				'side mapping was completed from OpenDota team names and the series header'
			);
			const details = await getLeagueMatchDetails(db, {
				contextSourceId: 'season-a',
				sourceId: String(MATCH_ID)
			});
			expect(details?.radiantTeam).toMatchObject({ sourceId: 'team-a', name: 'Team A' });
			expect(details?.direTeam).toMatchObject({ sourceId: 'team-b', name: 'Team B' });
		} finally {
			await client.close();
		}
	});

	it('corrects inverted GGD2L sides so result, participants, and actions agree with OpenDota', async () => {
		const { client, db } = await openDatabase();
		try {
			const ggd2l = fakeGgd2l({
				seasonId: 'season-a',
				seasonName: 'Season A',
				teamA: { id: 'team-a', name: 'Team A' },
				teamB: { id: 'team-b', name: 'Team B' },
				swapExplicitSides: true
			});
			const openDota = fakeOpenDota((matchId) =>
				matchDetails(matchId, { radiantName: 'Team A', direName: 'Team B', radiantWin: true })
			);

			const result = await syncGgd2lLeagueHistory(explicitRequest('team-a', 'team-b'), {
				db,
				ggd2l: ggd2l.provider,
				openDota: openDota.provider,
				now: () => T0
			});

			expect(result.series[0]?.warnings.join(' ')).toContain('GGD2L side ids were reversed');
			const details = await getLeagueMatchDetails(db, {
				contextSourceId: 'season-a',
				sourceId: String(MATCH_ID)
			});
			expect(details).toMatchObject({
				radiantWin: true,
				radiantTeam: { sourceId: 'team-a', name: 'Team A' },
				direTeam: { sourceId: 'team-b', name: 'Team B' }
			});
			expect(
				details?.participants
					.filter((player) => player.side === 'radiant')
					.map((player) => player.team?.sourceId)
			).toEqual(Array(5).fill('team-a'));
			expect(
				details?.participants
					.filter((player) => player.side === 'dire')
					.map((player) => player.team?.sourceId)
			).toEqual(Array(5).fill('team-b'));
			expect(details?.actions[0]).toMatchObject({
				order: 0,
				side: 'radiant',
				team: { sourceId: 'team-a' }
			});
			expect(details?.actions[1]).toMatchObject({
				order: 1,
				side: 'dire',
				team: { sourceId: 'team-b' }
			});
		} finally {
			await client.close();
		}
	});

	it('does not assign inverted teams when OpenDota names conflict ambiguously', async () => {
		const { client, db } = await openDatabase();
		try {
			const ggd2l = fakeGgd2l({
				seasonId: 'season-a',
				seasonName: 'Season A',
				teamA: { id: 'team-a', name: 'Team A' },
				teamB: { id: 'team-b', name: 'Team B' }
			});
			const openDota = fakeOpenDota((matchId) =>
				matchDetails(matchId, { radiantName: 'Team A', direName: 'Team A' })
			);

			await syncGgd2lLeagueHistory(explicitRequest('team-a', 'team-b'), {
				db,
				ggd2l: ggd2l.provider,
				openDota: openDota.provider,
				now: () => T0
			});

			const details = await getLeagueMatchDetails(db, {
				contextSourceId: 'season-a',
				sourceId: String(MATCH_ID)
			});
			expect(details?.radiantTeam).toBeUndefined();
			expect(details?.direTeam).toBeUndefined();
			expect(details?.participants.every((player) => player.team === undefined)).toBe(true);
			expect(details?.actions.every((action) => action.team === undefined)).toBe(true);
			expect(details?.warnings.join(' ')).toContain('team attribution was left unassigned');
			expect(details?.radiantWin).toBe(true);
		} finally {
			await client.close();
		}
	});

	it('discovers the context, team, and series from one public player id', async () => {
		const { client, db } = await openDatabase();
		try {
			const ggd2l = fakeGgd2l({
				seasonId: 'season-a',
				seasonName: 'Season A',
				teamA: { id: 'team-a', name: 'Team A' },
				teamB: { id: 'team-b', name: 'Team B' }
			});
			const openDota = fakeOpenDota((matchId) =>
				matchDetails(matchId, { radiantName: 'Team A', direName: 'Team B' })
			);

			const result = await syncGgd2lLeagueHistory(
				{ playerId: 'player-1' },
				{ db, ggd2l: ggd2l.provider, openDota: openDota.provider, now: () => T0 }
			);

			expect(result.context).toMatchObject({ sourceId: 'season-a', name: 'Season A' });
			expect(result.team).toMatchObject({ sourceId: 'team-a', name: 'Team A' });
			expect(result.series[0]?.storedMatches).toEqual([String(MATCH_ID)]);
			expect(ggd2l.getPlayer).toHaveBeenCalledWith('player-1');
			expect(ggd2l.getMatch).toHaveBeenCalledWith(SERIES_ID);
			expect(result.requests.ggd2l.upstream).toBe(2);
		} finally {
			await client.close();
		}
	});

	it('keeps the same source ids separate across competition contexts', async () => {
		const { client, db } = await openDatabase();
		try {
			const contextA = fakeGgd2l({
				seasonId: 'season-a',
				seasonName: 'Season A',
				teamA: { id: 'team-a', name: 'Team A' },
				teamB: { id: 'team-b', name: 'Team B' }
			});
			const contextB = fakeGgd2l({
				seasonId: 'season-b',
				seasonName: 'Season B',
				teamA: { id: 'team-c', name: 'Team C' },
				teamB: { id: 'team-d', name: 'Team D' }
			});
			const openDotaA = fakeOpenDota((matchId) =>
				matchDetails(matchId, { radiantName: 'Team A', direName: 'Team B' })
			);
			const openDotaB = fakeOpenDota((matchId) =>
				matchDetails(matchId, { radiantName: 'Team C', direName: 'Team D' })
			);

			await syncGgd2lLeagueHistory(
				{
					context: { sourceId: 'season-a', name: 'Season A' },
					series: [{ id: SERIES_ID, status: 'completed' }]
				},
				{ db, ggd2l: contextA.provider, openDota: openDotaA.provider, now: () => T0 }
			);
			await syncGgd2lLeagueHistory(
				{
					context: { sourceId: 'season-b', name: 'Season B' },
					series: [{ id: SERIES_ID, status: 'completed' }]
				},
				{ db, ggd2l: contextB.provider, openDota: openDotaB.provider, now: () => T0 }
			);

			expect((await db.select().from(leagueMatches)).length).toBe(2);
			expect((await db.select().from(leagueSeries)).length).toBe(2);
			expect((await db.select().from(leagueTeams)).length).toBe(4);

			const historyA = await getTeamLeagueHistory(db, {
				contextSourceId: 'season-a',
				teamSourceId: 'team-a'
			});
			const historyB = await getTeamLeagueHistory(db, {
				contextSourceId: 'season-b',
				teamSourceId: 'team-c'
			});
			expect(historyA?.sample.matches).toBe(1);
			expect(historyA?.matches[0]?.context.sourceId).toBe('season-a');
			expect(historyB?.sample.matches).toBe(1);
			expect(historyB?.matches[0]?.context.sourceId).toBe('season-b');

			const headToHead = await getHeadToHeadHistory(db, {
				contextSourceId: 'season-b',
				teamASourceId: 'team-c',
				teamBSourceId: 'team-d'
			});
			expect(headToHead?.sample).toMatchObject({ matches: 1, teamAWins: 1, teamBWins: 0 });
		} finally {
			await client.close();
		}
	});

	it('stores partial match records with warnings instead of inventing draft data', async () => {
		const { client, db } = await openDatabase();
		try {
			const ggd2l = fakeGgd2l({
				seasonId: 'season-a',
				seasonName: 'Season A',
				teamA: { id: 'team-a', name: 'Team A' },
				teamB: { id: 'team-b', name: 'Team B' }
			});
			const openDota = fakeOpenDota((matchId) =>
				matchDetails(matchId, {
					radiantName: 'Team A',
					direName: 'Team B',
					players: false,
					actions: false
				})
			);

			const result = await syncGgd2lLeagueHistory(explicitRequest('team-a', 'team-b'), {
				db,
				ggd2l: ggd2l.provider,
				openDota: openDota.provider,
				now: () => T0
			});

			expect(result.series[0]?.warnings).toEqual(
				expect.arrayContaining([
					'OpenDota returned no valid participating players.',
					'OpenDota returned no valid pick/ban actions.'
				])
			);
			const details = await getLeagueMatchDetails(db, {
				contextSourceId: 'season-a',
				sourceId: String(MATCH_ID)
			});
			expect(details?.complete).toBe(false);
			expect(details?.participants).toEqual([]);
			expect(details?.actions).toEqual([]);
			expect(details?.warnings).toEqual(
				expect.arrayContaining([
					'OpenDota returned no valid participating players.',
					'OpenDota returned no valid pick/ban actions.'
				])
			);
		} finally {
			await client.close();
		}
	});

	it('keeps the series record and warns when OpenDota data is unavailable', async () => {
		const { client, db } = await openDatabase();
		try {
			const ggd2l = fakeGgd2l({
				seasonId: 'season-a',
				seasonName: 'Season A',
				teamA: { id: 'team-a', name: 'Team A' },
				teamB: { id: 'team-b', name: 'Team B' }
			});
			const openDota = fakeOpenDota(() =>
				Promise.reject(new OpenDotaError('not-found', 'OpenDota resource was not found.'))
			);

			const result = await syncGgd2lLeagueHistory(explicitRequest('team-a', 'team-b'), {
				db,
				ggd2l: ggd2l.provider,
				openDota: openDota.provider,
				now: () => T0
			});

			expect(result.series[0]?.storedMatches).toEqual([]);
			expect(result.series[0]?.warnings.join(' ')).toContain('could not be loaded');
			expect((await db.select().from(leagueSeries)).length).toBe(1);
			expect((await db.select().from(leagueMatches)).length).toBe(0);
		} finally {
			await client.close();
		}
	});

	it('stops additional OpenDota requests after a rate limit', async () => {
		const { client, db } = await openDatabase();
		try {
			const ggd2l = fakeGgd2l({
				seasonId: 'season-a',
				seasonName: 'Season A',
				teamA: { id: 'team-a', name: 'Team A' },
				teamB: { id: 'team-b', name: 'Team B' },
				matchIds: [MATCH_ID, MATCH_ID + 1]
			});
			const openDota = fakeOpenDota(() =>
				Promise.reject(new OpenDotaError('rate-limited', 'OpenDota rate limit was reached.'))
			);

			const result = await syncGgd2lLeagueHistory(explicitRequest('team-a', 'team-b'), {
				db,
				ggd2l: ggd2l.provider,
				openDota: openDota.provider,
				now: () => T0
			});

			expect(openDota.getMatchDetails).toHaveBeenCalledTimes(1);
			expect(result.warnings.join(' ')).toContain('rate limit');
			expect((await db.select().from(leagueMatches)).length).toBe(0);
		} finally {
			await client.close();
		}
	});
});

describe('validateLeagueSyncRequest', () => {
	it('accepts ids from a Task 06A import and rejects arbitrary URLs', () => {
		const input = validateLeagueSyncRequest({
			context: { sourceId: 'season-a', name: 'Season A' },
			series: [{ id: SERIES_ID, status: 'completed' }]
		});

		expect(input.context?.sourceId).toBe('season-a');
		expect(input.series).toEqual([{ id: SERIES_ID, status: 'completed' }]);
		expect(() =>
			validateLeagueSyncRequest({
				context: { sourceId: 'https://example.com/season' },
				series: [{ id: SERIES_ID }]
			})
		).toThrow('GGD2L source id');
		expect(() => validateLeagueSyncRequest({ series: [{ id: SERIES_ID }] })).toThrow(
			'Send a GGD2L playerId'
		);
	});

	it('accepts one player id without browser workspace data', () => {
		expect(validateLeagueSyncRequest({ playerId: 'player-1' })).toEqual({
			playerId: 'player-1'
		});
	});
});
