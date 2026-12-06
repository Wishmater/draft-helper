import { json } from '@sveltejs/kit';
import {
	Ggd2lImportInputError,
	importGgd2lProfile
} from '../../../../lib/server/providers/ggd2l/import';
import type { RequestHandler } from './$types';

/**
 * Narrow import endpoint. It accepts only a validated GGD2L player id or
 * profile URL, never an arbitrary URL to proxy. The client applies the
 * returned normalized payload to its local workspace; this route stores no
 * workspace data.
 */
export const POST: RequestHandler = async ({ request }) => {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return json(
			{ error: 'Send a JSON body with a GGD2L player id or profile URL.' },
			{ status: 400 }
		);
	}

	if (typeof body !== 'object' || body === null || !('input' in body)) {
		return json({ error: 'Send a JSON body with an "input" field.' }, { status: 400 });
	}

	const input = (body as { input?: unknown }).input;
	if (typeof input !== 'string' || input.trim() === '') {
		return json({ error: 'Enter a GGD2L player id or profile URL.' }, { status: 400 });
	}

	try {
		const result = await importGgd2lProfile(input);
		return json(result);
	} catch (error) {
		if (error instanceof Ggd2lImportInputError) {
			return json({ error: error.message }, { status: 400 });
		}

		console.error('GGD2L import failed', error instanceof Error ? error.message : error);
		return json(
			{
				error:
					'The GGD2L import could not be completed. Your existing manual workspace was not changed.'
			},
			{ status: 502 }
		);
	}
};
