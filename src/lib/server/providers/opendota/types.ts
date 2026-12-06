/**
 * Provider-internal shapes for the OpenDota HTTP API.
 *
 * The client validates upstream JSON into these camelCase records so the
 * history and constant normalizers never depend on OpenDota field names.
 */

export interface OpenDotaMatch {
	matchId: number;
	heroId: number;
	playerSlot: number;
	radiantWin: boolean;
	startTime?: number;
	/** Dota lobby type; `undefined` when the upstream row omits it. */
	lobbyType?: number;
	/** Dota game mode; custom mode 15 is excluded from pub aggregates. */
	gameMode?: number;
	leagueId?: number;
}

export interface ParsedMatches {
	matches: OpenDotaMatch[];
	/** Rows that were present but failed validation and were skipped. */
	skipped: number;
}

export interface OpenDotaHeroConstant {
	id: number;
	/** Internal `npc_dota_hero_*` identifier. */
	internalName: string;
	/** Display name used by the rest of the app. */
	name: string;
	primaryAttribute: string;
	attackType?: string;
	roles: string[];
	image?: string;
}

export interface OpenDotaMatchPlayer {
	playerSlot: number;
	/** Anonymous/private players may omit the account id. */
	accountId?: number;
	heroId: number;
	isRadiant: boolean;
	isWin: boolean;
	laneRole?: number;
	/** OpenDota's estimated position, only when it is a valid 1-5 value. */
	position?: number;
	name?: string;
}

export interface OpenDotaDraftAction {
	order: number;
	isPick: boolean;
	heroId: number;
	/** 0 = Radiant, 1 = Dire. */
	team: 0 | 1;
}

export interface OpenDotaMatchDetails {
	matchId: number;
	startTime?: number;
	durationSeconds?: number;
	radiantWin: boolean;
	leagueId?: number;
	lobbyType?: number;
	gameMode?: number;
	seriesId?: number;
	radiantTeamId?: number;
	direTeamId?: number;
	radiantName?: string;
	direName?: string;
	radiantScore?: number;
	direScore?: number;
	players: OpenDotaMatchPlayer[];
	picksBans: OpenDotaDraftAction[];
}

export interface ParsedMatchDetails {
	match: OpenDotaMatchDetails;
	/** Rows present but rejected by validation. */
	skippedPlayers: number;
	skippedDraftActions: number;
	warnings: string[];
}

export interface ParsedHeroConstants {
	heroes: OpenDotaHeroConstant[];
	skipped: number;
}

/** Normalized hero constants plus cache freshness metadata. */
export interface HeroConstantsResult extends ParsedHeroConstants {
	fetchedAt: string;
	stale: boolean;
}
