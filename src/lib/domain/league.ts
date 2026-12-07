/**
 * Normalized durable league-history shapes.
 *
 * These records back Task 7's current-team-weighted history and Issue #11's
 * head-to-head views. They are application data, not an expiring provider
 * cache: wins and losses stay available as evidence, but never as proof that a
 * draft caused the result.
 */

import type { DraftPosition, SeriesStatus } from './types';

export type LeagueSide = 'radiant' | 'dire';

export interface LeagueContextRef {
	id: number;
	/** Provider identity, such as the GGD2L season id. */
	sourceId: string;
	name?: string;
	url?: string;
}

export interface LeagueTeamRef {
	id: number;
	/** Provider identity, such as the GGD2L team id. */
	sourceId?: string;
	name?: string;
	url?: string;
}

export interface LeagueSeriesRef {
	id: number;
	/** Provider identity, such as the GGD2L series id. */
	sourceId: string;
	label?: string;
	url?: string;
	status?: SeriesStatus;
}

export interface LeagueSample {
	matches: number;
	wins: number;
	losses: number;
	firstPlayedAt?: string;
	lastPlayedAt?: string;
}

export interface LeagueDraftAction {
	order: number;
	isPick: boolean;
	heroId: number;
	side: LeagueSide;
	team?: LeagueTeamRef;
}

export interface LeagueParticipant {
	playerId?: number;
	openDotaAccountId?: number;
	name?: string;
	playerSlot: number;
	heroId: number;
	side: LeagueSide;
	isWin: boolean;
	laneRole?: number;
	position?: DraftPosition;
	team?: LeagueTeamRef;
}

export interface LeagueMatchSummary {
	id: number;
	/** OpenDota match id as a stable string identity. */
	sourceId: string;
	url: string;
	startTime?: string;
	durationSeconds?: number;
	radiantWin: boolean;
	radiantScore?: number;
	direScore?: number;
	radiantTeam?: LeagueTeamRef;
	direTeam?: LeagueTeamRef;
	warnings: string[];
	/** False if a save was interrupted before its participants/actions settled. */
	complete: boolean;
	importedAt: string;
	context: LeagueContextRef;
	series?: LeagueSeriesRef;
}

export interface LeagueTeamMatchSummary extends LeagueMatchSummary {
	side: LeagueSide;
	won: boolean;
	opponent?: LeagueTeamRef;
	team: LeagueTeamRef;
}

export interface LeaguePlayerMatchSummary extends LeagueMatchSummary {
	heroId: number;
	side: LeagueSide;
	won: boolean;
	laneRole?: number;
	position?: DraftPosition;
	team?: LeagueTeamRef;
	opponent?: LeagueTeamRef;
}

export interface LeagueMatchDetails extends LeagueMatchSummary {
	openDotaRadiantTeamId?: number;
	openDotaDireTeamId?: number;
	participants: LeagueParticipant[];
	actions: LeagueDraftAction[];
}

export interface LeagueTeamHistory {
	context: LeagueContextRef;
	team: LeagueTeamRef;
	sample: LeagueSample;
	matches: LeagueTeamMatchSummary[];
}

/** Team history with ordered draft actions for danger-score evidence. */
export interface LeagueTeamDraftMatch extends LeagueTeamMatchSummary {
	/** True when the opponent team is the current matchup opponent. */
	headToHead: boolean;
	actions: LeagueDraftAction[];
}

export interface LeagueTeamDraftHistory {
	context: LeagueContextRef;
	team: LeagueTeamRef;
	sample: LeagueSample;
	matches: LeagueTeamDraftMatch[];
}

export interface LeaguePlayerHeroHistory {
	heroId: number;
	games: number;
	wins: number;
	lastPlayedAt?: string;
}

export interface LeaguePlayerHistory {
	openDotaAccountId: number;
	player?: { id: number; name?: string };
	sample: LeagueSample & { contexts: number; teams: number };
	heroes: LeaguePlayerHeroHistory[];
	matches: LeaguePlayerMatchSummary[];
}

export interface LeagueHeadToHeadMatch extends LeagueMatchSummary {
	/** The side team A played in this match. */
	teamASide: LeagueSide;
	actions: LeagueDraftAction[];
}

export interface LeagueHeadToHead {
	teamA: LeagueTeamRef;
	teamB: LeagueTeamRef;
	sample: LeagueSample & { teamAWins: number; teamBWins: number };
	matches: LeagueHeadToHeadMatch[];
}

/** Narrow request accepted by the server-side GGD2L league sync. */
export interface LeagueSyncRequest {
	/** Discover the current team, context, and match-history links server-side. */
	playerId?: string;
	context?: { sourceId: string; name?: string };
	team?: { sourceId: string; name?: string };
	/** Explicit links from a Task 06A import. */
	series?: Array<{ id: string; label?: string; status?: SeriesStatus }>;
	maxSeries?: number;
	/** Re-fetch a match even when a complete durable row already exists. */
	forceMatches?: boolean;
}

export interface LeagueSyncSeriesResult {
	sourceId: string;
	label?: string;
	status?: SeriesStatus;
	games: number;
	storedMatches: string[];
	skippedMatches: string[];
	warnings: string[];
}

export interface LeagueSyncResult {
	context: LeagueContextRef;
	team?: LeagueTeamRef;
	series: LeagueSyncSeriesResult[];
	warnings: string[];
	fetchedAt: string;
	requests: {
		ggd2l: { upstream: number; cache: number; stale: number };
		openDota: { upstream: number; cache: number; stale: number; skipped: number };
	};
}
