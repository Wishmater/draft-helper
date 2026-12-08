/**
 * Server-side evidence collection for Task 07.
 *
 * The browser sends only ids already present in its workspace. This module
 * reads durable league history for the supplied competition/team, loads each
 * player's league history across teams, and then asks the existing OpenDota
 * provider for recent pub history. Durable league ids are passed into the pub
 * normalizer so a stored league game is never counted again as a pub game.
 *
 * Every provider/database failure becomes a warning and an empty slice for that
 * player; the manual report is built independently and is never erased.
 */

import type {
	LeaguePlayerHistory,
	LeaguePlayerMatchSummary,
	LeagueTeamDraftHistory
} from '../../domain/league';
import type { DraftPosition } from '../../domain/types';
import type {
	EvidenceHeroBaseline,
	EvidenceHeroSample,
	EvidenceMatchupData,
	EvidenceMatchupRow,
	EvidencePlayer,
	EvidenceRequest,
	EvidenceRequestPlayer,
	EvidenceTeamHero,
	EvidenceTeamRelation,
	ReportEvidence
} from '../../recommendations/evidence';
import type { PlayerHeroHistoryResult } from '../providers/opendota/history';
import type { OpenDotaProvider } from '../providers/opendota/provider';
import type { ProviderDatabase } from '../storage/db/cache-store';
import {
	getKnownLeagueMatchIds,
	getPlayerLeagueHistory,
	getTeamLeagueDraftHistory
} from '../storage/db/league-queries';

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_PLAYERS = 20;
/**
 * Matchup tables are heavier than the rest of the evidence response, so a
 * larger manual pool is clamped instead of rejecting its danger/pub evidence.
 */
const MAX_MATCHUP_HEROES = 25;

export class EvidenceInputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'EvidenceInputError';
	}
}

export interface EvidenceBuildOptions {
	db: ProviderDatabase;
	openDota: OpenDotaProvider;
	now?: () => Date;
}

export function validateEvidenceRequest(value: unknown): EvidenceRequest {
	if (!isRecord(value)) {
		throw new EvidenceInputError('Send a JSON object with report evidence ids.');
	}

	const contextSourceId = optionalId(value.contextSourceId, 'contextSourceId');
	const ownTeamSourceId = optionalId(value.ownTeamSourceId, 'ownTeamSourceId');
	const opponentTeamSourceId = optionalId(value.opponentTeamSourceId, 'opponentTeamSourceId');
	const contextName = optionalText(value.contextName, 'contextName');
	const opponentTeamName = optionalText(value.opponentTeamName, 'opponentTeamName');
	const plannedHeroIds = optionalHeroIds(value.plannedHeroIds);

	if (!Array.isArray(value.players)) {
		throw new EvidenceInputError('The players field must be an array.');
	}
	if (value.players.length > MAX_PLAYERS) {
		throw new EvidenceInputError(`At most ${MAX_PLAYERS} players can be requested at once.`);
	}

	const players: EvidenceRequestPlayer[] = [];
	for (const raw of value.players) {
		if (!isRecord(raw)) {
			throw new EvidenceInputError('Each player must be an object.');
		}

		const playerId = optionalText(raw.playerId, 'playerId');
		if (!playerId) {
			throw new EvidenceInputError('Each player needs a playerId.');
		}
		if (raw.side !== 'us' && raw.side !== 'opponent') {
			throw new EvidenceInputError('Each player side must be "us" or "opponent".');
		}
		const side = raw.side;
		const name = optionalText(raw.name, 'name') ?? 'Player';
		const teamSourceId = optionalId(raw.teamSourceId, 'teamSourceId');
		const position = optionalPosition(raw.position);
		const openDotaAccountId = optionalPositiveInteger(raw.openDotaAccountId);

		players.push({
			playerId,
			side,
			name,
			...(position !== undefined ? { position } : {}),
			...(teamSourceId ? { teamSourceId } : {}),
			...(openDotaAccountId !== undefined ? { openDotaAccountId } : {})
		});
	}

	return {
		...(contextSourceId ? { contextSourceId } : {}),
		...(contextName ? { contextName } : {}),
		...(ownTeamSourceId ? { ownTeamSourceId } : {}),
		...(opponentTeamSourceId ? { opponentTeamSourceId } : {}),
		...(opponentTeamName ? { opponentTeamName } : {}),
		...(plannedHeroIds ? { plannedHeroIds } : {}),
		players
	};
}

