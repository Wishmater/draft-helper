/**
 * Browser-safe evidence shapes shared by the server evidence collector and the
 * pure recommendation engine.
 *
 * The server gathers durable league history and refetchable OpenDota pub
 * history, then normalizes both into these records. Manual workspace data is
 * deliberately absent: the report combines evidence with the stored manual
 * rules, so a missing provider or database can never remove user work.
 */

import type { DraftPosition } from '../domain/workspace';

export type EvidenceSide = 'us' | 'opponent';

/**
 * How the player's games relate to the membership being evaluated.
 *
 * - `current`: current competition and current team.
 * - `same-team`: the current team in an earlier competition/season.
 * - `earlier`: another team or competition in the player's league history.
 * - `pub`: refetchable public matchmaking history.
 */
export type EvidenceTeamRelation = 'current' | 'same-team' | 'earlier' | 'pub';

export interface EvidenceHeroSample {
	heroId: number;
	scope: 'league' | 'pub';
	teamRelation: EvidenceTeamRelation;
	games: number;
	wins: number;
	/** League games where the participant's position matched the membership. */
	positionGames: number;
	lastPlayedAt?: string;
	teamName?: string;
	contextName?: string;
}

export interface EvidencePlayer {
	playerId: string;
	side: EvidenceSide;
	name: string;
	position?: DraftPosition;
	teamName?: string;
	openDotaAccountId?: number;
	league: EvidenceHeroSample[];
	pub: EvidenceHeroSample[];
	warnings: string[];
}

/** Opponent-team draft actions in the current competition, per hero. */
export interface EvidenceTeamHero {
	heroId: number;
	/** Team games observed in the competition context. */
	games: number;
	picks: number;
	bans: number;
	headToHeadGames: number;
	headToHeadPicks: number;
	headToHeadBans: number;
	lastPickAt?: string;
	lastBanAt?: string;
}

/** One planned-hero matchup row: how often the planned hero beat the enemy. */
export interface EvidenceMatchupRow {
	plannedHeroId: number;
	enemyHeroId: number;
	games: number;
	wins: number;
}

/**
 * A hero's overall public performance, used only to derive the baseline both
 * sides of a matchup are expected to produce. Not a prediction for one game.
 */
export interface EvidenceHeroBaseline {
	heroId: number;
	games: number;
	wins: number;
}

/**
 * Matchup evidence for the active planned heroes. Rows are filtered to enemy
 * heroes that already appear in the opponent's team/player evidence, so the
 * protect engine never invents an opponent candidate from a matchup table.
 */
export interface EvidenceMatchupData {
	rows: EvidenceMatchupRow[];
	baselines: EvidenceHeroBaseline[];
	fetchedAt: string;
	stale: boolean;
	warnings: string[];
}

export interface ReportEvidence {
	contextSourceId?: string;
	contextName?: string;
	opponentTeamSourceId?: string;
	opponentTeamName?: string;
	team: EvidenceTeamHero[];
	players: EvidencePlayer[];
	/** Present when the request supplied active planned hero ids. */
	matchups?: EvidenceMatchupData;
	fetchedAt: string;
	/** True when at least one pub or matchup response was served from stale cache. */
	stale: boolean;
	warnings: string[];
}

export interface EvidenceRequestPlayer {
	playerId: string;
	side: EvidenceSide;
	name: string;
	position?: DraftPosition;
	teamSourceId?: string;
	openDotaAccountId?: number;
}

export interface EvidenceRequest {
	contextSourceId?: string;
	contextName?: string;
	/** Our team in the current matchup; identifies true head-to-head matches. */
	ownTeamSourceId?: string;
	opponentTeamSourceId?: string;
	opponentTeamName?: string;
	/**
	 * Distinct, currently active planned hero ids. Matchup rows are fetched
	 * only for these heroes; omitting the field skips matchup fetching entirely.
	 */
	plannedHeroIds?: number[];
	players: EvidenceRequestPlayer[];
}
