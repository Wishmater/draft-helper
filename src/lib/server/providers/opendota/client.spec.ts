import { describe, expect, it, vi } from 'vitest';
import { OpenDotaClient, type FetchLike } from './client';
import { isOpenDotaError } from './errors';

const MATCH = {
	match_id: 9001,
	hero_id: 10,
	player_slot: 0,
	radiant_win: true,
	start_time: 1765000000,
	lobby_type: 7,
	game_mode: 1,
	leagueid: 0
};

function jsonResponse(value: unknown, status = 200, headers: HeadersInit = {}): Response {
	return new Response(JSON.stringify(value), {
		status,
		headers: { 'content-type': 'application/json', ...headers }
	});
}

describe('OpenDotaClient.getPlayerMatches', () => {
	it('validates and normalizes match rows', async () => {
		const fetchMock = vi.fn(() => Promise.resolve(jsonResponse([MATCH])));
		const client = new OpenDotaClient({ fetch: fetchMock });

		const result = await client.getPlayerMatches(70388657, 100);

		expect(result.skipped).toBe(0);
		expect(result.matches).toEqual([
			{
				matchId: 9001,
				heroId: 10,
				playerSlot: 0,
				radiantWin: true,
				startTime: 1765000000,
				lobbyType: 7,
				gameMode: 1,
				leagueId: 0
			}
		]);
	});

	it('skips individual malformed rows but keeps valid ones', async () => {
		const fetchMock = vi.fn(() =>
			Promise.resolve(
				jsonResponse([MATCH, { match_id: 'nope', hero_id: 1 }, null, { ...MATCH, match_id: 2 }])
			)
		);
		const client = new OpenDotaClient({ fetch: fetchMock });

		const result = await client.getPlayerMatches(70388657);

		expect(result.matches.map((match) => match.matchId)).toEqual([9001, 2]);
		expect(result.skipped).toBe(2);
	});

	it('maps an OpenDota error body to upstream-error', async () => {
		const fetchMock = vi.fn(() => Promise.resolve(jsonResponse({ error: 'profile is private' })));
		const client = new OpenDotaClient({ fetch: fetchMock });

		await expect(client.getPlayerMatches(70388657)).rejects.toMatchObject({
			code: 'upstream-error'
		});
	});

	it('rejects invalid JSON and non-array payloads', async () => {
		const badJson = vi.fn(() =>
			Promise.resolve(new Response('<html>nope</html>', { status: 200 }))
		);
		const notArray = vi.fn(() => Promise.resolve(jsonResponse({ matches: [] })));

		await expect(new OpenDotaClient({ fetch: badJson }).getPlayerMatches(1)).rejects.toMatchObject({
			code: 'invalid-response'
		});
		await expect(new OpenDotaClient({ fetch: notArray }).getPlayerMatches(1)).rejects.toMatchObject(
			{ code: 'invalid-response' }
		);
	});

	it('does not call upstream for an invalid account id or limit', async () => {
		const fetchMock = vi.fn<FetchLike>(() => Promise.resolve(jsonResponse([])));
		const client = new OpenDotaClient({ fetch: fetchMock });

		await expect(client.getPlayerMatches(0)).rejects.toMatchObject({ code: 'invalid-input' });
		await expect(client.getPlayerMatches(1, 101)).rejects.toMatchObject({ code: 'invalid-input' });
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe('OpenDotaClient.getMatchDetails', () => {
	const DETAILS = {
		match_id: 8984811584,
		start_time: 1788646048,
		duration: 2629,
		radiant_win: true,
		leagueid: 20001,
		lobby_type: 1,
		game_mode: 2,
		series_id: 1138515,
		radiant_team_id: 6901646,
		dire_team_id: 10230909,
		radiant_name: 'Radiant Squad',
		dire_name: 'Dire Squad',
		radiant_score: 61,
		dire_score: 31,
		players: [
			{
				player_slot: 0,
				account_id: 123,
				hero_id: 55,
				lane_role: 3,
				position_est: 3,
				personaname: 'Alpha'
			},
			{ player_slot: 128, account_id: null, hero_id: 25, lane_role: 1, personaname: 'Bravo' }
		],
		picks_bans: [
			{ order: 1, is_pick: false, hero_id: 11, team: 0 },
			{ order: 0, is_pick: true, hero_id: 55, team: 1 }
		]
	};

	it('validates players, results, and ordered pick/ban actions', async () => {
		const fetchMock = vi.fn(() => Promise.resolve(jsonResponse(DETAILS)));
		const client = new OpenDotaClient({ fetch: fetchMock });

		const result = await client.getMatchDetails(8984811584);

		expect(result.warnings).toEqual([]);
		expect(result.match).toMatchObject({
			matchId: 8984811584,
			startTime: 1788646048,
			durationSeconds: 2629,
			radiantWin: true,
			leagueId: 20001,
			seriesId: 1138515,
			radiantTeamId: 6901646,
			direTeamId: 10230909,
			radiantName: 'Radiant Squad',
			direName: 'Dire Squad',
			radiantScore: 61,
			direScore: 31
		});
		expect(result.match.players).toEqual([
			{
				playerSlot: 0,
				accountId: 123,
				heroId: 55,
				isRadiant: true,
				isWin: true,
				laneRole: 3,
				position: 3,
				name: 'Alpha'
			},
			{
				playerSlot: 128,
				heroId: 25,
				isRadiant: false,
				isWin: false,
				laneRole: 1,
				name: 'Bravo'
			}
		]);
		expect(result.match.picksBans).toEqual([
			{ order: 1, isPick: false, heroId: 11, team: 0 },
			{ order: 0, isPick: true, heroId: 55, team: 1 }
		]);
	});

	it('keeps a partial match with explicit warnings instead of inventing data', async () => {
		const fetchMock = vi.fn(() =>
			Promise.resolve(jsonResponse({ match_id: 2, radiant_win: false }))
		);
		const client = new OpenDotaClient({ fetch: fetchMock });

		const result = await client.getMatchDetails(2);

		expect(result.match.players).toEqual([]);
		expect(result.match.picksBans).toEqual([]);
		expect(result.warnings).toEqual(
			expect.arrayContaining([
				'OpenDota did not return a players array.',
				'OpenDota did not return a picks_bans array.',
				'OpenDota did not return a match start time.'
			])
		);
	});

	it('skips malformed players/actions and duplicate action orders', async () => {
		const fetchMock = vi.fn(() =>
			Promise.resolve(
				jsonResponse({
					...DETAILS,
					players: [...DETAILS.players, { player_slot: 'bad', hero_id: 1 }],
					picks_bans: [
						...DETAILS.picks_bans,
						{ order: 0, is_pick: true, hero_id: 99, team: 0 },
						{ order: 2, is_pick: true, hero_id: 99, team: 2 }
					]
				})
			)
		);
		const client = new OpenDotaClient({ fetch: fetchMock });

		const result = await client.getMatchDetails(8984811584);

		expect(result.skippedPlayers).toBe(1);
		expect(result.skippedDraftActions).toBe(2);
		expect(result.match.picksBans).toHaveLength(2);
	});

	it('rejects an unusable payload and an invalid match id', async () => {
		const bad = vi.fn(() => Promise.resolve(jsonResponse({ players: [] })));
		const valid = vi.fn<FetchLike>(() => Promise.resolve(jsonResponse(DETAILS)));

		await expect(new OpenDotaClient({ fetch: bad }).getMatchDetails(1)).rejects.toMatchObject({
			code: 'invalid-response'
		});
		await expect(new OpenDotaClient({ fetch: valid }).getMatchDetails(0)).rejects.toMatchObject({
			code: 'invalid-input'
		});
		expect(valid).not.toHaveBeenCalled();
	});
});

describe('OpenDotaClient.getHeroConstants', () => {
	it('normalizes and sorts hero constants while skipping broken rows', async () => {
		const fetchMock = vi.fn(() =>
			Promise.resolve(
				jsonResponse({
					'2': {
						id: 2,
						name: 'npc_dota_hero_axe',
						localized_name: 'Axe',
						primary_attr: 'str',
						attack_type: 'Melee',
						roles: ['Initiator']
					},
					'1': { id: 'bad' },
					'0': {
						id: 1,
						name: 'npc_dota_hero_antimage',
						localized_name: 'Anti-Mage',
						primary_attr: 'agi',
						roles: []
					}
				})
			)
		);
		const client = new OpenDotaClient({ fetch: fetchMock });

		const result = await client.getHeroConstants();

		expect(result.heroes.map((hero) => hero.id)).toEqual([1, 2]);
		expect(result.heroes[1]?.name).toBe('Axe');
		expect(result.skipped).toBe(1);
	});

	it('rejects a constants payload with no valid heroes', async () => {
		const fetchMock = vi.fn(() => Promise.resolve(jsonResponse({ '1': { id: 'bad' } })));
		const client = new OpenDotaClient({ fetch: fetchMock });

		await expect(client.getHeroConstants()).rejects.toMatchObject({ code: 'invalid-response' });
	});
});

describe('OpenDotaClient.getHeroMatchups', () => {
	it('normalizes matchup rows, merges duplicates, and skips malformed rows', async () => {
		const fetchMock = vi.fn(() =>
			Promise.resolve(
				jsonResponse([
					{ hero_id: 2, games_played: 20, wins: 9 },
					{ hero_id: 3, games_played: 10, wins: 4 },
					{ hero_id: 2, games_played: 5, wins: 3 },
					{ hero_id: 5, games: 6, wins: 3 },
					{ hero_id: 4, games_played: 5, wins: 6 },
					{ hero_id: 'bad', games_played: 1, wins: 1 }
				])
			)
		);
		const client = new OpenDotaClient({ fetch: fetchMock });

		const result = await client.getHeroMatchups(10);

		expect(fetchMock).toHaveBeenCalledWith(
			'https://api.opendota.com/api/heroes/10/matchups',
			expect.anything()
		);
		expect(result.heroId).toBe(10);
		expect(result.matchups).toEqual([
			{ enemyHeroId: 2, games: 25, wins: 12 },
			{ enemyHeroId: 3, games: 10, wins: 4 },
			{ enemyHeroId: 5, games: 6, wins: 3 }
		]);
		expect(result.skipped).toBe(2);
	});

	it('rejects a non-array payload and an invalid hero id before fetching', async () => {
		const bad = vi.fn(() => Promise.resolve(jsonResponse({ matchups: [] })));
		const valid = vi.fn<FetchLike>(() => Promise.resolve(jsonResponse([])));

		await expect(new OpenDotaClient({ fetch: bad }).getHeroMatchups(10)).rejects.toMatchObject({
			code: 'invalid-response'
		});
		await expect(new OpenDotaClient({ fetch: valid }).getHeroMatchups(0)).rejects.toMatchObject({
			code: 'invalid-input'
		});
		expect(valid).not.toHaveBeenCalled();
	});
});

describe('OpenDotaClient.getHeroStats', () => {
	it('extracts the public win/loss baseline and skips unusable rows', async () => {
		const fetchMock = vi.fn(() =>
			Promise.resolve(
				jsonResponse([
					{ id: 2, pub_pick: 1000, pub_win: 480 },
					{ id: 10, pub_pick: 2000, pub_win: 1040 },
					{ id: 3, pub_pick: 10, pub_win: 11 },
					{ id: 'bad', pub_pick: 1, pub_win: 0 }
				])
			)
		);
		const client = new OpenDotaClient({ fetch: fetchMock });

		const result = await client.getHeroStats();

		expect(result.heroes).toEqual([
			{ heroId: 2, games: 1000, wins: 480 },
			{ heroId: 10, games: 2000, wins: 1040 }
		]);
		expect(result.skipped).toBe(2);
	});

	it('rejects a response with no usable baselines', async () => {
		const fetchMock = vi.fn(() => Promise.resolve(jsonResponse([{ id: 'bad' }])));
		await expect(new OpenDotaClient({ fetch: fetchMock }).getHeroStats()).rejects.toMatchObject({
			code: 'invalid-response'
		});
	});
});

describe('OpenDotaClient rate limits and failures', () => {
	it('reports 429 responses as rate-limited with Retry-After', async () => {
		const fetchMock = vi.fn(() =>
			Promise.resolve(new Response('slow down', { status: 429, headers: { 'retry-after': '12' } }))
		);
		const client = new OpenDotaClient({ fetch: fetchMock });

		try {
			await client.getPlayerMatches(1);
			throw new Error('Expected a rate limit error');
		} catch (error) {
			if (!isOpenDotaError(error)) throw error;
			expect(error.code).toBe('rate-limited');
			expect(error.status).toBe(429);
			expect(error.retryAfterSeconds).toBe(12);
		}
	});

	it('turns a 200 rate-limit body into a typed rate-limit error', async () => {
		const fetchMock = vi.fn(() =>
			Promise.resolve(new Response('rate limit exceeded', { status: 200 }))
		);
		const client = new OpenDotaClient({ fetch: fetchMock });

		await expect(client.getHeroConstants()).rejects.toMatchObject({ code: 'rate-limited' });
	});

	it('reports 404 and 5xx responses distinctly', async () => {
		const notFound = vi.fn(() => Promise.resolve(new Response('', { status: 404 })));
		const serverError = vi.fn(() => Promise.resolve(new Response('boom', { status: 503 })));

		await expect(new OpenDotaClient({ fetch: notFound }).getHeroConstants()).rejects.toMatchObject({
			code: 'not-found'
		});
		await expect(
			new OpenDotaClient({ fetch: serverError }).getHeroConstants()
		).rejects.toMatchObject({ code: 'upstream-error' });
	});

	it('aborts and reports a timeout for a hung request', async () => {
		const fetchMock: FetchLike = (_input, init) =>
			new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener('abort', () => {
					reject(new DOMException('Aborted', 'AbortError'));
				});
			});
		const client = new OpenDotaClient({ fetch: fetchMock, timeoutMs: 10 });

		await expect(client.getHeroConstants()).rejects.toMatchObject({ code: 'timeout' });
	});
});

describe('OpenDotaClient concurrency', () => {
	it('never exceeds the configured number of concurrent requests', async () => {
		let active = 0;
		let maxActive = 0;
		const fetchMock = vi.fn(async () => {
			active += 1;
			maxActive = Math.max(maxActive, active);
			await new Promise((resolve) => setTimeout(resolve, 10));
			active -= 1;

			return jsonResponse({
				'1': {
					id: 1,
					name: 'npc_dota_hero_antimage',
					localized_name: 'Anti-Mage',
					primary_attr: 'agi',
					attack_type: 'Melee',
					roles: ['Carry']
				}
			});
		});
		const client = new OpenDotaClient({ fetch: fetchMock, maxConcurrent: 2 });

		const results = await Promise.all(Array.from({ length: 6 }, () => client.getHeroConstants()));

		expect(results).toHaveLength(6);
		expect(maxActive).toBe(2);
	});
});
