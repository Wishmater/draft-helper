/**
 * Workspace records owned by the user and persisted locally.
 *
 * Fields that come from providers keep their own normalized types; these
 * records describe the user's manual plan and may reference provider ids.
 */

import type { SeriesStatus } from './types';

/** Where an entry's data came from. Every resolved recommendation keeps one. */
export type RecommendationSource = 'manual' | 'league' | 'pub' | 'matchup';

/** Manual pick preferences are never inferred from matchup data. */
export type PreferenceSource = Exclude<RecommendationSource, 'matchup'>;

export type CounterSource = Extract<RecommendationSource, 'manual' | 'matchup'>;

/** Dota positions 1 (carry) through 5 (hard support). */
export type DraftPosition = 1 | 2 | 3 | 4 | 5;

export type WorkspaceSide = 'us' | 'opponent';

export interface WorkspacePlayer {
	id: string;
	name: string;
	side: WorkspaceSide;
	position?: DraftPosition;
	ggd2lPlayerId?: string;
	openDotaAccountId?: number;
	note?: string;
}

export interface WorkspaceTeam {
	id?: string;
	name?: string;
	url?: string;
}

export interface WorkspaceSeries {
	id?: string;
	url?: string;
	label?: string;
	scheduledAt?: string;
	status?: SeriesStatus;
}

/**
 * One entry in a player's ordered hero pool.
 *
 * Exclusions use the same record with `excluded: true`; the entry stays stored
 * (with its note) but never appears in resolved preferences.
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
	ourTeam?: WorkspaceTeam;
	opponentTeam?: WorkspaceTeam;
	nextSeries?: WorkspaceSeries;
	players: WorkspacePlayer[];
	preferences: PickPreference[];
	counterRules: CounterRule[];
	counterOverrides: CounterOverride[];
}
