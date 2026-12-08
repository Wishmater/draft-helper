import { describe, expect, it, vi } from 'vitest';
import { createMemoryCacheStore } from '../../storage/db/cache-store';
import { GGD2L_DISCOVERY_FRESH_MS, DefaultGgd2lProvider } from './provider';

const T0 = new Date('2026-12-06T12:00:00.000Z');
const PAGE = `<html><body><main><h1>Alpha</h1>
	<a href="/teams/team-1">Our Team</a>
</main></body></html>`;

describe('DefaultGgd2lProvider cache failures', () => {
	it('serves the last public page as stale when the upstream fails', async () => {
		const cache = createMemoryCacheStore();
		const getPage = vi
			.fn()
			.mockResolvedValueOnce(PAGE)
			.mockRejectedValueOnce(new Error('upstream is down'));
		const provider = new DefaultGgd2lProvider({
			client: { getPage },
			cache,
			now: () => T0
		});

		const first = await provider.getPlayer('player-1');
		const later = new DefaultGgd2lProvider({
			client: { getPage },
			cache,
			now: () => new Date(T0.getTime() + GGD2L_DISCOVERY_FRESH_MS + 1)
		});
		const stale = await later.getPlayer('player-1');

		expect(first.stale).toBe(false);
		expect(first.source).toBe('upstream');
		expect(stale.stale).toBe(true);
		expect(stale.source).toBe('stale');
		expect(stale.fetchedAt).toBe(T0.toISOString());
		expect(stale.data.name).toBe('Alpha');
		expect(getPage).toHaveBeenCalledTimes(2);
	});

	it('surfaces the upstream error when there is no cached page', async () => {
		const provider = new DefaultGgd2lProvider({
			client: { getPage: () => Promise.reject(new Error('upstream is down')) },
			cache: createMemoryCacheStore(),
			now: () => T0
		});

		await expect(provider.getPlayer('player-1')).rejects.toThrow('upstream is down');
	});
});
