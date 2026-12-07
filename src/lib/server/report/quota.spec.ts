import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { describe, expect, it } from 'vitest';
import * as schema from '../storage/db/schema';
import { reportEvidenceUsage } from '../storage/db/schema';
import {
	consumeEvidenceQuota,
	DEFAULT_EVIDENCE_QUOTA_LIMITS,
	evidenceClientKey,
	type EvidenceQuotaLimits
} from './quota';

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

function clientKey(address: string): string {
	const key = evidenceClientKey(address);
	if (!key) throw new Error('Test client address produced no quota key.');
	return key;
}

describe('report evidence quota', () => {
	it('hashes a real client address and refuses to create a shared unknown bucket', () => {
		const key = clientKey('203.0.113.7');
		expect(key).toHaveLength(64);
		expect(key).not.toContain('203.0.113.7');
		expect(clientKey('203.0.113.7')).toBe(key);
		expect(evidenceClientKey(undefined)).toBeUndefined();
		expect(evidenceClientKey('   ')).toBeUndefined();
	});

	it('allows a normal report and makes a repeat with the same account ids cheap', async () => {
		const { client, db } = await openDatabase();
		try {
			const key = clientKey('198.51.100.4');
			const first = await consumeEvidenceQuota(db, {
				clientKey: key,
				accountIds: [1000, 1001, 1002],
				now: T0
			});
			const second = await consumeEvidenceQuota(db, {
				clientKey: key,
				accountIds: [1002, 1001, 1000],
				now: T0
			});

			expect(first.allowed).toBe(true);
			expect(second.allowed).toBe(true);
			const [row] = await db
				.select()
				.from(reportEvidenceUsage)
				.where(eq(reportEvidenceUsage.clientKey, key));
			expect(row?.requestCount).toBe(2);
			expect(row?.accountIds).toEqual([1000, 1001, 1002]);
			expect(row?.accountIds.length).toBe(3);
		} finally {
			await client.close();
		}
	});

	it('rejects a report that requests too many accounts at once', async () => {
		const { client, db } = await openDatabase();
		try {
			const decision = await consumeEvidenceQuota(db, {
				clientKey: clientKey('198.51.100.8'),
				accountIds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
				now: T0,
				limits: limits({ maxAccountsPerRequest: 12 })
			});

			expect(decision).toMatchObject({
				allowed: false,
				reason: 'too-many-accounts',
				limit: 12
			});
		} finally {
			await client.close();
		}
	});

	it('exhausts distinct-account allowance and keeps an over-limit row denied', async () => {
		const { client, db } = await openDatabase();
		try {
			const key = clientKey('198.51.100.9');
			const settings = limits({ maxDistinctAccounts: 3 });

			expect(
				(
					await consumeEvidenceQuota(db, {
						clientKey: key,
						accountIds: [1000, 1001],
						now: T0,
						limits: settings
					})
				).allowed
			).toBe(true);
			expect(
				(
					await consumeEvidenceQuota(db, {
						clientKey: key,
						accountIds: [1002],
						now: T0,
						limits: settings
					})
				).allowed
			).toBe(true);
			expect(
				await consumeEvidenceQuota(db, {
					clientKey: key,
					accountIds: [1003],
					now: T0,
					limits: settings
				})
			).toMatchObject({
				allowed: false,
				reason: 'account-limit',
				limit: 3
			});
			// The rejected call leaves the over-limit union in place, so later
			// calls stay denied until the window resets instead of retrying from
			// a stale read that could admit another upstream call.
			expect(
				await consumeEvidenceQuota(db, {
					clientKey: key,
					accountIds: [1000, 1002],
					now: T0,
					limits: settings
				})
			).toMatchObject({
				allowed: false,
				reason: 'account-limit'
			});
		} finally {
			await client.close();
		}
	});

	it('exhausts the request allowance and resets after the window', async () => {
		const { client, db } = await openDatabase();
		try {
			const key = clientKey('198.51.100.10');
			const settings = limits({ maxRequests: 2, windowMs: 60_000 });

			expect(
				(
					await consumeEvidenceQuota(db, {
						clientKey: key,
						accountIds: [1000],
						now: T0,
						limits: settings
					})
				).allowed
			).toBe(true);
			expect(
				(
					await consumeEvidenceQuota(db, {
						clientKey: key,
						accountIds: [1000],
						now: T0,
						limits: settings
					})
				).allowed
			).toBe(true);
			expect(
				await consumeEvidenceQuota(db, {
					clientKey: key,
					accountIds: [1000],
					now: T0,
					limits: settings
				})
			).toMatchObject({
				allowed: false,
				reason: 'request-limit',
				limit: 2
			});
			expect(
				(
					await consumeEvidenceQuota(db, {
						clientKey: key,
						accountIds: [1000],
						now: new Date(T0.getTime() + 61_000),
						limits: settings
					})
				).allowed
			).toBe(true);
		} finally {
			await client.close();
		}
	});

	it('does not lose concurrent request increments beyond the cap', async () => {
		const { client, db } = await openDatabase();
		try {
			const key = clientKey('198.51.100.11');
			const settings = limits({ maxRequests: 5, maxDistinctAccounts: 100 });
			const results = await Promise.all(
				Array.from({ length: 20 }, () =>
					consumeEvidenceQuota(db, {
						clientKey: key,
						accountIds: [1000],
						now: T0,
						limits: settings
					})
				)
			);

			expect(results.filter((decision) => decision.allowed)).toHaveLength(5);
			const [row] = await db
				.select()
				.from(reportEvidenceUsage)
				.where(eq(reportEvidenceUsage.clientKey, key));
			expect(row?.requestCount).toBe(20);
		} finally {
			await client.close();
		}
	});

	it('does not lose concurrent account unions beyond the cap', async () => {
		const { client, db } = await openDatabase();
		try {
			const key = clientKey('198.51.100.12');
			const settings = limits({ maxRequests: 100, maxDistinctAccounts: 3 });
			const accountIds = Array.from({ length: 10 }, (_, index) => 1000 + index);
			const results = await Promise.all(
				accountIds.map((accountId) =>
					consumeEvidenceQuota(db, {
						clientKey: key,
						accountIds: [accountId],
						now: T0,
						limits: settings
					})
				)
			);

			expect(results.filter((decision) => decision.allowed)).toHaveLength(3);
			const [row] = await db
				.select()
				.from(reportEvidenceUsage)
				.where(eq(reportEvidenceUsage.clientKey, key));
			expect(row?.requestCount).toBe(10);
			expect(row?.accountIds).toEqual(accountIds);
		} finally {
			await client.close();
		}
	});
});
