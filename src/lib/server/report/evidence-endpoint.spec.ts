import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { describe, expect, it, vi } from 'vitest';
import type { OpenDotaProvider } from '../providers/opendota/provider';
import type { ProviderDatabase } from '../storage/db/cache-store';
import * as schema from '../storage/db/schema';
import { processEvidenceRequest } from './evidence-endpoint';
import { DEFAULT_EVIDENCE_QUOTA_LIMITS, type EvidenceQuotaLimits } from './quota';

const MIGRATIONS_FOLDER = join(process.cwd(), 'drizzle');
const T0 = new Date('2026-12-06T12:00:00.000Z');

async function openDatabase() {
	const client = new PGlite();
	const db = drizzle(client, { schema });
	await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
	return { client, db };
}

function limits(overrides: Partial<EvidenceQuotaLimits> = {}): EvidenceQuotaLimits {
	return { ...DEFAULT_EVIDENCE_QUOTA_LIMITS, ...overrides };
}

function body(accountIds: number[], ownTeamSourceId = 'our-team') {
	return {
		contextSourceId: 'season-a',
		ownTeamSourceId,
		opponentTeamSourceId: 'opp-team',
		players: accountIds.map((accountId, index) => ({
			playerId: `player-${index}`,
			side: index === 0 ? 'opponent' : 'us',
			name: `Player ${index}`,
			position: 1,
			teamSourceId: index === 0 ? 'opp-team' : 'our-team',
			openDotaAccountId: accountId
		}))
	};
}

function fakeProvider() {
	const getPlayerHeroHistory = vi.fn((accountId: number) =>
		Promise.resolve({
			accountId,
			league: [],
			pub: [],
			totals: {
				fetched: 0,
				unique: 0,
				league: 0,
				custom: 0,
				pub: 0,
				knownLeague: 0,
				duplicates: 0,
				skipped: 0
			},
			fetchedAt: T0.toISOString(),
			stale: false
		})
	);
	const provider: OpenDotaProvider = {
		getPlayerHeroHistory,
		getMatchDetails: vi.fn(() => Promise.reject(new Error('not used'))),
		getHeroConstants: vi.fn(() => Promise.reject(new Error('not used'))),
		getHeroMatchups: vi.fn(() => Promise.reject(new Error('not used'))),
		getHeroStats: vi.fn(() => Promise.reject(new Error('not used')))
	};
	return { provider, getPlayerHeroHistory };
}

