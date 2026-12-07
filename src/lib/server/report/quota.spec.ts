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

describe('report evidence quota', () => {
	it('hashes the client address instead of storing it', () => {
		const key = evidenceClientKey('203.0.113.7');
		expect(key).toHaveLength(64);
		expect(key).not.toContain('203.0.113.7');
		expect(evidenceClientKey('203.0.113.7')).toBe(key);
	});

	it('allows a normal report and makes a repeat with the same account ids cheap', async () => {
		const { client, db } = await openDatabase();
		try {
			const key = evidenceClientKey('198.51.100.4');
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
				clientKey: evidenceClientKey('198.51.100.8'),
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

	it('exhausts distinct-account allowance but still allows already-seen accounts', async () => {
		const { client, db } = await openDatabase();
		try {
			const key = evidenceClientKey('198.51.100.9');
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
			expect(
				(
					await consumeEvidenceQuota(db, {
						clientKey: key,
						accountIds: [1000, 1002],
						now: T0,
						limits: settings
					})
				).allowed
			).toBe(true);
		} finally {
			await client.close();
		}
	});

	it('exhausts the request allowance and resets after the window', async () => {
		const { client, db } = await openDatabase();
		try {
			const key = evidenceClientKey('198.51.100.10');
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
});
