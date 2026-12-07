import { json } from '@sveltejs/kit';
import { getOpenDotaProvider } from '../../../../lib/server/providers/opendota/provider';
import {
	EvidenceInputError,
	validateEvidenceRequest
} from '../../../../lib/server/report/evidence';
import { processEvidenceRequest } from '../../../../lib/server/report/evidence-endpoint';
import { getLeagueDatabase } from '../../../../lib/server/storage/db/league-database';
import type { RequestHandler } from './$types';

/**
 * Narrow evidence endpoint for the manual report.
 *
 * It accepts only ids that already exist in the browser workspace, returns
 * normalized league/pub evidence, and never writes workspace data. A shared
 * database-backed client allowance is consumed before the OpenDota provider is
 * created, so a rejected request cannot spend upstream quota.
 */
export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return json({ error: 'Send a JSON body with report evidence ids.' }, { status: 400 });
	}

	try {
		// Validate before opening the database so malformed bodies stay cheap.
		validateEvidenceRequest(body);
		const db = await getLeagueDatabase();
		let clientAddress: string | undefined;
		try {
			clientAddress = getClientAddress();
		} catch {
			clientAddress = undefined;
		}

		const result = await processEvidenceRequest(body, {
			db,
			getOpenDota: getOpenDotaProvider,
			...(clientAddress ? { clientAddress } : {})
		});

		return json(result.body, {
			status: result.status,
			...(result.headers ? { headers: result.headers } : {})
		});
	} catch (error) {
		if (error instanceof EvidenceInputError) {
			return json({ error: error.message }, { status: 400 });
		}

		console.error(
			'Report evidence could not be loaded',
			error instanceof Error ? error.message : error
		);
		return json(
			{
				error:
					'League and pub evidence could not be loaded. Your manual report and saved workspace are unchanged.'
			},
			{ status: 503 }
		);
	}
};
