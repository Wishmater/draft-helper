import { describe, expect, it, vi } from 'vitest';
import { Ggd2lClient, type FetchLike } from './client';

const PAGE = '<html><body><main><h1>Player</h1></main></body></html>';

function response(
	body: string,
	options: {
		status?: number;
		contentType?: string;
		url?: string;
		headers?: Record<string, string>;
	} = {}
): Response {
	const instance = new Response(body, {
		status: options.status ?? 200,
		headers: {
			'content-type': options.contentType ?? 'text/html; charset=utf-8',
			...(options.headers ?? {})
		}
	});

	if (options.url) {
		Object.defineProperty(instance, 'url', { value: options.url });
	}

	return instance;
}

describe('Ggd2lClient', () => {
	it('fetches only a validated public entity page', async () => {
		const fetchMock = vi.fn<FetchLike>(() => Promise.resolve(response(PAGE)));
		const client = new Ggd2lClient({ fetch: fetchMock });

		await expect(client.getPage('players', 'player-1')).resolves.toBe(PAGE);
		const [url, init] = fetchMock.mock.calls[0] ?? [];
		expect(url).toBe('https://us.ggd2l.com/players/player-1');
		expect(init?.redirect).toBe('follow');
		expect(new Headers(init?.headers).get('user-agent')).toContain('draft-helper');
	});

	it.each(['../api/players', 'player/extra', 'player?tab=1', '', 'x'.repeat(65)])(
		'rejects an invalid entity id before fetching: %p',
		async (id) => {
			const fetchMock = vi.fn<FetchLike>(() => Promise.resolve(response(PAGE)));
			const client = new Ggd2lClient({ fetch: fetchMock });

			await expect(client.getPage('players', id)).rejects.toMatchObject({ code: 'invalid-input' });
			expect(fetchMock).not.toHaveBeenCalled();
		}
	);

	it('maps a missing page to not-found', async () => {
		const client = new Ggd2lClient({
			fetch: () => Promise.resolve(response('missing', { status: 404 }))
		});

		await expect(client.getPage('players', 'gone')).rejects.toMatchObject({
			code: 'not-found',
			status: 404
		});
	});

	it('reports a rate limit as an upstream error without retrying', async () => {
		const fetchMock = vi.fn<FetchLike>(() =>
			Promise.resolve(response('slow down', { status: 429 }))
		);
		const client = new Ggd2lClient({ fetch: fetchMock });

		try {
			await client.getPage('teams', 'team-1');
			expect.unreachable('Expected a rate-limit error');
		} catch (error) {
			expect(error).toMatchObject({ code: 'upstream-error', status: 429 });
			expect((error as Error).message).toContain('rate limit');
		}
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('aborts and reports a timeout for a hung request', async () => {
		const fetchMock = vi.fn<FetchLike>(
			(_input, init) =>
				new Promise((_resolve, reject) => {
					init?.signal?.addEventListener('abort', () =>
						reject(new DOMException('Aborted', 'AbortError'))
					);
				})
		);
		const client = new Ggd2lClient({ fetch: fetchMock, timeoutMs: 10 });

		await expect(client.getPage('players', 'slow')).rejects.toMatchObject({ code: 'timeout' });
	});

	it('maps a network failure to a typed error', async () => {
		const client = new Ggd2lClient({
			fetch: () => Promise.reject(new Error('connection refused'))
		});

		await expect(client.getPage('players', 'offline')).rejects.toMatchObject({ code: 'network' });
	});

	it('rejects empty, non-HTML, and oversized responses', async () => {
		const empty = new Ggd2lClient({ fetch: () => Promise.resolve(response('   ')) });
		const notHtml = new Ggd2lClient({
			fetch: () => Promise.resolve(response('{"error":true}', { contentType: 'application/json' }))
		});
		const oversized = new Ggd2lClient({
			fetch: () => Promise.resolve(response('x'.repeat(3 * 1024 * 1024 + 1)))
		});

		await expect(empty.getPage('players', 'empty')).rejects.toMatchObject({
			code: 'invalid-response'
		});
		await expect(notHtml.getPage('players', 'json')).rejects.toMatchObject({
			code: 'invalid-response'
		});
		await expect(oversized.getPage('players', 'huge')).rejects.toMatchObject({
			code: 'invalid-response'
		});
	});

	it('rejects a redirect that leaves the requested public entity page', async () => {
		const evil = new Ggd2lClient({
			fetch: () => Promise.resolve(response(PAGE, { url: 'https://evil.example/players/player-1' }))
		});
		const otherEntity = new Ggd2lClient({
			fetch: () => Promise.resolve(response(PAGE, { url: 'https://us.ggd2l.com/teams/team-1' }))
		});

		await expect(evil.getPage('players', 'player-1')).rejects.toMatchObject({
			code: 'invalid-response'
		});
		await expect(otherEntity.getPage('players', 'player-1')).rejects.toMatchObject({
			code: 'invalid-response'
		});
	});
});
