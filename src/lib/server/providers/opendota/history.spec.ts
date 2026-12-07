import { describe, expect, it } from 'vitest';
import { normalizePlayerHeroHistory } from './history';
import type { OpenDotaMatch } from './types';

const ACCOUNT_ID = 70388657;

function match(overrides: Partial<OpenDotaMatch> & { matchId: number }): OpenDotaMatch {
	return {
		heroId: 10,
		playerSlot: 0,
		radiantWin: true,
		startTime: 1765000000,
		lobbyType: 7,
		gameMode: 1,
		leagueId: 0,
		...overrides
	};
}

describe('normalizePlayerHeroHistory', () => {
	it('aggregates league and pub games separately with wins and recency', () => {
		const history = normalizePlayerHeroHistory(ACCOUNT_ID, [
			match({ matchId: 1, leagueId: 123, startTime: 1765000000 }),
			match({ matchId: 2, radiantWin: false, startTime: 1765100000 }),
			match({ matchId: 3, startTime: 1765200000 })
		]);

		expect(history.league).toHaveLength(1);
		expect(history.league[0]).toMatchObject({
			playerId: String(ACCOUNT_ID),
			heroId: 10,
			heroName: 'Morphling',
			scope: 'league',
			games: 1,
			wins: 1,
			lastPlayedAt: new Date(1765000000 * 1000).toISOString()
		});

		expect(history.pub).toHaveLength(1);
		expect(history.pub[0]).toMatchObject({
			heroId: 10,
			scope: 'pub',
			games: 2,
			wins: 1,
			lastPlayedAt: new Date(1765200000 * 1000).toISOString()
		});

		expect(history.totals).toEqual({
			fetched: 3,
			unique: 3,
			league: 1,
			custom: 0,
			pub: 2,
			knownLeague: 0,
			duplicates: 0,
			skipped: 0
		});
	});

	it('removes known league match ids from pub aggregates even when the lobby looks public', () => {
		const history = normalizePlayerHeroHistory(
			ACCOUNT_ID,
			[match({ matchId: 50 }), match({ matchId: 51 })],
			{ knownLeagueMatchIds: [50] }
		);

		expect(history.league.map((stat) => stat.games)).toEqual([1]);
		expect(history.pub.map((stat) => stat.games)).toEqual([1]);
		expect(history.totals.league).toBe(1);
		expect(history.totals.pub).toBe(1);
		expect(history.totals.knownLeague).toBe(1);
	});

	it('keeps custom and practice lobbies out of pub and counts them separately', () => {
		const history = normalizePlayerHeroHistory(ACCOUNT_ID, [
			match({ matchId: 1, gameMode: 15 }),
			match({ matchId: 2, lobbyType: 1 }),
			match({ matchId: 3, leagueId: 321 })
		]);

		expect(history.pub).toEqual([]);
		expect(history.league[0]?.games).toBe(3);
		expect(history.totals.custom).toBe(2);
		expect(history.totals.league).toBe(3);
		expect(history.totals.pub).toBe(0);
	});

	it('de-duplicates repeated match ids before aggregating', () => {
		const history = normalizePlayerHeroHistory(ACCOUNT_ID, [
			match({ matchId: 1 }),
			match({ matchId: 1 }),
			match({ matchId: 2, heroId: 11 })
		]);

		expect(history.totals.duplicates).toBe(1);
		expect(history.totals.unique).toBe(2);
		expect(history.pub.reduce((total, stat) => total + stat.games, 0)).toBe(2);
	});

	it('returns empty histories for a valid but empty window and includes skipped rows', () => {
		const empty = normalizePlayerHeroHistory(ACCOUNT_ID, []);
		const withSkipped = normalizePlayerHeroHistory(ACCOUNT_ID, [match({ matchId: 1 })], {
			skippedRows: 2
		});

		expect(empty.league).toEqual([]);
		expect(empty.pub).toEqual([]);
		expect(empty.totals).toEqual({
			fetched: 0,
			unique: 0,
			league: 0,
			custom: 0,
			pub: 0,
			knownLeague: 0,
			duplicates: 0,
			skipped: 0
		});

		expect(withSkipped.totals.fetched).toBe(3);
		expect(withSkipped.totals.skipped).toBe(2);
	});

	it('sorts heroes by games, then wins, then canonical id', () => {
		const history = normalizePlayerHeroHistory(ACCOUNT_ID, [
			match({ matchId: 1, heroId: 10 }),
			match({ matchId: 2, heroId: 11, radiantWin: false }),
			match({ matchId: 3, heroId: 11 }),
			match({ matchId: 4, heroId: 12, radiantWin: false })
		]);

		expect(history.pub.map((stat) => stat.heroId)).toEqual([11, 10, 12]);
	});
});