export async function buildReportEvidence(
	input: EvidenceRequest,
	options: EvidenceBuildOptions
): Promise<ReportEvidence> {
	const now = options.now?.() ?? new Date();
	const warnings: string[] = [];
	let stale = false;

	let contextName = input.contextName;
	let opponentTeamName = input.opponentTeamName;
	let team: EvidenceTeamHero[] = [];

	if (input.contextSourceId && input.opponentTeamSourceId) {
		try {
			const history = await getTeamLeagueDraftHistory(options.db, {
				contextSourceId: input.contextSourceId,
				teamSourceId: input.opponentTeamSourceId,
				...(input.ownTeamSourceId ? { opponentTeamSourceId: input.ownTeamSourceId } : {})
			});
			if (history) {
				contextName ??= history.context.name;
				opponentTeamName ??= history.team.name;
				team = aggregateTeamActions(history);
			} else {
				warnings.push(
					'No durable league draft history was found for the current opponent team and competition.'
				);
			}
		} catch (error) {
			warnings.push(
				`Durable league team draft history could not be read (${describeError(error)}).`
			);
		}
	} else {
		warnings.push(
			'No GGD2L competition/team ids are available, so current-team draft actions cannot be loaded.'
		);
	}

	const leagueCache = new Map<number, LeaguePlayerHistory | Error>();
	const knownCache = new Map<number, number[] | Error>();
	const pubCache = new Map<number, PlayerHeroHistoryResult | Error>();

	const players: EvidencePlayer[] = [];
	for (const player of input.players) {
		const result = await loadPlayerEvidence(player, {
			input,
			options,
			leagueCache,
			knownCache,
			pubCache
		});
		if (result.stale) stale = true;
		players.push(result.player);
	}

	const matchups = await collectMatchupEvidence(input, team, players, options, now);
	if (matchups) {
		if (matchups.stale) stale = true;
		warnings.push(...matchups.warnings);
	}

	return {
		...(input.contextSourceId ? { contextSourceId: input.contextSourceId } : {}),
		...(contextName ? { contextName } : {}),
		...(input.opponentTeamSourceId ? { opponentTeamSourceId: input.opponentTeamSourceId } : {}),
		...(opponentTeamName ? { opponentTeamName } : {}),
		team,
		players,
		...(matchups ? { matchups } : {}),
		fetchedAt: now.toISOString(),
		stale,
		warnings
	};
}

/**
 * Fetches matchup tables for active planned heroes only, then filters each
 * table to heroes the opponent has actually appeared on in the supplied
 * evidence. The shared hero-stat table supplies the general-strength baseline,
 * so a weak planned hero is not treated as countered by every opponent.
 *
 * A baseline failure skips matchup fetching entirely: without it every row
 * would be one-sided noise. A single matchup failure keeps the other planned
 * heroes and adds a warning. The manual report is built separately.
 */
