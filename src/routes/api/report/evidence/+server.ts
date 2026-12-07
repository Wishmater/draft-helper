import { json } from '@sveltejs/kit';
import { getOpenDotaProvider } from '../../../../lib/server/providers/opendota/provider';
import {
	EvidenceInputError,
	buildReportEvidence,
	validateEvidenceRequest
} from '../../../../lib/server/report/evidence';
import { getLeagueDatabase } from '../../../../lib/server/storage/db/league-database';
import type { RequestHandler } from './$types';

/**
 * Narrow evidence endpoint for the manual report.
 *
 * It accepts only ids that already exist in the browser workspace, returns
 * normalized league/pub evidence, and never writes workspace data. A missing
 * database or provider leaves the manual report untouched on the client.
 */
export const POST: RequestHandler = async ({ request }) => {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return json({ error: 'Send a JSON body with report evidence ids.' }, { status: 400 });
	}

	try {
		const input = validateEvidenceRequest(body);
		const [db, openDota] = await Promise.all([getLeagueDatabase(), getOpenDotaProvider()]);
		const evidence = await buildReportEvidence(input, { db, openDota });
		return json(evidence);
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
