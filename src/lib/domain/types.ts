/**
 * Normalized domain types shared by providers, storage, and the report engine.
 * Providers translate their own payloads into these shapes; consumers must not
 * depend on GGD2L HTML classes or OpenDota API field names.
 */

export type SeriesStatus = 'upcoming' | 'completed' | 'live' | 'unknown';

export interface PlayerRef {
	/** Provider-local player id (a GGD2L CUID for the current adapter). */
	id: string;
	name?: string;
	url: string;
}

export interface TeamRef {
	/** Provider-local team id (a GGD2L CUID for the current adapter). */
	id: string;
	name?: string;
	url: string;
}

export interface SeriesRef {
	/** Provider-local series/match id. GGD2L calls these matches in its URLs. */
	id: string;
	url: string;
	label?: string;
	status: SeriesStatus;
}

export interface Player extends PlayerRef {
	openDotaAccountId?: number;
	openDotaUrl?: string;
	dotabuffUrl?: string;
	team?: TeamRef;
	nextSeries?: SeriesRef;
	matchHistory: SeriesRef[];
}

export interface Team extends TeamRef {
	roster: PlayerRef[];
	nextSeries?: SeriesRef;
	matchHistory: SeriesRef[];
}

export interface Match {
	id: string;
	url: string;
	label?: string;
	scheduledAt?: string;
	status?: SeriesStatus;
	teams: TeamRef[];
}

export interface HeroStat {
	heroId: number;
	heroName?: string;
	scope: 'league' | 'pub';
	games: number;
	wins: number;
	lastPlayedAt?: string;
}

export interface PlayerHeroStat extends HeroStat {
	playerId: string;
}

export type ProviderWarningCode =
	| 'missing-name'
	| 'missing-team'
	| 'missing-next-series'
	| 'missing-match-history'
	| 'missing-open-dota-id'
	| 'missing-roster'
	| 'unexpected-roster-size'
	| 'missing-match-teams';

export interface ProviderWarning {
	code: ProviderWarningCode;
	message: string;
}

export interface ProviderResult<T> {
	data: T;
	warnings: ProviderWarning[];
	sourceUrl?: string;
}
