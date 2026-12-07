import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { describe, expect, it } from 'vitest';
import { normalizePlayerHeroHistory } from '../../providers/opendota/history';
import type { OpenDotaMatch } from '../../providers/opendota/types';
import { createLeagueRepository, type LeagueMatchInput } from './league-repository';
import {
	getHeadToHeadHistory,
	getKnownLeagueMatchIds,
	getLeagueMatchDetails,
	getPlayerLeagueHistory,
	getTeamLeagueHistory
} from './league-queries';
import * as schema from './schema';
import {
	leagueDraftActions,
	leagueMatches,
	leaguePlayers,
	leagueSeries,
	leagueTeams
} from './schema';

const MIGRATIONS_FOLDER = join(process.cwd(), 'drizzle');
const T0 = new Date('2026-12-06T12:00:00.000Z');
const MATCH_SOURCE = '8984811584';
const SERIES_SOURCE = 'cmskytoib0007xhzn9vjojd0d';

async function openDatabase() {
	const client = new PGlite();
	const db = drizzle(client, { schema });
	await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
	return { client, db };
}

function sampleMatchInput(
	contextId: number,
	radiantTeamId: number,
	direTeamId: number,
	overrides: Partial<LeagueMatchInput> = {}
): LeagueMatchInput {
	const radiantWin = overrides.radiantWin ?? true;
	return {
		contextId,
		source: 'opendota',
		sourceId: MATCH_SOURCE,
		url: `https://www.opendota.com/matches/${MATCH_SOURCE}`,
		startTime: T0,
		durationSeconds: 2629,
		radiantWin,
		radiantScore: 61,
		direScore: 31,
		radiantTeamId,
		direTeamId,
		openDotaRadiantTeamId: 6901646,
		openDotaDireTeamId: 10230909,
		radiantTeamName: 'Radiant Squad',
		direTeamName: 'Dire Squad',
		leagueId: 20001,
		warnings: ['opendota: match details were complete'],
		players: Array.from({ length: 10 }, (_, index) => {
			const radiant = index < 5;
			const slot = radiant ? index : 128 + (index - 5);
			return {
				accountId: (radiant ? 1000 : 2000) + (index % 5),
				name: radiant ? `Radiant ${index + 1}` : `Dire ${index - 4}`,
				playerSlot: slot,
				teamId: radiant ? radiantTeamId : direTeamId,
				side: radiant ? ('radiant' as const) : ('dire' as const),
				heroId: index + 1,
				laneRole: (index % 5) + 1,
				position: (index % 5) + 1,
				isWin: radiant === radiantWin
			};
		}),
		actions: Array.from({ length: 24 }, (_, order) => {
			const side = order % 2 === 0 ? ('radiant' as const) : ('dire' as const);
			return {
				order,
				isPick: order >= 7,
				heroId: 50 + order,
				side,
				teamId: side === 'radiant' ? radiantTeamId : direTeamId
			};
		}),
		...overrides
	};
}

async function seedContext(
	repo: ReturnType<typeof createLeagueRepository>,
	sourceId: string,
	name: string,
	overrides: { matchSourceId?: string; teamNameSuffix?: string; radiantWin?: boolean } = {}
) {
	const context = await repo.upsertContext({ source: 'ggd2l', sourceId, name }, T0);
	const suffix = overrides.teamNameSuffix ?? '';
	const radiant = await repo.upsertTeam(
		{
			contextId: context.row.id,
			source: 'ggd2l',
			sourceId: 'our-team',
			name: `Our Team${suffix}`,
			url: 'https://us.ggd2l.com/teams/our-team'
		},
		T0
	);
	const dire = await repo.upsertTeam(
		{
			contextId: context.row.id,
			source: 'ggd2l',
			sourceId: 'opp-team',
			name: `Opponent Team${suffix}`,
			url: 'https://us.ggd2l.com/teams/opp-team'
		},
		T0
	);
	const series = await repo.upsertSeries(
		{
			contextId: context.row.id,
			source: 'ggd2l',
			sourceId: SERIES_SOURCE,
			url: `https://us.ggd2l.com/matches/${SERIES_SOURCE}`,
			label: 'Week 4',
			status: 'completed',
			scheduledAt: T0,
			warnings: []
		},
		T0
	);
	await repo.linkSeriesTeam(series.row.id, radiant.row.id);
	await repo.linkSeriesTeam(series.row.id, dire.row.id);

	const match = await repo.saveMatch(
		sampleMatchInput(context.row.id, radiant.row.id, dire.row.id, {
			seriesId: series.row.id,
			sourceId: overrides.matchSourceId ?? MATCH_SOURCE,
			radiantWin: overrides.radiantWin ?? true
		}),
		T0
	);

	return {
		context: context.row,
		radiant: radiant.row,
		dire: dire.row,
		series: series.row,
		match
	};
}

