import type { Match, Player, ProviderResult, SeriesRef, Team } from '../../../domain/types';

export type Ggd2lLookup = { playerId: string } | { teamId: string };

/**
 * Read-only contract for the GGD2L public adapter.
 *
 * Implementations must use public pages only (never the disallowed /api
 * endpoints), return partial results with warnings for missing fields, and
 * keep HTML-specific details inside this provider.
 */
export interface Ggd2lProvider {
	getPlayer(playerId: string): Promise<ProviderResult<Player>>;
	getTeam(teamId: string): Promise<ProviderResult<Team>>;
	getMatch(matchId: string): Promise<ProviderResult<Match>>;
	getNextSeries(lookup: Ggd2lLookup): Promise<ProviderResult<SeriesRef | null>>;
	getLeagueHistory(lookup: Ggd2lLookup): Promise<ProviderResult<SeriesRef[]>>;
}
