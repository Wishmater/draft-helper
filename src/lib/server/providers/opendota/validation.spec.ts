import { describe, expect, it } from 'vitest';
import { normalizePlayerHeroHistory } from './history';
import { parseHeroConstants, parseMatches } from './validation';

const REQUIRED_MATCH = {
	match_id: 1,
	hero_id: 10,
	player_slot: 0,
	radiant_win: true,
	start_time: 1765000000
};

describe('parseMatches optional classification fields', () => {
	it('keeps rows when lobby_type, game_mode, and leagueid are omitted', () => {
		const result = parseMatches([REQUIRED_MATCH]);

		expect(result.skipped).toBe(0);
		expect(result.matches).toEqual([
			{
				matchId: 1,
				heroId: 10,
				playerSlot: 0,
				radiantWin: true,
				startTime: 1765000000
			}
		]);
	});

	it('skips rows when a supplied classification field has the wrong type', () => {
		const result = parseMatches([
			{ ...REQUIRED_MATCH, match_id: 1, lobby_type: '7' },
			{ ...REQUIRED_MATCH, match_id: 2, lobby_type: null },
			{ ...REQUIRED_MATCH, match_id: 3, game_mode: '15' },
			{ ...REQUIRED_MATCH, match_id: 4, leagueid: '123' },
			{ ...REQUIRED_MATCH, match_id: 5, leagueid: null }
		]);

		expect(result.matches).toEqual([]);
		expect(result.skipped).toBe(5);
	});

	it('does not let malformed custom or league rows become pub data', () => {
		const result = parseMatches([
			{ ...REQUIRED_MATCH, match_id: 1, lobby_type: '1' },
			{ ...REQUIRED_MATCH, match_id: 2, leagueid: '123' },
			{ ...REQUIRED_MATCH, match_id: 3, lobby_type: 7 }
		]);
		const history = normalizePlayerHeroHistory(1, result.matches, {
			skippedRows: result.skipped
		});

		expect(result.skipped).toBe(2);
		expect(history.league).toEqual([]);
		expect(history.pub).toEqual([expect.objectContaining({ heroId: 10, games: 1, scope: 'pub' })]);
		expect(history.totals.pub).toBe(1);
	});
});

describe('parseHeroConstants required payload', () => {
	it.each([{}, []])('rejects an empty hero constants payload %j', (payload) => {
		expect(() => parseHeroConstants(payload)).toThrow(/no valid heroes/);
	});
});