async function collectMatchupEvidence(
	input: EvidenceRequest,
	team: readonly EvidenceTeamHero[],
	players: readonly EvidencePlayer[],
	options: EvidenceBuildOptions,
	now: Date
): Promise<EvidenceMatchupData | undefined> {
	if (input.plannedHeroIds === undefined) return undefined;

	const warnings: string[] = [];
	const allPlannedHeroIds = [...new Set(input.plannedHeroIds)].sort((a, b) => a - b);
	const plannedHeroIds = allPlannedHeroIds.slice(0, MAX_MATCHUP_HEROES);
	if (allPlannedHeroIds.length > plannedHeroIds.length) {
		warnings.push(
			`Only the first ${MAX_MATCHUP_HEROES} distinct planned heroes were used for matchup fetching; ${allPlannedHeroIds.length - plannedHeroIds.length} additional id(s) were skipped. Other evidence is unchanged.`
		);
	}
	const candidateHeroIds = new Set<number>();
	for (const sample of team) candidateHeroIds.add(sample.heroId);
	for (const player of players) {
		if (player.side !== 'opponent') continue;
		for (const sample of player.league) candidateHeroIds.add(sample.heroId);
		for (const sample of player.pub) candidateHeroIds.add(sample.heroId);
	}

	if (plannedHeroIds.length === 0) {
		warnings.push('No active planned hero ids were supplied, so matchup data was not fetched.');
		return { rows: [], baselines: [], fetchedAt: now.toISOString(), stale: false, warnings };
	}
	if (candidateHeroIds.size === 0) {
		warnings.push(
			'No opponent team/player hero evidence is available, so matchup rows were not requested.'
		);
		return { rows: [], baselines: [], fetchedAt: now.toISOString(), stale: false, warnings };
	}

	let baselines: EvidenceHeroBaseline[];
	let statsStale: boolean;
	const fetchedAtValues: string[] = [];
	try {
		const stats = await options.openDota.getHeroStats();
		statsStale = stats.stale;
		fetchedAtValues.push(stats.fetchedAt);
		baselines = stats.heroes.map((hero) => ({
			heroId: hero.heroId,
			games: hero.games,
			wins: hero.wins
		}));
		if (stats.stale) {
			warnings.push('Hero-strength baselines came from a stale 24-hour cache row.');
		}
	} catch (error) {
		warnings.push(
			`Hero-strength baselines could not be loaded (${describeError(error)}); data-derived protect bans were skipped to avoid treating a weak hero as countered by everyone.`
		);
		return { rows: [], baselines: [], fetchedAt: now.toISOString(), stale: false, warnings };
	}

	const baselineIds = new Set(baselines.map((baseline) => baseline.heroId));
	const missingBaseline = plannedHeroIds.filter((heroId) => !baselineIds.has(heroId));
	if (missingBaseline.length > 0) {
		warnings.push(
			`No public hero-strength baseline was returned for planned hero id(s) ${missingBaseline.join(', ')}; their matchup rows cannot be adjusted.`
		);
	}

	const rows: EvidenceMatchupRow[] = [];
	let matchupStale = false;
	for (const plannedHeroId of plannedHeroIds) {
		let result: Awaited<ReturnType<OpenDotaProvider['getHeroMatchups']>>;
		try {
			result = await options.openDota.getHeroMatchups(plannedHeroId);
		} catch (error) {
			warnings.push(
				`Matchups for planned hero id ${plannedHeroId} could not be loaded (${describeError(error)}); other evidence is unchanged.`
			);
			continue;
		}

		fetchedAtValues.push(result.fetchedAt);
		if (result.stale) {
			matchupStale = true;
			warnings.push(
				`Matchups for planned hero id ${plannedHeroId} came from a stale 24-hour cache row.`
			);
		}
		if (result.skipped > 0) {
			warnings.push(
				`OpenDota skipped ${result.skipped} malformed matchup row(s) for planned hero id ${plannedHeroId}.`
			);
		}

		for (const matchup of result.matchups) {
			if (matchup.enemyHeroId === plannedHeroId) continue;
			if (!candidateHeroIds.has(matchup.enemyHeroId)) continue;
			rows.push({
				plannedHeroId,
				enemyHeroId: matchup.enemyHeroId,
				games: matchup.games,
				wins: matchup.wins
			});
		}
	}

	const missingEnemyBaseline = [...new Set(rows.map((row) => row.enemyHeroId))].filter(
		(heroId) => !baselineIds.has(heroId)
	);
	if (missingEnemyBaseline.length > 0) {
		warnings.push(
			`No public hero-strength baseline was returned for enemy hero id(s) ${missingEnemyBaseline.join(', ')}; those matchup rows were skipped by the protect scorer.`
		);
	}

	const usedBaselineIds = new Set<number>([...plannedHeroIds, ...candidateHeroIds]);
	const relevantBaselines = baselines.filter((baseline) => usedBaselineIds.has(baseline.heroId));

	return {
		rows,
		baselines: relevantBaselines,
		fetchedAt: earliestFetchedAt(fetchedAtValues, now),
		stale: statsStale || matchupStale,
		warnings
	};
}

/**
 * The matchup block is a view over cached provider rows, not a new fetch. Its
 * timestamp is therefore the earliest underlying fetch, so repeating a report
 * against a fresh cache returns the same value instead of falsely refreshing it.
 */
function earliestFetchedAt(values: readonly string[], fallback: Date): string {
	let earliest: number | undefined;
	for (const value of values) {
		const parsed = Date.parse(value);
		if (Number.isNaN(parsed)) continue;
		if (earliest === undefined || parsed < earliest) earliest = parsed;
	}
	return earliest === undefined ? fallback.toISOString() : new Date(earliest).toISOString();
}

interface PlayerLoadContext {
	input: EvidenceRequest;
	options: EvidenceBuildOptions;
	leagueCache: Map<number, LeaguePlayerHistory | Error>;
	knownCache: Map<number, number[] | Error>;
	pubCache: Map<number, PlayerHeroHistoryResult | Error>;
}

