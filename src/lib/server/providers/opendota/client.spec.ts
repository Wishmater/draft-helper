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
