/**
 * Testable core of `POST /api/report/evidence`.
 *
 * Quota accounting happens before the OpenDota client is created or called, so
 * a rejected request cannot spend upstream quota. The route supplies the real
 * database/provider factories; tests can supply fakes and observe calls.
 */

import type { OpenDotaProvider } from '../providers/opendota/provider';
import type { ProviderDatabase } from '../storage/db/cache-store';
import { buildReportEvidence, validateEvidenceRequest } from './evidence';
import {
	consumeEvidenceQuota,
	evidenceClientKey,
	type EvidenceQuotaDenied,
	type EvidenceQuotaLimits
} from './quota';

export interface EvidenceEndpointOptions {
	db: ProviderDatabase;
	getOpenDota: () => Promise<OpenDotaProvider>;
	clientAddress?: string;
	now?: () => Date;
	limits?: EvidenceQuotaLimits;
}

export interface EvidenceEndpointResult {
	status: number;
	body: unknown;
	headers?: Record<string, string>;
}

export async function processEvidenceRequest(
	body: unknown,
	options: EvidenceEndpointOptions
): Promise<EvidenceEndpointResult> {
	const input = validateEvidenceRequest(body);
	const clientKey = evidenceClientKey(options.clientAddress);
	if (!clientKey) {
		return {
			status: 503,
			body: {
				error:
					'Client address is unavailable, so league/pub evidence cannot be rate-limited safely. Your manual report is unchanged.',
				reason: 'missing-client-address'
			}
		};
	}

	const accountIds = input.players
		.map((player) => player.openDotaAccountId)
		.filter((id): id is number => id !== undefined);

	const decision = await consumeEvidenceQuota(options.db, {
		clientKey,
		accountIds,
		...(options.now ? { now: options.now() } : {}),
		...(options.limits ? { limits: options.limits } : {})
	});

	if (!decision.allowed) {
		return {
			status: 429,
			headers: {
				'retry-after': String(decision.retryAfterSeconds)
			},
			body: {
				error: quotaMessage(decision),
				reason: decision.reason,
				limit: decision.limit,
				retryAfterSeconds: decision.retryAfterSeconds
			}
		};
	}

	const openDota = await options.getOpenDota();
	const evidence = await buildReportEvidence(input, {
		db: options.db,
		openDota,
		...(options.now ? { now: options.now } : {})
	});

	return { status: 200, body: evidence };
}

function quotaMessage(denial: EvidenceQuotaDenied): string {
	if (denial.reason === 'too-many-accounts') {
		return `This report requests too many OpenDota accounts at once (limit ${denial.limit}). Remove extra accounts and try again.`;
	}
	if (denial.reason === 'request-limit') {
		return `Too many evidence refreshes from this client. Try again in ${denial.retryAfterSeconds} seconds.`;
	}
	return `This client exceeded the hourly limit of ${denial.limit} distinct OpenDota accounts. Try again in ${denial.retryAfterSeconds} seconds when the window resets.`;
}
