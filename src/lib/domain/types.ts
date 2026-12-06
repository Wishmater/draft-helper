/**
 * Normalized domain types shared by providers, storage, and the report engine.
 * Providers translate their own payloads into these shapes; consumers must not
 * depend on GGD2L HTML classes or OpenDota API field names.
 */

export type SeriesStatus = 'upcoming' | 'completed' | 'live' | 'unknown';

/** Dota positions 1 (carry) through 5 (hard support). */
export type DraftPosition = 1 | 2 | 3 | 4 | 5;

export interface PlayerRef {
	/** Provider-local player id (a GGD2L CUID for the current adapter). */
	id: string;
	name?: string;
	url: string;
	/** Position this player held for the team named by the enclosing record. */
	position?: DraftPosition;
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

/** A league/season context. GGD2L exposes these as /seasons/:id pages. */
export interface CompetitionRef {
	/** Provider-local season id. */
	id: string;
	name?: string;
	url: string;
}

export interface Player extends PlayerRef {
	openDotaAccountId?: number;
	openDotaUrl?: string;
	dotabuffUrl?: string;
	team?: TeamRef;
	season?: CompetitionRef;
	nextSeries?: SeriesRef;
	matchHistory: SeriesRef[];
}

export interface Team extends TeamRef {
	roster: PlayerRef[];
	season?: CompetitionRef;
	nextSeries?: SeriesRef;
	matchHistory: SeriesRef[];
}

/** One game inside a GGD2L series page, including its linked OpenDota match. */
export interface MatchGame {
	/** Provider-local game id when the page exposes one. */
	id?: string;
	label?: string;
	status?: SeriesStatus;
	radiantTeamId?: string;
	radiantTeamName?: string;
	direTeamId?: string;
	direTeamName?: string;
	winnerTeamId?: string;
	durationSeconds?: number;
	radiantKills?: number;
	direKills?: number;
	openDotaMatchId?: number;
	openDotaUrl?: string;
}

export interface Match {
	id: string;
	url: string;
	label?: string;
	scheduledAt?: string;
	status?: SeriesStatus;
	teams: TeamRef[];
	season?: CompetitionRef;
	games: MatchGame[];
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
	| 'missing-match-teams'
	| 'missing-match-games'
	| 'missing-open-dota-match'
	| 'missing-game-teams'
	| 'missing-season';

export interface ProviderWarning {
	code: ProviderWarningCode;
	message: string;
}

export interface ProviderResult<T> {
	data: T;
	warnings: ProviderWarning[];
	sourceUrl?: string;
}