describe('processEvidenceRequest quota integration', () => {
	it('allows repeated reports with the same ids and rejects before any upstream call on exhaustion', async () => {
		const { client, db } = await openDatabase();
		try {
			const { provider, getPlayerHeroHistory } = fakeProvider();
			const getOpenDota = vi.fn(() => Promise.resolve(provider));
			const options = {
				db,
				getOpenDota,
				clientAddress: '203.0.113.30',
				now: () => T0,
				limits: limits({ maxRequests: 2 })
			};

			const first = await processEvidenceRequest(body([1000]), options);
			const second = await processEvidenceRequest(body([1000]), options);
			const third = await processEvidenceRequest(body([1000]), options);

			expect(first.status).toBe(200);
			expect(second.status).toBe(200);
			expect(third.status).toBe(429);
			expect(third.headers?.['retry-after']).toBe('3600');
			expect(third.body).toMatchObject({ reason: 'request-limit', limit: 2 });
			expect(getOpenDota).toHaveBeenCalledTimes(2);
			expect(getPlayerHeroHistory).toHaveBeenCalledTimes(2);
		} finally {
			await client.close();
		}
	});

	it('rejects a new distinct account at the allowance boundary without creating a provider', async () => {
		const { client, db } = await openDatabase();
		try {
			const { provider, getPlayerHeroHistory } = fakeProvider();
			const getOpenDota = vi.fn(() => Promise.resolve(provider));
			const options = {
				db,
				getOpenDota,
				clientAddress: '203.0.113.31',
				now: () => T0,
				limits: limits({ maxDistinctAccounts: 1 })
			};

			const first = await processEvidenceRequest(body([1000]), options);
			const second = await processEvidenceRequest(body([2000]), options);

			expect(first.status).toBe(200);
			expect(second.status).toBe(429);
			expect(second.body).toMatchObject({ reason: 'account-limit', limit: 1 });
			expect(getOpenDota).toHaveBeenCalledTimes(1);
			expect(getPlayerHeroHistory).toHaveBeenCalledTimes(1);
		} finally {
			await client.close();
		}
	});

	it.each([undefined, '', '   '])(
		'fails closed before provider creation when the client address is %p',
		async (clientAddress) => {
			const { client, db } = await openDatabase();
			try {
				const { provider } = fakeProvider();
				const getOpenDota = vi.fn(() => Promise.resolve(provider));
				const result = await processEvidenceRequest(body([1000]), {
					db,
					getOpenDota,
					clientAddress,
					now: () => T0
				});

				expect(result.status).toBe(503);
				expect(result.body).toMatchObject({ reason: 'missing-client-address' });
				expect(getOpenDota).not.toHaveBeenCalled();
			} finally {
				await client.close();
			}
		}
	);

	it('never lets concurrent requests exceed the request cap or lose updates', async () => {
		const { client, db } = await openDatabase();
		try {
			const { provider, getPlayerHeroHistory } = fakeProvider();
			const getOpenDota = vi.fn(() => Promise.resolve(provider));
			const options = {
				db,
				getOpenDota,
				clientAddress: '203.0.113.32',
				now: () => T0,
				limits: limits({ maxRequests: 3, maxDistinctAccounts: 100 })
			};

			const results = await Promise.all(
				Array.from({ length: 12 }, () => processEvidenceRequest(body([1000]), options))
			);

			expect(results.filter((result) => result.status === 200)).toHaveLength(3);
			expect(results.filter((result) => result.status === 429)).toHaveLength(9);
			expect(getOpenDota).toHaveBeenCalledTimes(3);
			expect(getPlayerHeroHistory).toHaveBeenCalledTimes(3);
		} finally {
			await client.close();
		}
	});

	it('returns usable partial evidence when a private profile rejects every history call', async () => {
		const { client, db } = await openDatabase();
		try {
			const provider: OpenDotaProvider = {
				getPlayerHeroHistory: () => Promise.reject(new Error('profile is private')),
				getMatchDetails: () => Promise.reject(new Error('not used')),
				getHeroConstants: () => Promise.reject(new Error('not used')),
				getHeroMatchups: () => Promise.reject(new Error('not used')),
				getHeroStats: () => Promise.reject(new Error('not used'))
			};

			const result = await processEvidenceRequest(body([1000]), {
				db,
				getOpenDota: () => Promise.resolve(provider),
				clientAddress: '203.0.113.34',
				now: () => T0
			});

			expect(result.status).toBe(200);
			const payload = result.body as {
				players: Array<{ pub: unknown[]; warnings: string[] }>;
				warnings: string[];
			};
			expect(payload.players[0]?.pub).toEqual([]);
			expect(payload.players[0]?.warnings.join(' ')).toContain('profile is private');
			expect(payload.warnings.join(' ')).toContain('No durable league draft history');
		} finally {
			await client.close();
		}
	});

	it('fails before creating a provider when the shared quota store is unavailable', async () => {
		const failingDb = {
			insert: () => ({
				values: () => ({
					onConflictDoUpdate: () => ({
						returning: () => Promise.reject(new Error('quota store unavailable'))
					})
				})
			})
		} as unknown as ProviderDatabase;
		const { provider } = fakeProvider();
		const getOpenDota = vi.fn(() => Promise.resolve(provider));

		await expect(
			processEvidenceRequest(body([1000]), {
				db: failingDb,
				getOpenDota,
				clientAddress: '203.0.113.35',
				now: () => T0
			})
		).rejects.toThrow('quota store unavailable');
		expect(getOpenDota).not.toHaveBeenCalled();
	});

	it('never lets concurrent distinct accounts exceed the account cap', async () => {
		const { client, db } = await openDatabase();
		try {
			const { provider, getPlayerHeroHistory } = fakeProvider();
			const getOpenDota = vi.fn(() => Promise.resolve(provider));
			const options = {
				db,
				getOpenDota,
				clientAddress: '203.0.113.33',
				now: () => T0,
				limits: limits({ maxRequests: 100, maxDistinctAccounts: 2 })
			};

			const results = await Promise.all(
				Array.from({ length: 8 }, (_, index) =>
					processEvidenceRequest(body([1000 + index]), options)
				)
			);

			expect(results.filter((result) => result.status === 200)).toHaveLength(2);
			expect(results.filter((result) => result.status === 429)).toHaveLength(6);
			expect(getOpenDota).toHaveBeenCalledTimes(2);
			expect(getPlayerHeroHistory).toHaveBeenCalledTimes(2);
		} finally {
			await client.close();
		}
	});
});
