/**
 * Shared per-client allowance for report evidence.
 *
 * The evidence endpoint can trigger several public OpenDota requests, so a
 * process-local counter is not enough on serverless hosting: every instance
 * would grant the full allowance. This module stores a rolling-window row in
 * the same PGlite/Neon database used by the durable league history.
 *
 * Only a SHA-256 hash of the client address is stored, never the raw address.
 * Repeating the same account ids does not spend additional distinct-account
 * allowance, and the OpenDota provider cache still prevents repeated upstream
 * calls for the same accounts.
 */

import { createHash } from 'node:crypto';
import { eq, lt } from 'drizzle-orm';
import type { ProviderDatabase } from '../storage/db/cache-store';
import { reportEvidenceUsage } from '../storage/db/schema';

export interface EvidenceQuotaLimits {
	windowMs: number;
	maxRequests: number;
	maxDistinctAccounts: number;
	maxAccountsPerRequest: number;
}

/**
 * One hour, 60 report loads, at most 30 new OpenDota accounts and 12 accounts
 * per report. A real two-team report uses at most 10 accounts, so normal
 * refreshes and a few alternate matchups fit while broad account discovery is
 * bounded. The OpenDota cache keeps repeat requests from spending upstream
 * quota even when they still count as report loads.
 */
export const DEFAULT_EVIDENCE_QUOTA_LIMITS: EvidenceQuotaLimits = {
	windowMs: 60 * 60 * 1000,
	maxRequests: 60,
	maxDistinctAccounts: 30,
	maxAccountsPerRequest: 12
};

/** Expired rows are removed opportunistically; one day covers any window. */
const ROW_RETENTION_MS = 24 * 60 * 60 * 1000;

export type EvidenceQuotaDenialReason = 'too-many-accounts' | 'request-limit' | 'account-limit';

export interface EvidenceQuotaAllowed {
	allowed: true;
	remainingRequests: number;
	remainingAccounts: number;
	retryAfterSeconds: number;
}

export interface EvidenceQuotaDenied {
	allowed: false;
	reason: EvidenceQuotaDenialReason;
	limit: number;
	retryAfterSeconds: number;
}

export type EvidenceQuotaDecision = EvidenceQuotaAllowed | EvidenceQuotaDenied;

export interface EvidenceQuotaInput {
	clientKey: string;
	accountIds: readonly number[];
	now?: Date;
	limits?: EvidenceQuotaLimits;
}

/** Hash the adapter-provided client address before any database write. */
export function evidenceClientKey(address: string | undefined): string {
	const normalized = address?.trim() || 'unknown-client';
	return createHash('sha256').update(`draft-helper:report-evidence:${normalized}`).digest('hex');
}

export async function consumeEvidenceQuota(
	db: ProviderDatabase,
	input: EvidenceQuotaInput
): Promise<EvidenceQuotaDecision> {
	const limits = input.limits ?? DEFAULT_EVIDENCE_QUOTA_LIMITS;
	const now = input.now ?? new Date();
	const accountIds = normalizeAccountIds(input.accountIds);

	if (!input.clientKey) throw new Error('A client key is required for report evidence.');

	if (accountIds.length > limits.maxAccountsPerRequest) {
		return {
			allowed: false,
			reason: 'too-many-accounts',
			limit: limits.maxAccountsPerRequest,
			retryAfterSeconds: 0
		};
	}

	const [existing] = await db
		.select()
		.from(reportEvidenceUsage)
		.where(eq(reportEvidenceUsage.clientKey, input.clientKey))
		.limit(1);

	const windowExpired =
		!existing || now.getTime() - existing.windowStart.getTime() >= limits.windowMs;
	const windowStart = windowExpired ? now : existing.windowStart;
	const requestCount = windowExpired ? 0 : existing.requestCount;
	const existingAccounts = windowExpired ? new Set<number>() : new Set(existing.accountIds);
	const retryAfterSeconds = Math.max(
		0,
		Math.ceil((windowStart.getTime() + limits.windowMs - now.getTime()) / 1000)
	);

	if (requestCount + 1 > limits.maxRequests) {
		return {
			allowed: false,
			reason: 'request-limit',
			limit: limits.maxRequests,
			retryAfterSeconds
		};
	}

	const nextAccounts = new Set([...existingAccounts, ...accountIds]);
	if (nextAccounts.size > limits.maxDistinctAccounts) {
		return {
			allowed: false,
			reason: 'account-limit',
			limit: limits.maxDistinctAccounts,
			retryAfterSeconds
		};
	}

	await db
		.insert(reportEvidenceUsage)
		.values({
			clientKey: input.clientKey,
			windowStart,
			requestCount: requestCount + 1,
			accountIds: [...nextAccounts].sort((a, b) => a - b),
			updatedAt: now
		})
		.onConflictDoUpdate({
			target: reportEvidenceUsage.clientKey,
			set: {
				windowStart,
				requestCount: requestCount + 1,
				accountIds: [...nextAccounts].sort((a, b) => a - b),
				updatedAt: now
			}
		});

	await db
		.delete(reportEvidenceUsage)
		.where(lt(reportEvidenceUsage.windowStart, new Date(now.getTime() - ROW_RETENTION_MS)));

	return {
		allowed: true,
		remainingRequests: Math.max(0, limits.maxRequests - (requestCount + 1)),
		remainingAccounts: Math.max(0, limits.maxDistinctAccounts - nextAccounts.size),
		retryAfterSeconds
	};
}

function normalizeAccountIds(values: readonly number[]): number[] {
	return [...new Set(values.filter((value) => Number.isSafeInteger(value) && value > 0))].sort(
		(a, b) => a - b
	);
}