describe('durable league history', () => {
	it('associates a complete ordered draft and result with its source records', async () => {
		const { client, db } = await openDatabase();
		try {
			const repo = createLeagueRepository(db);
			const seeded = await seedContext(repo, 'season-a', 'Season A');

			const details = await getLeagueMatchDetails(db, {
				contextSourceId: 'season-a',
				sourceId: MATCH_SOURCE
			});

			expect(details).not.toBeNull();
			expect(details).toMatchObject({
				sourceId: MATCH_SOURCE,
				url: `https://www.opendota.com/matches/${MATCH_SOURCE}`,
				complete: true,
				radiantWin: true,
				radiantScore: 61,
				direScore: 31,
				context: { sourceId: 'season-a', name: 'Season A' },
				series: { sourceId: SERIES_SOURCE, label: 'Week 4', status: 'completed' },
				radiantTeam: { sourceId: 'our-team', name: 'Our Team' },
				direTeam: { sourceId: 'opp-team', name: 'Opponent Team' },
				warnings: ['opendota: match details were complete']
			});
			expect(details?.participants).toHaveLength(10);
			expect(details?.participants[0]).toMatchObject({
				openDotaAccountId: 1000,
				heroId: 1,
				side: 'radiant',
				isWin: true,
				position: 1,
				laneRole: 1,
				team: { id: seeded.radiant.id }
			});
			expect(details?.participants[0]?.playerId).toBeDefined();
			expect(details?.actions.map((action) => action.order)).toEqual(
				Array.from({ length: 24 }, (_, order) => order)
			);
			expect(details?.actions[0]).toMatchObject({
				order: 0,
				isPick: false,
				heroId: 50,
				side: 'radiant',
				team: { id: seeded.radiant.id }
			});

			const matches = await db.select().from(leagueMatches);
			const teams = await db.select().from(leagueTeams);
			const series = await db.select().from(leagueSeries);
			const players = await db.select().from(leaguePlayers);
			const actions = await db.select().from(leagueDraftActions);

			expect(matches).toHaveLength(1);
			expect(teams).toHaveLength(2);
			expect(series).toHaveLength(1);
			expect(players).toHaveLength(10);
			expect(actions).toHaveLength(24);
		} finally {
			await client.close();
		}
	});

	it('re-imports idempotently and updates changed action rows in place', async () => {
		const { client, db } = await openDatabase();
		try {
			const repo = createLeagueRepository(db);
			const seeded = await seedContext(repo, 'season-a', 'Season A');
			const input = sampleMatchInput(seeded.context.id, seeded.radiant.id, seeded.dire.id, {
				seriesId: seeded.series.id
			});

			await repo.saveMatch(input, T0);
			await repo.saveMatch(input, T0);

			expect(await repo.countMatchPlayers(seeded.match.matchId)).toBe(10);
			expect(await repo.countDraftActions(seeded.match.matchId)).toBe(24);

			const changed = {
				...input,
				actions: input.actions.map((action) =>
					action.order === 0 ? { ...action, heroId: 99 } : action
				)
			};
			await repo.saveMatch(changed, T0);

			const details = await getLeagueMatchDetails(db, {
				contextSourceId: 'season-a',
				sourceId: MATCH_SOURCE
			});
			expect(details?.actions).toHaveLength(24);
			expect(details?.actions[0]?.heroId).toBe(99);
			expect((await db.select().from(leagueMatches)).length).toBe(1);
			expect((await db.select().from(leagueDraftActions)).length).toBe(24);
		} finally {
			await client.close();
		}
	});

	it('deletes stale participants and actions on a smaller corrected re-import', async () => {
		const { client, db } = await openDatabase();
		try {
			const repo = createLeagueRepository(db);
			const seeded = await seedContext(repo, 'season-a', 'Season A');
			const input = sampleMatchInput(seeded.context.id, seeded.radiant.id, seeded.dire.id, {
				seriesId: seeded.series.id
			});

			await repo.saveMatch(
				{
					...input,
					players: input.players.filter((player) => player.playerSlot !== 128),
					actions: input.actions.filter((action) => action.order !== 10)
				},
				T0
			);

			const details = await getLeagueMatchDetails(db, {
				contextSourceId: 'season-a',
				sourceId: MATCH_SOURCE
			});
			expect(details?.complete).toBe(true);
			expect(details?.participants.map((player) => player.playerSlot)).toEqual([
				0, 1, 2, 3, 4, 129, 130, 131, 132
			]);
			expect(details?.actions.map((action) => action.order)).toEqual([
				0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23
			]);
			expect(await repo.countMatchPlayers(seeded.match.matchId)).toBe(9);
			expect(await repo.countDraftActions(seeded.match.matchId)).toBe(23);
		} finally {
			await client.close();
		}
	});

	it('marks a child-write failure incomplete and repairs it on the next save', async () => {
		const { client, db } = await openDatabase();
		try {
			const repo = createLeagueRepository(db);
			const seeded = await seedContext(repo, 'season-a', 'Season A');
			const input = sampleMatchInput(seeded.context.id, seeded.radiant.id, seeded.dire.id, {
				seriesId: seeded.series.id
			});
			const firstPlayer = input.players[0];
			if (!firstPlayer) throw new Error('sample match has no players');

			await expect(
				repo.saveMatch({
					...input,
					players: [...input.players, { ...firstPlayer, playerSlot: 'bad' as unknown as number }]
				})
			).rejects.toThrow();

			const incomplete = await getLeagueMatchDetails(db, {
				contextSourceId: 'season-a',
				sourceId: MATCH_SOURCE
			});
			expect(incomplete?.complete).toBe(false);
			const incompleteHistory = await getTeamLeagueHistory(db, {
				contextSourceId: 'season-a',
				teamSourceId: 'our-team'
			});
			expect(incompleteHistory?.sample.matches).toBe(0);
			const [matchBeforeRepair] = await db.select().from(schema.leagueMatches);
			expect(matchBeforeRepair?.childrenComplete).toBe(false);

			await repo.saveMatch(
				{
					...input,
					players: input.players.slice(0, 9),
					actions: input.actions.slice(0, 23)
				},
				T0
			);

			const repaired = await getLeagueMatchDetails(db, {
				contextSourceId: 'season-a',
				sourceId: MATCH_SOURCE
			});
			expect(repaired?.complete).toBe(true);
			expect(repaired?.participants).toHaveLength(9);
			expect(repaired?.actions).toHaveLength(23);
			expect(await repo.countMatchPlayers(seeded.match.matchId)).toBe(9);
			expect(await repo.countDraftActions(seeded.match.matchId)).toBe(23);
			const repairedHistory = await getTeamLeagueHistory(db, {
				contextSourceId: 'season-a',
				teamSourceId: 'our-team'
			});
			expect(repairedHistory?.sample.matches).toBe(1);
		} finally {
			await client.close();
		}
	});

	it('isolates identical source ids by competition context and queries each correctly', async () => {
		const { client, db } = await openDatabase();
		try {
			const repo = createLeagueRepository(db);
			await seedContext(repo, 'season-a', 'Season A', { teamNameSuffix: ' A' });
			await seedContext(repo, 'season-b', 'Season B', { teamNameSuffix: ' B' });

			const matches = await db.select().from(leagueMatches);
			const teams = await db.select().from(leagueTeams);
			const players = await db.select().from(leaguePlayers);
			expect(matches).toHaveLength(2);
			expect(teams).toHaveLength(4);
			expect(players).toHaveLength(10);

			const teamA = await getTeamLeagueHistory(db, {
				contextSourceId: 'season-a',
				teamSourceId: 'our-team'
			});
			const teamB = await getTeamLeagueHistory(db, {
				contextSourceId: 'season-b',
				teamSourceId: 'our-team'
			});

			expect(teamA).toMatchObject({
				context: { sourceId: 'season-a', name: 'Season A' },
				team: { sourceId: 'our-team', name: 'Our Team A' },
				sample: { matches: 1, wins: 1, losses: 0 }
			});
			expect(teamB?.team.name).toBe('Our Team B');
			expect(teamA?.matches[0]?.context.sourceId).toBe('season-a');
			expect(teamB?.matches[0]?.context.sourceId).toBe('season-b');

			const player = await getPlayerLeagueHistory(db, { openDotaAccountId: 1000 });
			expect(player.sample).toMatchObject({
				matches: 2,
				wins: 2,
				losses: 0,
				contexts: 2,
				teams: 2
			});
			expect(player.player?.name).toBe('Radiant 1');
			expect(player.heroes[0]).toMatchObject({ heroId: 1, games: 2, wins: 2 });
			expect(player.matches.map((match) => match.context.sourceId).sort()).toEqual([
				'season-a',
				'season-b'
			]);

			const headToHead = await getHeadToHeadHistory(db, {
				contextSourceId: 'season-a',
				teamASourceId: 'our-team',
				teamBSourceId: 'opp-team'
			});
			expect(headToHead).toMatchObject({
				teamA: { sourceId: 'our-team', name: 'Our Team A' },
				teamB: { sourceId: 'opp-team', name: 'Opponent Team A' },
				sample: { matches: 1, teamAWins: 1, teamBWins: 0 }
			});
			expect(headToHead?.matches[0]?.teamASide).toBe('radiant');
			expect(headToHead?.matches[0]?.actions).toHaveLength(24);
		} finally {
			await client.close();
		}
	});

	it('de-duplicates durable league match ids from pub hero aggregates', async () => {
		const { client, db } = await openDatabase();
		try {
			const repo = createLeagueRepository(db);
			await seedContext(repo, 'season-a', 'Season A');

			const known = await getKnownLeagueMatchIds(db, 1000);
			expect(known).toEqual([Number(MATCH_SOURCE)]);

			const pubMatch: OpenDotaMatch = {
				matchId: 9100000000,
				heroId: 1,
				playerSlot: 0,
				radiantWin: true,
				lobbyType: 7,
				gameMode: 1,
				leagueId: 0
			};
			const leagueMatch: OpenDotaMatch = {
				...pubMatch,
				matchId: Number(MATCH_SOURCE),
				leagueId: 0
			};

			const history = normalizePlayerHeroHistory(1000, [leagueMatch, pubMatch], {
				knownLeagueMatchIds: known
			});

			expect(history.league).toHaveLength(1);
			expect(history.league[0]?.games).toBe(1);
			expect(history.pub).toHaveLength(1);
			expect(history.pub[0]?.games).toBe(1);
		} finally {
			await client.close();
		}
	});

	it('returns an empty player sample honestly for an unknown account', async () => {
		const { client, db } = await openDatabase();
		try {
			const history = await getPlayerLeagueHistory(db, { openDotaAccountId: 999999 });

			expect(history.sample).toEqual({
				matches: 0,
				wins: 0,
				losses: 0,
				contexts: 0,
				teams: 0
			});
			expect(history.heroes).toEqual([]);
			expect(history.matches).toEqual([]);
			expect(history.player).toBeUndefined();
		} finally {
			await client.close();
		}
	});
});