async function loadPlayerEvidence(
	player: EvidenceRequestPlayer,
	context: PlayerLoadContext
): Promise<{ player: EvidencePlayer; stale: boolean }> {
	const warnings: string[] = [];
	const result: EvidencePlayer = {
		playerId: player.playerId,
		side: player.side,
		name: player.name,
		...(player.position !== undefined ? { position: player.position } : {}),
		...(player.openDotaAccountId !== undefined
			? { openDotaAccountId: player.openDotaAccountId }
			: {}),
		league: [],
		pub: [],
		warnings
	};

	if (player.openDotaAccountId === undefined) {
		warnings.push('No OpenDota account id; only manual and team evidence are available.');
		return { player: result, stale: false };
	}

	const accountId = player.openDotaAccountId;
	const league = await cached(context.leagueCache, accountId, () =>
		getPlayerLeagueHistory(context.options.db, { openDotaAccountId: accountId })
	);
	if (league instanceof Error) {
		warnings.push(
			`Player league history could not be read (${describeError(league)}); pub history was skipped to avoid double counting.`
		);
		return { player: result, stale: false };
	}

	result.league = aggregatePlayerLeague(league.matches, player, context.input.contextSourceId);
	if (!player.teamSourceId && league.matches.length > 0) {
		warnings.push(
			'No provider team id for this membership; the current-team relation is unconfirmed, so league evidence is treated as earlier-team evidence.'
		);
	}
	const teamName = latestTeamName(league.matches);
	if (teamName) result.teamName = teamName;

	const known = await cached(context.knownCache, accountId, () =>
		getKnownLeagueMatchIds(context.options.db, accountId)
	);
	if (known instanceof Error) {
		warnings.push(
			`Known league match ids could not be read (${describeError(known)}); pub history was skipped to avoid double counting.`
		);
		return { player: result, stale: false };
	}

	const pub = await cached(context.pubCache, accountId, () =>
		context.options.openDota.getPlayerHeroHistory(accountId, {
			knownLeagueMatchIds: known
		})
	);
	if (pub instanceof Error) {
		warnings.push(
			`Recent pub history could not be loaded (${describeError(pub)}); usable league evidence is still shown.`
		);
		return { player: result, stale: false };
	}

	result.pub = pub.pub.map((stat) => ({
		heroId: stat.heroId,
		scope: 'pub',
		teamRelation: 'pub',
		games: stat.games,
		wins: stat.wins,
		positionGames: 0,
		...(stat.lastPlayedAt ? { lastPlayedAt: stat.lastPlayedAt } : {})
	}));

	if (pub.stale) {
		const fetched = Date.parse(pub.fetchedAt);
		const age = Number.isNaN(fetched) ? '' : ` from ${new Date(fetched).toISOString()}`;
		warnings.push(`Pub history came from a stale cache row${age}.`);
	}
	if (pub.totals.skipped > 0) {
		warnings.push(`OpenDota skipped ${pub.totals.skipped} malformed match row(s).`);
	}
	const omittedLeague = Math.max(0, pub.totals.league - pub.totals.knownLeague);
	if (omittedLeague > 0) {
		warnings.push(
			`OpenDota returned ${omittedLeague} league/custom game(s) that were omitted from pub evidence; import the matching league series to use them.`
		);
	}
	if (pub.pub.length === 0) {
		warnings.push('No recent public pub games were available for this account.');
	}

	return { player: result, stale: pub.stale };
}

function aggregatePlayerLeague(
	matches: readonly LeaguePlayerMatchSummary[],
	player: EvidenceRequestPlayer,
	contextSourceId: string | undefined
): EvidenceHeroSample[] {
	const grouped = new Map<string, EvidenceHeroSample>();

	for (const match of matches) {
		const relation = relationFor(match, player, contextSourceId);
		const key = `${match.heroId}:${relation}`;
		const existing = grouped.get(key) ?? {
			heroId: match.heroId,
			scope: 'league' as const,
			teamRelation: relation,
			games: 0,
			wins: 0,
			positionGames: 0,
			...(match.team?.name ? { teamName: match.team.name } : {}),
			...(match.context.name ? { contextName: match.context.name } : {})
		};
		existing.games += 1;
		if (match.won) existing.wins += 1;
		if (
			player.position !== undefined &&
			match.position !== undefined &&
			match.position === player.position
		) {
			existing.positionGames += 1;
		}
		if (match.startTime && (!existing.lastPlayedAt || match.startTime > existing.lastPlayedAt)) {
			existing.lastPlayedAt = match.startTime;
		}
		grouped.set(key, existing);
	}

	return [...grouped.values()].sort(
		(a, b) =>
			relationRank(a.teamRelation) - relationRank(b.teamRelation) ||
			b.games - a.games ||
			a.heroId - b.heroId
	);
}

