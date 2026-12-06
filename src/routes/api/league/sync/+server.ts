import { json } from '@sveltejs/kit';
import {
	LeagueSyncInputError,
	syncGgd2lLeagueHistory,
	validateLeagueSyncRequest
} from '../../../../lib/server/providers/ggd2l/history';
import { getLeagueDatabase } from '../../../../lib/server/storage/db/league-database';
import type { RequestHandler } from './$types';

/**
 * Narrow server-side league-history sync.
 *
 * The browser sends GGD2L ids from a Task 06A import (or one player id for
 * server-side discovery), never raw HTML, a workspace blob, or an arbitrary
 * URL. Durable match/draft/player records are written through the shared
 * PGlite/Neon schema; this route does not read browser localStorage.
 */
export const POST: RequestHandler = async ({ request }) => {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return json(
			{ error: 'Send a JSON body with GGD2L ids for league-history discovery.' },
			{ status: 400 }
		);
	}

	try {
		const input = validateLeagueSyncRequest(body);
		const db = await getLeagueDatabase();
		const result = await syncGgd2lLeagueHistory(input, { db });
		return json(result);
	} catch (error) {
		if (error instanceof LeagueSyncInputError) {
			return json({ error: error.message }, { status: 400 });
		}

		console.error('League history sync failed', error instanceof Error ? error.message : error);
		return json(
			{
				error: 'League history could not be synced. Existing durable records were not removed.'
			},
			{ status: 502 }
		);
	}
};
