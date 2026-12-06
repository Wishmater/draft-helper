/**
 * Workspace records owned by the user and persisted locally.
 *
 * Players are global identities. Teams are global provider/manual identities,
 * and a player's position and roster membership belongs to one team inside one
 * competition context. The `us`/`opponent` distinction belongs to a matchup,
 * not to a player, so importing another context cannot move a player between
 * sides or overwrite another context's roster.
 */

import type { DraftPosition, SeriesStatus } from './types';

export type { DraftPosition };

/** Where an entry's data came from. Every resolved recommendation keeps one. */
export type RecommendationSource = 'manual' | 'league' | 'pub' | 'matchup';

/** Manual pick preferences are never inferred from matchup data. */
export type PreferenceSource = Exclude<RecommendationSource, 'matchup'>;

export type CounterSource = Extract<RecommendationSource, 'manual' | 'matchup'>;

export type WorkspaceSide = 'us' | 'opponent';

export type WorkspaceDataSource = 'manual' | 'ggd2l';

export interface WorkspacePlayer {
	/** Local stable identity; one record is shared by every membership. */
	id: string;
	name: string;
	ggd2lPlayerId?: string;
	openDotaAccountId?: number;
	note?: string;
}

/** A league/season context imported from a provider or created manually. */
export interface CompetitionContext {
	id: string;
	source: WorkspaceDataSource;
	/** Provider context id, such as a GGD2L season id. */
	sourceId?: string;
	name?: string;
	url?: string;
	importedAt?: string;
}

export interface WorkspaceTeam {
	id: string;
	/** Provider team id, such as a GGD2L team id. */
	sourceId?: string;
	name?: string;
	url?: string;
}

/**
 * A player's place in one team for one competition context. Position lives
 * here because the same global player may play different roles for different
 * teams or seasons.
 */
export interface TeamMembership {
	id: string;
	playerId: string;
	teamId: string;
	contextId: string;
	position?: DraftPosition;
	source: WorkspaceDataSource;
	importedAt?: string;
}

export interface WorkspaceSeries {
	id?: string;
	url?: string;
	label?: string;
	scheduledAt?: string;
	status?: SeriesStatus;
}

/** One selected pairing inside a competition context. */
export interface WorkspaceMatchup {
	id: string;
	contextId?: string;
	ourTeamId?: string;
	opponentTeamId?: string;
	nextSeries?: WorkspaceSeries;
	importedAt?: string;
}

/**
 * One entry in a player's ordered hero pool.
 *
 * Exclusions use the same record with `excluded: true`; the entry stays stored
 * (with its note) but never appears in resolved preferences. Pools are keyed by
 * global player and position and are shared across every team membership.
 */
export interface PickPreference {
	id: string;
	playerId: string;
	position: DraftPosition;
	heroId: number;
	heroName?: string;
	order: number;
	source: PreferenceSource;
	excluded?: boolean;
	note?: string;
}

/** A manual protect-ban relationship. Matchup data can never remove it. */
export interface CounterRule {
	id: string;
	plannedHeroId: number;
	plannedHeroName?: string;
	enemyHeroId: number;
	enemyHeroName?: string;
	order: number;
	note?: string;
}

/** Suppresses a data-derived counter without touching a manual counter. */
export interface CounterOverride {
	id: string;
	plannedHeroId: number;
	enemyHeroId: number;
	note?: string;
}

export interface Workspace {
	schemaVersion: number;
	id: string;
	name: string;
	createdAt: string;
	updatedAt: string;
	players: WorkspacePlayer[];
	contexts: CompetitionContext[];
	teams: WorkspaceTeam[];
	memberships: TeamMembership[];
	matchups: WorkspaceMatchup[];
	activeMatchupId?: string;
	preferences: PickPreference[];
	counterRules: CounterRule[];
	counterOverrides: CounterOverride[];
}