function relationFor(
	match: LeaguePlayerMatchSummary,
	player: EvidenceRequestPlayer,
	contextSourceId: string | undefined
): EvidenceTeamRelation {
	if (player.teamSourceId && match.team?.sourceId === player.teamSourceId) {
		return contextSourceId && match.context.sourceId === contextSourceId ? 'current' : 'same-team';
	}
	return 'earlier';
}

function relationRank(relation: EvidenceTeamRelation): number {
	return relation === 'current' ? 0 : relation === 'same-team' ? 1 : relation === 'earlier' ? 2 : 3;
}

function aggregateTeamActions(history: LeagueTeamDraftHistory): EvidenceTeamHero[] {
	const teamId = history.team.id;
	const games = history.matches.length;
	const headToHeadGames = history.matches.filter((match) => match.headToHead).length;
	const grouped = new Map<number, EvidenceTeamHero>();

	for (const match of history.matches) {
		const relevant = match.actions.filter((action) =>
			action.team?.id !== undefined ? action.team.id === teamId : action.side === match.side
		);
		for (const action of relevant) {
			const entry = grouped.get(action.heroId) ?? {
				heroId: action.heroId,
				games,
				picks: 0,
				bans: 0,
				headToHeadGames,
				headToHeadPicks: 0,
				headToHeadBans: 0
			};
			if (action.isPick) {
				entry.picks += 1;
				if (match.startTime && (!entry.lastPickAt || match.startTime > entry.lastPickAt)) {
					entry.lastPickAt = match.startTime;
				}
				if (match.headToHead) entry.headToHeadPicks += 1;
			} else {
				entry.bans += 1;
				if (match.startTime && (!entry.lastBanAt || match.startTime > entry.lastBanAt)) {
					entry.lastBanAt = match.startTime;
				}
				if (match.headToHead) entry.headToHeadBans += 1;
			}
			grouped.set(action.heroId, entry);
		}
	}

	return [...grouped.values()].sort((a, b) => a.heroId - b.heroId);
}

function latestTeamName(matches: readonly LeaguePlayerMatchSummary[]): string | undefined {
	return matches.find((match) => match.team?.name)?.team?.name;
}

async function cached<T>(
	cache: Map<number, T | Error>,
	key: number,
	load: () => Promise<T>
): Promise<T | Error> {
	const existing = cache.get(key);
	if (existing) return existing;

	try {
		const value = await load();
		cache.set(key, value);
		return value;
	} catch (error) {
		const wrapped = error instanceof Error ? error : new Error(String(error));
		cache.set(key, wrapped);
		return wrapped;
	}
}

function optionalId(value: unknown, field: string): string | undefined {
	if (value === undefined || value === null || value === '') return undefined;
	if (typeof value !== 'string' || !ID_PATTERN.test(value.trim())) {
		throw new EvidenceInputError(`${field} must be a short provider id.`);
	}
	return value.trim();
}

function optionalText(value: unknown, field: string): string | undefined {
	if (value === undefined || value === null || value === '') return undefined;
	if (typeof value !== 'string' || value.trim().length > 120) {
		throw new EvidenceInputError(`${field} must be a short text value.`);
	}
	return value.trim();
}

function optionalPosition(value: unknown): DraftPosition | undefined {
	if (value === undefined || value === null) return undefined;
	return value === 1 || value === 2 || value === 3 || value === 4 || value === 5
		? value
		: (() => {
				throw new EvidenceInputError('position must be an integer from 1 to 5.');
			})();
}

function optionalPositiveInteger(value: unknown): number | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
		throw new EvidenceInputError('openDotaAccountId must be a positive integer.');
	}
	return value;
}

function optionalHeroIds(value: unknown): number[] | undefined {
	if (value === undefined || value === null) return undefined;
	if (!Array.isArray(value)) {
		throw new EvidenceInputError('plannedHeroIds must be an array of hero ids.');
	}

	const ids: number[] = [];
	const seen = new Set<number>();
	for (const raw of value) {
		if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw <= 0) {
			throw new EvidenceInputError('Each planned hero id must be a positive integer.');
		}
		if (seen.has(raw)) continue;
		seen.add(raw);
		ids.push(raw);
	}

	return ids;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describeError(error: unknown): string {
	if (error instanceof Error && error.message) return error.message;
	return String(error);
}
