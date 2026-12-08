import type { Ggd2lImportResult } from '../domain/import';
import type { LeagueSyncRequest } from '../domain/league';

const STABLE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Builds the explicit durable-history sync request from one browser-visible
 * import result. The player id stays available so server-side discovery can
 * fill gaps when the imported season/team markup was partial.
 */
export function buildLeagueSyncRequest(imported: Ggd2lImportResult): LeagueSyncRequest {
	const series = (imported.ourRoster?.history ?? []).map((item) => ({
		id: item.id,
		...(item.label ? { label: item.label } : {}),
		status: item.status
	}));
	const contextId = imported.context.sourceId;

	return {
		playerId: imported.playerId,
		...(STABLE_ID.test(contextId)
			? {
					context: {
						sourceId: contextId,
						...(imported.context.name ? { name: imported.context.name } : {})
					}
				}
			: {}),
		...(imported.ourTeam
			? {
					team: {
						sourceId: imported.ourTeam.id,
						...(imported.ourTeam.name ? { name: imported.ourTeam.name } : {})
					}
				}
			: {}),
		...(series.length > 0 ? { series } : {}),
		maxSeries: 10
	};
}
