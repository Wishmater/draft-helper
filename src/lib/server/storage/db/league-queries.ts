/**
 * Narrow durable league-history queries for Task 7 and Issue #11.
 *
 * The API deliberately returns provenance (context, series, teams, source
 * warning list, recency/sample metadata) rather than only ranked numbers.
 * Wins/losses are evidence; they are never interpreted as draft causation.
 */

import { and, asc, desc, eq, inArray, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type {
	LeagueContextRef,
	LeagueDraftAction,
	LeagueHeadToHead,
	LeagueHeadToHeadMatch,
	LeagueMatchDetails,
	LeagueMatchSummary,
	LeagueParticipant,
	LeaguePlayerHistory,
	LeaguePlayerMatchSummary,
	LeagueSample,
	LeagueSeriesRef,
	LeagueTeamDraftHistory,
	LeagueTeamDraftMatch,
	LeagueTeamHistory,
	LeagueTeamMatchSummary,
	LeagueTeamRef
} from '../../../domain/league';
import type { DraftPosition, SeriesStatus } from '../../../domain/types';
import type { ProviderDatabase } from './cache-store';
import {
	leagueContexts,
	leagueDraftActions,
	leagueMatchPlayers,
	leagueMatches,
	leaguePlayers,
	leagueSeries,
	leagueTeams,
	type LeagueMatchPlayerRow,
	type LeaguePlayerRow,
	type LeagueTeamRow
} from './schema';

const radiantTeams = alias(leagueTeams, 'radiant_team');
const direTeams = alias(leagueTeams, 'dire_team');
const actionTeams = alias(leagueTeams, 'action_team');
const participantTeams = alias(leagueTeams, 'participant_team');

type TeamTable =
	| typeof leagueTeams
	| typeof radiantTeams
	| typeof direTeams
	| typeof actionTeams
	| typeof participantTeams;

interface TeamRefRow {
	id: number | null;
	sourceId: string | null;
	name: string | null;
	url: string | null;
}

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

export interface TeamHistoryQuery {
	contextSourceId: string;
	teamSourceId: string;
	limit?: number;
}

export interface PlayerHistoryQuery {
	openDotaAccountId: number;
	contextSourceId?: string;
	limit?: number;
}

export interface HeadToHeadQuery {
	contextSourceId?: string;
	teamASourceId: string;
	teamBSourceId: string;
	limit?: number;
}

export interface MatchDetailsQuery {
	contextSourceId: string;
	sourceId: string;
}

export async function getTeamLeagueHistory(
	db: ProviderDatabase,
	query: TeamHistoryQuery
): Promise<LeagueTeamHistory | null> {
	const context = await findContext(db, query.contextSourceId);
	if (!context) return null;
	const team = await findTeam(db, context.id, query.teamSourceId);
	if (!team) return null;

	const rows = await matchSelect(db)
		.where(
			and(
				eq(leagueMatches.childrenComplete, true),
				or(eq(leagueMatches.radiantTeamId, team.id), eq(leagueMatches.direTeamId, team.id))
			)
		)
		.orderBy(desc(leagueMatches.startTime), desc(leagueMatches.id));

	const summary = rows.map((row) => {
		const base = toMatchSummary(row);
		const side = row.match.radiantTeamId === team.id ? 'radiant' : 'dire';
		const won = side === 'radiant' ? row.match.radiantWin : !row.match.radiantWin;
		const opponent = side === 'radiant' ? base.direTeam : base.radiantTeam;

		return {
			...base,
			side,
			won,
			team: toKnownTeamRef(team),
			...(opponent ? { opponent } : {})
		} satisfies LeagueTeamMatchSummary;
	});

	return {
		context: toContextRef(context),
		team: toKnownTeamRef(team),
		sample: sampleFrom(summary),
		matches: summary.slice(0, normalizeLimit(query.limit))
	};
}

/**
 * Current-team history plus ordered draft actions.
 *
 * `headToHead` marks matches against the supplied opponent team identity so
 * Task 07 can weight previous head-to-head actions above other same-context
 * samples without loading every match in the database.
 */
export async function getTeamLeagueDraftHistory(
	db: ProviderDatabase,
	query: TeamHistoryQuery & { opponentTeamSourceId?: string }
): Promise<LeagueTeamDraftHistory | null> {
	const history = await getTeamLeagueHistory(db, query);
	if (!history) return null;

	const actions = await loadActions(
		db,
		history.matches.map((match) => match.id)
	);

	return {
		...history,
		matches: history.matches.map((match) => {
			const headToHead =
				query.opponentTeamSourceId !== undefined &&
				match.opponent?.sourceId === query.opponentTeamSourceId;
			return {
				...match,
				headToHead,
				actions: actions.get(match.id) ?? []
			} satisfies LeagueTeamDraftMatch;
		})
	};
}

export async function getPlayerLeagueHistory(
	db: ProviderDatabase,
	query: PlayerHistoryQuery
): Promise<LeaguePlayerHistory> {
	const context = query.contextSourceId ? await findContext(db, query.contextSourceId) : undefined;

	const rows = await db
		.select({
			player: leagueMatchPlayers,
			match: leagueMatches,
			context: {
				id: leagueContexts.id,
				sourceId: leagueContexts.sourceId,
				name: leagueContexts.name,
				url: leagueContexts.url
			},
			series: {
				id: leagueSeries.id,
				sourceId: leagueSeries.sourceId,
				label: leagueSeries.label,
				url: leagueSeries.url,
				status: leagueSeries.status
			},
			radiantTeam: teamSelection(radiantTeams),
			direTeam: teamSelection(direTeams)
		})
		.from(leagueMatchPlayers)
		.innerJoin(leagueMatches, eq(leagueMatches.id, leagueMatchPlayers.matchId))
		.innerJoin(leagueContexts, eq(leagueContexts.id, leagueMatches.contextId))
		.leftJoin(leagueSeries, eq(leagueSeries.id, leagueMatches.seriesId))
		.leftJoin(radiantTeams, eq(radiantTeams.id, leagueMatches.radiantTeamId))
		.leftJoin(direTeams, eq(direTeams.id, leagueMatches.direTeamId))
		.where(
			and(
				eq(leagueMatches.childrenComplete, true),
				eq(leagueMatchPlayers.openDotaAccountId, query.openDotaAccountId),
				...(context ? [eq(leagueMatches.contextId, context.id)] : [])
			)
		)
		.orderBy(desc(leagueMatches.startTime), desc(leagueMatches.id));

	const player = await findPlayerByAccount(db, query.openDotaAccountId);
	const heroes = new Map<number, { games: number; wins: number; lastPlayedAt?: string }>();
	const contexts = new Set<number>();
	const teams = new Set<number>();
	let firstPlayedAt: string | undefined;
	let lastPlayedAt: string | undefined;

	for (const row of rows) {
		const playedAt = row.match.startTime?.toISOString();
		const hero = heroes.get(row.player.heroId) ?? { games: 0, wins: 0 };
		hero.games += 1;
		if (row.player.isWin) hero.wins += 1;
		if (playedAt && (!hero.lastPlayedAt || playedAt > hero.lastPlayedAt)) {
			hero.lastPlayedAt = playedAt;
		}
		heroes.set(row.player.heroId, hero);

		contexts.add(row.context.id);
		if (row.player.teamId !== null) teams.add(row.player.teamId);

		if (playedAt) {
			if (!firstPlayedAt || playedAt < firstPlayedAt) firstPlayedAt = playedAt;
			if (!lastPlayedAt || playedAt > lastPlayedAt) lastPlayedAt = playedAt;
		}
	}

	const matches = rows.slice(0, normalizeLimit(query.limit)).map((row) => {
		const base = toMatchSummary(row);
		const side = row.player.side;
		const opponent = side === 'radiant' ? base.direTeam : base.radiantTeam;
		const team = side === 'radiant' ? base.radiantTeam : base.direTeam;

		return {
			...base,
			heroId: row.player.heroId,
			side,
			won: row.player.isWin,
			...(row.player.laneRole !== null ? { laneRole: row.player.laneRole } : {}),
			...(toPosition(row.player.position) !== undefined
				? { position: toPosition(row.player.position) }
				: {}),
			...(team ? { team } : {}),
			...(opponent ? { opponent } : {})
		} satisfies LeaguePlayerMatchSummary;
	});

	const wins = rows.filter((row) => row.player.isWin).length;

	return {
		openDotaAccountId: query.openDotaAccountId,
		...(player
			? { player: { id: player.id, ...(player.displayName ? { name: player.displayName } : {}) } }
			: {}),
		sample: {
			matches: rows.length,
			wins,
			losses: rows.length - wins,
			...(firstPlayedAt ? { firstPlayedAt } : {}),
			...(lastPlayedAt ? { lastPlayedAt } : {}),
			contexts: contexts.size,
			teams: teams.size
		},
		heroes: [...heroes.entries()]
			.map(([heroId, stat]) => ({
				heroId,
				games: stat.games,
				wins: stat.wins,
				...(stat.lastPlayedAt ? { lastPlayedAt: stat.lastPlayedAt } : {})
			}))
			.sort((a, b) => b.games - a.games || b.wins - a.wins || a.heroId - b.heroId),
		matches
	};
}

export async function getHeadToHeadHistory(
	db: ProviderDatabase,
	query: HeadToHeadQuery
): Promise<LeagueHeadToHead | null> {
	const context = query.contextSourceId ? await findContext(db, query.contextSourceId) : undefined;
	if (query.contextSourceId && !context) return null;

	const teamARows = await findTeamsBySource(db, query.teamASourceId, context?.id);
	const teamBRows = await findTeamsBySource(db, query.teamBSourceId, context?.id);
	if (teamARows.length === 0 || teamBRows.length === 0) return null;

	const teamAIds = teamARows.map((team) => team.id);
	const teamBIds = teamBRows.map((team) => team.id);
	const rows = await matchSelect(db)
		.where(
			and(
				eq(leagueMatches.childrenComplete, true),
				or(
					and(
						inArray(leagueMatches.radiantTeamId, teamAIds),
						inArray(leagueMatches.direTeamId, teamBIds)
					),
					and(
						inArray(leagueMatches.radiantTeamId, teamBIds),
						inArray(leagueMatches.direTeamId, teamAIds)
					)
				)
			)
		)
		.orderBy(desc(leagueMatches.startTime), desc(leagueMatches.id));

	const matchIds = rows.slice(0, normalizeLimit(query.limit)).map((row) => row.match.id);
	const actions = await loadActions(db, matchIds);
	const teamAIdSet = new Set(teamAIds);
	let teamAWins = 0;
	let teamBWins = 0;
	for (const row of rows) {
		const teamAIsRadiant =
			row.match.radiantTeamId !== null && teamAIdSet.has(row.match.radiantTeamId);
		const teamAWon = teamAIsRadiant ? row.match.radiantWin : !row.match.radiantWin;
		if (teamAWon) teamAWins += 1;
		else teamBWins += 1;
	}

	const matches = rows.slice(0, normalizeLimit(query.limit)).map((row) => {
		const base = toMatchSummary(row);
		const teamAIsRadiant =
			row.match.radiantTeamId !== null && teamAIdSet.has(row.match.radiantTeamId);

		return {
			...base,
			teamASide: teamAIsRadiant ? 'radiant' : 'dire',
			actions: actions.get(row.match.id) ?? []
		} satisfies LeagueHeadToHeadMatch;
	});

	const teamA = teamARows[0];
	const teamB = teamBRows[0];
	if (!teamA || !teamB) return null;

	const headToHeadSample = sampleFrom(
		rows.map((row) => {
			const teamAIsRadiant =
				row.match.radiantTeamId !== null && teamAIdSet.has(row.match.radiantTeamId);
			return {
				...(row.match.startTime ? { startTime: row.match.startTime.toISOString() } : {}),
				won: teamAIsRadiant ? row.match.radiantWin : !row.match.radiantWin
			};
		})
	);

	return {
		teamA: toKnownTeamRef(teamA),
		teamB: toKnownTeamRef(teamB),
		sample: {
			...headToHeadSample,
			teamAWins,
			teamBWins
		},
		matches
	};
}

export async function getLeagueMatchDetails(
	db: ProviderDatabase,
	query: MatchDetailsQuery
): Promise<LeagueMatchDetails | null> {
	const context = await findContext(db, query.contextSourceId);
	if (!context) return null;

	const [row] = await matchSelect(db)
		.where(
			and(
				eq(leagueMatches.contextId, context.id),
				eq(leagueMatches.source, 'opendota'),
				eq(leagueMatches.sourceId, query.sourceId)
			)
		)
		.limit(1);
	if (!row) return null;

	const participants = await db
		.select({
			player: leagueMatchPlayers,
			team: teamSelection(participantTeams)
		})
		.from(leagueMatchPlayers)
		.leftJoin(participantTeams, eq(participantTeams.id, leagueMatchPlayers.teamId))
		.where(eq(leagueMatchPlayers.matchId, row.match.id))
		.orderBy(asc(leagueMatchPlayers.playerSlot));

	const actions = await loadActions(db, [row.match.id]);

	return {
		...toMatchSummary(row),
		...(row.match.openDotaRadiantTeamId !== null
			? { openDotaRadiantTeamId: row.match.openDotaRadiantTeamId }
			: {}),
		...(row.match.openDotaDireTeamId !== null
			? { openDotaDireTeamId: row.match.openDotaDireTeamId }
			: {}),
		participants: participants.map((entry) => toParticipant(entry.player, entry.team)),
		actions: actions.get(row.match.id) ?? []
	};
}

/**
 * OpenDota match ids whose games are already stored as league history for a
 * player. Pass these to the pub-history normalizer so a league game cannot be
 * counted once as league evidence and again as a pub game.
 */
export async function getKnownLeagueMatchIds(
	db: ProviderDatabase,
	openDotaAccountId: number
): Promise<number[]> {
	const rows = await db
		.selectDistinct({ sourceId: leagueMatches.sourceId })
		.from(leagueMatchPlayers)
		.innerJoin(leagueMatches, eq(leagueMatches.id, leagueMatchPlayers.matchId))
		.where(
			and(
				eq(leagueMatchPlayers.openDotaAccountId, openDotaAccountId),
				eq(leagueMatches.source, 'opendota')
			)
		);

	return rows
		.map((row) => Number(row.sourceId))
		.filter((id) => Number.isSafeInteger(id) && id > 0)
		.sort((a, b) => a - b);
}

function matchSelect(db: ProviderDatabase) {
	return db
		.select({
			match: leagueMatches,
			context: {
				id: leagueContexts.id,
				sourceId: leagueContexts.sourceId,
				name: leagueContexts.name,
				url: leagueContexts.url
			},
			series: {
				id: leagueSeries.id,
				sourceId: leagueSeries.sourceId,
				label: leagueSeries.label,
				url: leagueSeries.url,
				status: leagueSeries.status
			},
			radiantTeam: teamSelection(radiantTeams),
			direTeam: teamSelection(direTeams)
		})
		.from(leagueMatches)
		.innerJoin(leagueContexts, eq(leagueContexts.id, leagueMatches.contextId))
		.leftJoin(leagueSeries, eq(leagueSeries.id, leagueMatches.seriesId))
		.leftJoin(radiantTeams, eq(radiantTeams.id, leagueMatches.radiantTeamId))
		.leftJoin(direTeams, eq(direTeams.id, leagueMatches.direTeamId));
}

function teamSelection(table: TeamTable) {
	return {
		id: table.id,
		sourceId: table.sourceId,
		name: table.name,
		url: table.url
	};
}

type MatchJoinRow = Awaited<ReturnType<typeof matchSelect>>[number];

function toMatchSummary(row: MatchJoinRow): LeagueMatchSummary {
	return {
		id: row.match.id,
		sourceId: row.match.sourceId,
		url: row.match.url ?? '',
		...(row.match.startTime ? { startTime: row.match.startTime.toISOString() } : {}),
		...(row.match.durationSeconds !== null ? { durationSeconds: row.match.durationSeconds } : {}),
		radiantWin: row.match.radiantWin,
		...(row.match.radiantScore !== null ? { radiantScore: row.match.radiantScore } : {}),
		...(row.match.direScore !== null ? { direScore: row.match.direScore } : {}),
		...(toTeamRef(row.radiantTeam) ? { radiantTeam: toTeamRef(row.radiantTeam) } : {}),
		...(toTeamRef(row.direTeam) ? { direTeam: toTeamRef(row.direTeam) } : {}),
		warnings: row.match.warnings,
		complete: row.match.childrenComplete,
		importedAt: row.match.importedAt.toISOString(),
		context: toContextRef(row.context),
		...(toSeriesRef(row.series) ? { series: toSeriesRef(row.series) } : {})
	};
}

function toParticipant(player: LeagueMatchPlayerRow, team: TeamRefRow | null): LeagueParticipant {
	const position = toPosition(player.position);
	return {
		...(player.playerId !== null ? { playerId: player.playerId } : {}),
		...(player.openDotaAccountId !== null ? { openDotaAccountId: player.openDotaAccountId } : {}),
		...(player.playerName ? { name: player.playerName } : {}),
		playerSlot: player.playerSlot,
		heroId: player.heroId,
		side: player.side,
		isWin: player.isWin,
		...(player.laneRole !== null ? { laneRole: player.laneRole } : {}),
		...(position !== undefined ? { position } : {}),
		...(toTeamRef(team) ? { team: toTeamRef(team) } : {})
	};
}

async function loadActions(
	db: ProviderDatabase,
	matchIds: readonly number[]
): Promise<Map<number, LeagueDraftAction[]>> {
	const grouped = new Map<number, LeagueDraftAction[]>();
	if (matchIds.length === 0) return grouped;

	const rows = await db
		.select({
			action: leagueDraftActions,
			team: teamSelection(actionTeams)
		})
		.from(leagueDraftActions)
		.leftJoin(actionTeams, eq(actionTeams.id, leagueDraftActions.teamId))
		.where(inArray(leagueDraftActions.matchId, [...matchIds]))
		.orderBy(asc(leagueDraftActions.actionOrder));

	for (const row of rows) {
		const list = grouped.get(row.action.matchId) ?? [];
		list.push({
			order: row.action.actionOrder,
			isPick: row.action.isPick,
			heroId: row.action.heroId,
			side: row.action.side,
			...(toTeamRef(row.team) ? { team: toTeamRef(row.team) } : {})
		});
		grouped.set(row.action.matchId, list);
	}

	return grouped;
}

async function findContext(
	db: ProviderDatabase,
	sourceId: string
): Promise<{ id: number; sourceId: string; name: string | null; url: string | null } | null> {
	const [row] = await db
		.select({
			id: leagueContexts.id,
			sourceId: leagueContexts.sourceId,
			name: leagueContexts.name,
			url: leagueContexts.url
		})
		.from(leagueContexts)
		.where(and(eq(leagueContexts.source, 'ggd2l'), eq(leagueContexts.sourceId, sourceId)))
		.limit(1);
	return row ?? null;
}

async function findTeam(db: ProviderDatabase, contextId: number, sourceId: string) {
	const [row] = await db
		.select()
		.from(leagueTeams)
		.where(
			and(
				eq(leagueTeams.contextId, contextId),
				eq(leagueTeams.source, 'ggd2l'),
				eq(leagueTeams.sourceId, sourceId)
			)
		)
		.limit(1);
	return row ?? null;
}

async function findTeamsBySource(db: ProviderDatabase, sourceId: string, contextId?: number) {
	return db
		.select()
		.from(leagueTeams)
		.where(
			and(
				eq(leagueTeams.source, 'ggd2l'),
				eq(leagueTeams.sourceId, sourceId),
				...(contextId !== undefined ? [eq(leagueTeams.contextId, contextId)] : [])
			)
		);
}

async function findPlayerByAccount(
	db: ProviderDatabase,
	accountId: number
): Promise<LeaguePlayerRow | null> {
	const [row] = await db
		.select()
		.from(leaguePlayers)
		.where(eq(leaguePlayers.openDotaAccountId, accountId))
		.limit(1);
	return row ?? null;
}

function toContextRef(context: {
	id: number;
	sourceId: string;
	name: string | null;
	url: string | null;
}): LeagueContextRef {
	return {
		id: context.id,
		sourceId: context.sourceId,
		...(context.name ? { name: context.name } : {}),
		...(context.url ? { url: context.url } : {})
	};
}

function toKnownTeamRef(team: LeagueTeamRow): LeagueTeamRef {
	return {
		id: team.id,
		sourceId: team.sourceId,
		...(team.name ? { name: team.name } : {}),
		...(team.url ? { url: team.url } : {})
	};
}

function toTeamRef(team: TeamRefRow | null | undefined): LeagueTeamRef | undefined {
	if (!team || team.id === null) return undefined;
	return {
		id: team.id,
		...(team.sourceId ? { sourceId: team.sourceId } : {}),
		...(team.name ? { name: team.name } : {}),
		...(team.url ? { url: team.url } : {})
	};
}

function toSeriesRef(
	series: {
		id: number | null;
		sourceId: string | null;
		label: string | null;
		url: string | null;
		status: string | null;
	} | null
): LeagueSeriesRef | undefined {
	if (!series || series.id === null || !series.sourceId) return undefined;
	return {
		id: series.id,
		sourceId: series.sourceId,
		...(series.label ? { label: series.label } : {}),
		...(series.url ? { url: series.url } : {}),
		...(toSeriesStatus(series.status) ? { status: toSeriesStatus(series.status) } : {})
	};
}

function toSeriesStatus(value: string | null): SeriesStatus | undefined {
	if (value === 'upcoming' || value === 'completed' || value === 'live' || value === 'unknown') {
		return value;
	}
	return undefined;
}

function toPosition(value: number | null): DraftPosition | undefined {
	return value === 1 || value === 2 || value === 3 || value === 4 || value === 5
		? value
		: undefined;
}

function sampleFrom(rows: ReadonlyArray<{ startTime?: string; won: boolean }>): LeagueSample {
	let firstPlayedAt: string | undefined;
	let lastPlayedAt: string | undefined;
	let wins = 0;
	for (const row of rows) {
		if (row.won) wins += 1;
		if (!row.startTime) continue;
		if (!firstPlayedAt || row.startTime < firstPlayedAt) firstPlayedAt = row.startTime;
		if (!lastPlayedAt || row.startTime > lastPlayedAt) lastPlayedAt = row.startTime;
	}

	return {
		matches: rows.length,
		wins,
		losses: rows.length - wins,
		...(firstPlayedAt ? { firstPlayedAt } : {}),
		...(lastPlayedAt ? { lastPlayedAt } : {})
	};
}

function normalizeLimit(limit: number | undefined): number {
	if (limit === undefined || !Number.isInteger(limit) || limit < 1) return DEFAULT_LIMIT;
	return Math.min(limit, MAX_LIMIT);
}
