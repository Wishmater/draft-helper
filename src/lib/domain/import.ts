/**
 * Normalized one-profile GGD2L import payload.
 *
 * This is a browser-safe shape: it contains only normalized provider data and
 * warnings, never raw HTML or server cache details. The browser workspace stores
 * the roster, identities, context, and series references; durable match history
 * is written separately to PGlite/Neon by the league sync endpoint.
 */

import type { DraftPosition, SeriesRef, TeamRef } from './types';

export type Ggd2lImportStage =
	'player' | 'team' | 'next-series' | 'opponent' | 'rosters' | 'source-ids' | 'history';

export type Ggd2lImportStageStatus = 'ok' | 'partial' | 'missing';

export interface Ggd2lImportStageResult {
	stage: Ggd2lImportStage;
	status: Ggd2lImportStageStatus;
	message: string;
}

export interface Ggd2lImportWarning {
	stage: Ggd2lImportStage;
	code: string;
	message: string;
}

export interface Ggd2lImportPlayer {
	sourceId: string;
	name?: string;
	openDotaAccountId?: number;
	position?: DraftPosition;
	history: SeriesRef[];
}

export interface Ggd2lImportRoster {
	team: TeamRef;
	history: SeriesRef[];
	players: Ggd2lImportPlayer[];
}

export interface Ggd2lImportContext {
	sourceId: string;
	name?: string;
	url?: string;
}

export interface Ggd2lImportResult {
	input: string;
	playerId: string;
	profileUrl: string;
	player: Ggd2lImportPlayer;
	context: Ggd2lImportContext;
	ourTeam?: TeamRef;
	opponentTeam?: TeamRef;
	nextSeries?: SeriesRef;
	ourRoster?: Ggd2lImportRoster;
	opponentRoster?: Ggd2lImportRoster;
	warnings: Ggd2lImportWarning[];
	stages: Ggd2lImportStageResult[];
	fetchedAt: string;
	stale: boolean;
	/** Provider calls served from upstream. */
	requests: number;
	/** Provider calls served from a fresh cache row. */
	cacheHits: number;
	/** Provider calls that fell back to a stale cache row. */
	staleHits: number;
	requestLimit: number;
}
