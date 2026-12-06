import { describe, expect, it, vi } from 'vitest';
import { createMemoryCacheStore } from './cache-store';
import { getOrFetch, type CacheFetchOptions } from './cache';

const T0 = new Date('2026-12-06T12:00:00.000Z');
const T1 = new Date('2026-12-06T14:00:00.000Z');

function options<T>(fetch: () => Promise<T>, now: () => Date = () => T0): CacheFetchOptions<T> {
	return {
		key: 'test:key',
		provider: 'test',
		resource: 'thing',
		freshForMs: 60 * 60 * 1000,
		fetch,
		now
	};
}

describe('getOrFetch', () => {
	it('returns a fresh cached value without calling upstream again', async () => {
		const store = createMemoryCacheStore();
		const fetcher = vi.fn(() => Promise.resolve({ value: 1 }));

		const first = await getOrFetch(store, options(fetcher));
		const second = await getOrFetch(store, options(fetcher));

		expect(first.source).toBe('upstream');
		expect(first.stale).toBe(false);
		expect(second.source).toBe('cache');
		expect(second.stale).toBe(false);
		expect(second.value).toEqual({ value: 1 });
		expect(fetcher).toHaveBeenCalledTimes(1);
	});

	it('serves the stale cached value with its original timestamp when upstream fails', async () => {
		const store = createMemoryCacheStore();
		const fetcher = vi
			.fn<() => Promise<{ value: number }>>()
			.mockResolvedValueOnce({ value: 1 })
			.mockRejectedValueOnce(new Error('upstream down'));

		const first = await getOrFetch(store, options(fetcher));
		const stale = await getOrFetch(
			store,
			options(fetcher, () => T1)
		);

		expect(first.fetchedAt).toBe(T0.toISOString());
		expect(stale.source).toBe('stale');
		expect(stale.stale).toBe(true);
		expect(stale.value).toEqual({ value: 1 });
		expect(stale.fetchedAt).toBe(T0.toISOString());
		expect(fetcher).toHaveBeenCalledTimes(2);
	});

	it('throws the upstream error when there is no cached row to fall back to', async () => {
		const store = createMemoryCacheStore();

		await expect(
			getOrFetch(
				store,
				options(() => Promise.reject(new Error('no cache available')))
			)
		).rejects.toThrow('no cache available');
	});

	it('coalesces concurrent requests for the same key', async () => {
		const store = createMemoryCacheStore();
		let release: (() => void) | undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const fetcher = vi.fn(async () => {
			await gate;
			return { value: 7 };
		});

		const first = getOrFetch(store, options(fetcher));
		const second = getOrFetch(store, options(fetcher));
		release?.();

		const [a, b] = await Promise.all([first, second]);

		expect(fetcher).toHaveBeenCalledTimes(1);
		expect(a.value).toEqual({ value: 7 });
		expect(b.value).toEqual({ value: 7 });
	});

	it('does not fail a successful upstream call when cache read or write fails', async () => {
		const store = {
			get: () => Promise.reject(new Error('database read failed')),
			put: () => Promise.reject(new Error('database write failed'))
		};

		const result = await getOrFetch(
			store,
			options(() => Promise.resolve({ value: 'ok' }))
		);

		expect(result.source).toBe('upstream');
		expect(result.value).toEqual({ value: 'ok' });
	});
});
