/**
 * Bounded server-side GGD2L league-history sync.
 *
 * Task 06A leaves normalized context/team/series links in the browser. This
 * module accepts those ids (or a single player id for server-side discovery)
 * and never reads browser storage. It walks a small number of public series
 * pages, fetches only their linked public OpenDota matches, and writes
 * idempotent durable records through the shared PGlite/Neon schema.
 */

import type {
	LeagueSyncRequest,
	LeagueSyncResult,
	LeagueSyncSeriesResult,
	LeagueTeamRef
} from '../../../domain/league';
import type { Match, MatchGame, Player, SeriesRef, Team } from '../../../domain/types';
import type { ProviderDatabase } from '../../storage/db/cache-store';
import {
	createLeagueRepository,
	type LeagueRepository,
	type LeagueTeamInput
} from '../../storage/db/league-repository';
import type { LeagueTeamRow } from '../../storage/db/schema';
import { isOpenDotaError } from '../opendota/errors';
import { getOpenDotaProvider, type OpenDotaProvider } from '../opendota/provider';
import type { OpenDotaMatchDetails } from '../opendota/types';
import { Ggd2lError } from './client';
import { getGgd2lProvider, type Ggd2lPageResult, type Ggd2lProvider } from './provider';

export const MAX_SYNC_SERIES = 10;
export const MAX_SYNC_SERIES_LIMIT = 20;
export const MAX_SYNC_GAMES = 20;

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const STATUSES = new Set(['upcoming', 'completed', 'live', 'unknown']);
const GGD2L_ORIGIN = 'https://us.ggd2l.com';

export class LeagueSyncInputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'LeagueSyncInputError';
	}
}

export interface LeagueSyncOptions {
	db: ProviderDatabase;
	ggd2l?: Ggd2lProvider;
	openDota?: OpenDotaProvider;
	now?: () => Date;
}

interface RequestCounts {
	ggd2l: { upstream: number; cache: number; stale: number };
	openDota: { upstream: number; cache: number; stale: number; skipped: number };
}

export async function syncGgd2lLeagueHistory(
	input: LeagueSyncRequest,
	options: LeagueSyncOptions
): Promise<LeagueSyncResult> {
	const now = options.now?.() ?? new Date();
	const ggd2l = options.ggd2l ?? (await getGgd2lProvider());
	const openDota = options.openDota ?? (await getOpenDotaProvider());
	const repository = createLeagueRepository(options.db);
	const requests: RequestCounts = {
		ggd2l: { upstream: 0, cache: 0, stale: 0 },
		openDota: { upstream: 0, cache: 0, stale: 0, skipped: 0 }
	};
	const warnings: string[] = [];
	const seriesResults: LeagueSyncSeriesResult[] = [];
	const prefetched = new Map<string, Ggd2lPageResult<Match>>();

	let contextInput = input.context;
	let teamInput = input.team;
	let seriesRefs: SeriesRef[] = (input.series ?? []).map((series) => ({
		id: series.id,
		url: seriesUrl(series.id),
		...(series.label ? { label: series.label } : {}),
		status: series.status ?? 'unknown'
	}));

	if (input.playerId) {
		const player = await fetchPlayer(ggd2l, input.playerId, requests);
		warnFromPage(warnings, 'player', player);

		contextInput ??= player.data.season
			? { sourceId: player.data.season.id, name: player.data.season.name }
			: undefined;
		teamInput ??= player.data.team
			? { sourceId: player.data.team.id, name: player.data.team.name }
			: undefined;

		if (seriesRefs.length === 0) {
			seriesRefs = player.data.matchHistory;
		}

		if (seriesRefs.length === 0 && player.data.team) {
			const team = await fetchTeam(ggd2l, player.data.team.id, requests);
			warnFromPage(warnings, 'team', team);
			contextInput ??= team.data.season
				? { sourceId: team.data.season.id, name: team.data.season.name }
				: undefined;
			seriesRefs = team.data.matchHistory;
		}
	}

	const maxSeries = clampInteger(input.maxSeries, 1, MAX_SYNC_SERIES_LIMIT, MAX_SYNC_SERIES);
	if (seriesRefs.length > maxSeries) {
		pushWarning(
			warnings,
			`Stopped after ${maxSeries} series links; ${seriesRefs.length - maxSeries} older link(s) were left for a later sync.`
		);
		seriesRefs = seriesRefs.slice(0, maxSeries);
	}

	if (!contextInput) {
		if (seriesRefs.length === 0) {
			throw new LeagueSyncInputError(
				'No league context or completed series links were available to sync.'
			);
		}

		const firstId = seriesRefs[0]?.id;
		if (firstId) {
			try {
				const first = await fetchSeries(ggd2l, firstId, requests);
				prefetched.set(firstId, first);
				warnFromPage(warnings, 'series', first);
				if (first.data.season) {
					contextInput = { sourceId: first.data.season.id, name: first.data.season.name };
				}
			} catch (error) {
				pushWarning(
					warnings,
					`Series ${firstId} could not be loaded while discovering its context (${describeError(error)}).`
				);
			}
		}

		if (!contextInput) {
			const fallbackId = seriesRefs[0]?.id;
			if (!fallbackId) {
				throw new LeagueSyncInputError('No series id was available for a durable context.');
			}

			contextInput = { sourceId: `series:${fallbackId}`, name: 'GGD2L (series context)' };
			pushWarning(
				warnings,
				'No season/competition link was found; this series is stored in an isolated series context.'
			);
		}
	}

	const context = await repository.upsertContext(
		{
			source: 'ggd2l',
			sourceId: contextInput.sourceId,
			name: contextInput.name,
			url: entityUrl('seasons', contextInput.sourceId)
		},
		now
	);

	let selectedTeam: LeagueTeamRow | undefined;
	if (teamInput) {
		const team = await repository.upsertTeam(
			{
				contextId: context.row.id,
				source: 'ggd2l',
				sourceId: teamInput.sourceId,
				name: teamInput.name,
				url: entityUrl('teams', teamInput.sourceId)
			},
			now
		);
		selectedTeam = team.row;
	}

	const state = { attemptedGames: 0, rateLimited: false };
	for (const seriesRef of seriesRefs) {
		if (state.rateLimited) break;

		const result = await syncSeries({
			seriesRef,
			contextId: context.row.id,
			repository,
			ggd2l,
			openDota,
			requests,
			now,
			prefetched,
			forceMatches: input.forceMatches === true,
			state,
			warnings
		});
		seriesResults.push(result);
	}

	return {
		context: {
			id: context.row.id,
			sourceId: context.row.sourceId,
			...(context.row.name ? { name: context.row.name } : {}),
			...(context.row.url ? { url: context.row.url } : {})
		},
		...(selectedTeam ? { team: toTeamRef(selectedTeam) } : {}),
		series: seriesResults,
		warnings,
		fetchedAt: now.toISOString(),
		requests
	};
}

interface SyncSeriesArguments {
	seriesRef: SeriesRef;
	contextId: number;
	repository: LeagueRepository;
	ggd2l: Ggd2lProvider;
	openDota: OpenDotaProvider;
	requests: RequestCounts;
	now: Date;
	prefetched: Map<string, Ggd2lPageResult<Match>>;
	forceMatches: boolean;
	state: { attemptedGames: number; rateLimited: boolean };
	warnings: string[];
}

async function syncSeries(args: SyncSeriesArguments): Promise<LeagueSyncSeriesResult> {
	const { seriesRef, repository, requests, now, warnings } = args;
	const result: LeagueSyncSeriesResult = {
		sourceId: seriesRef.id,
		...(seriesRef.label ? { label: seriesRef.label } : {}),
		...(seriesRef.status ? { status: seriesRef.status } : {}),
		games: 0,
		storedMatches: [],
		skippedMatches: [],
		warnings: []
	};

	let page = args.prefetched.get(seriesRef.id);
	if (!page) {
		try {
			page = await fetchSeries(args.ggd2l, seriesRef.id, requests);
		} catch (error) {
			const message = `Series ${seriesRef.id} could not be loaded (${describeError(error)}).`;
			pushWarning(result.warnings, message);
			pushWarning(warnings, message);
			return result;
		}
	}

	warnFromPage(result.warnings, 'series', page);
	for (const warning of result.warnings) pushWarning(warnings, warning);
	if (page.data.status) result.status = page.data.status;
	if (page.data.label) result.label = page.data.label;
	result.games = page.data.games.length;

	const teamsBySourceId = new Map<string, LeagueTeamRow>();
	for (const teamRef of collectSeriesTeams(page.data)) {
		const team = await repository.upsertTeam(toTeamInput(teamRef, args.contextId), now);
		teamsBySourceId.set(teamRef.sourceId, team.row);
	}

	const series = await repository.upsertSeries(
		{
			contextId: args.contextId,
			source: 'ggd2l',
			sourceId: seriesRef.id,
			url: page.data.url,
			label: page.data.label ?? seriesRef.label,
			status: page.data.status ?? seriesRef.status,
			scheduledAt: toDate(page.data.scheduledAt),
			warnings: result.warnings
		},
		now
	);

	for (const team of teamsBySourceId.values()) {
		await repository.linkSeriesTeam(series.row.id, team.id);
	}

	for (const game of page.data.games) {
		if (args.state.attemptedGames >= MAX_SYNC_GAMES) {
			const message = `Stopped after ${MAX_SYNC_GAMES} linked games to avoid a bulk crawl.`;
			pushWarning(result.warnings, message);
			pushWarning(warnings, message);
			break;
		}

		if (!game.openDotaMatchId) {
			const message = `${game.label ?? 'Game'} has no linked OpenDota match id.`;
			pushWarning(result.warnings, message);
			continue;
		}

		const sourceId = String(game.openDotaMatchId);
		const existing = await repository.findMatch(args.contextId, 'opendota', sourceId);
		if (existing && existing.childrenComplete && !args.forceMatches) {
			const actions = await repository.countDraftActions(existing.id);
			const players = await repository.countMatchPlayers(existing.id);
			if (actions > 0 && players > 0) {
				result.skippedMatches.push(sourceId);
				requests.openDota.skipped += 1;
				continue;
			}
		}

		args.state.attemptedGames += 1;
		let details: Awaited<ReturnType<OpenDotaProvider['getMatchDetails']>>;
		try {
			details = await args.openDota.getMatchDetails(game.openDotaMatchId);
			countOpenDota(requests, details.source);
		} catch (error) {
			const message = `OpenDota match ${sourceId} could not be loaded (${describeError(error)}).`;
			pushWarning(result.warnings, message);
			pushWarning(warnings, message);
			if (isOpenDotaError(error) && error.code === 'rate-limited') {
				args.state.rateLimited = true;
				pushWarning(warnings, 'Stopped after OpenDota reported a rate limit; retry later.');
				break;
			}
			continue;
		}

		const gameWarnings = [...details.warnings];
		if (details.skippedPlayers > 0) {
			gameWarnings.push(`OpenDota skipped ${details.skippedPlayers} malformed player row(s).`);
		}
		if (details.skippedDraftActions > 0) {
			gameWarnings.push(
				`OpenDota skipped ${details.skippedDraftActions} malformed or duplicate draft action(s).`
			);
		}

		const sides = mapGameSides(game, page.data, teamsBySourceId, details.match);
		gameWarnings.push(...sides.warnings);
		await repository.saveMatch(
			{
				contextId: args.contextId,
				seriesId: series.row.id,
				source: 'opendota',
				sourceId,
				url: game.openDotaUrl ?? openDotaMatchUrl(game.openDotaMatchId),
				startTime: toDateFromSeconds(details.match.startTime),
				durationSeconds: details.match.durationSeconds ?? game.durationSeconds,
				radiantWin: details.match.radiantWin,
				radiantScore: details.match.radiantScore ?? game.radiantKills,
				direScore: details.match.direScore ?? game.direKills,
				radiantTeamId: sides.radiant?.id,
				direTeamId: sides.dire?.id,
				openDotaRadiantTeamId: details.match.radiantTeamId,
				openDotaDireTeamId: details.match.direTeamId,
				radiantTeamName: details.match.radiantName ?? game.radiantTeamName,
				direTeamName: details.match.direName ?? game.direTeamName,
				leagueId: details.match.leagueId,
				warnings: gameWarnings,
				players: toMatchPlayers(details.match, sides),
				actions: toDraftActions(details.match, sides)
			},
			args.now
		);

		result.storedMatches.push(sourceId);
		for (const warning of gameWarnings) pushWarning(result.warnings, warning);
	}

	return result;
}

function collectSeriesTeams(match: Match): Array<{ sourceId: string; name?: string }> {
	const found = new Map<string, { sourceId: string; name?: string }>();

	for (const team of match.teams) {
		found.set(team.id, { sourceId: team.id, ...(team.name ? { name: team.name } : {}) });
	}

	for (const game of match.games) {
		if (game.radiantTeamId) {
			found.set(game.radiantTeamId, {
				sourceId: game.radiantTeamId,
				...(game.radiantTeamName ? { name: game.radiantTeamName } : {})
			});
		}
		if (game.direTeamId) {
			found.set(game.direTeamId, {
				sourceId: game.direTeamId,
				...(game.direTeamName ? { name: game.direTeamName } : {})
			});
		}
	}

	return [...found.values()];
}

function toTeamInput(
	team: { sourceId: string; name?: string },
	contextId: number
): LeagueTeamInput {
	return {
		contextId,
		source: 'ggd2l',
		sourceId: team.sourceId,
		name: team.name,
		url: entityUrl('teams', team.sourceId)
	};
}

interface GameSides {
	radiant?: LeagueTeamRow;
	dire?: LeagueTeamRow;
	warnings: string[];
}

function mapGameSides(
	game: MatchGame,
	match: Match,
	teamsBySourceId: ReadonlyMap<string, LeagueTeamRow>,
	details: OpenDotaMatchDetails
): GameSides {
	const warnings: string[] = [];
	const label = game.label ?? 'Game';
	const headerTeams = match.teams
		.map((team) => teamsBySourceId.get(team.id))
		.filter((team): team is LeagueTeamRow => Boolean(team));
	let radiant = game.radiantTeamId ? teamsBySourceId.get(game.radiantTeamId) : undefined;
	let dire = game.direTeamId ? teamsBySourceId.get(game.direTeamId) : undefined;
	const explicitBoth = Boolean(radiant && dire);

	const namedRadiant = findTeamByName(teamsBySourceId, details.radiantName);
	const namedDire = findTeamByName(teamsBySourceId, details.direName);
	let corrected = false;
	let completed = false;

	if (namedRadiant && namedDire && namedRadiant.id === namedDire.id) {
		warnings.push(
			`${label} OpenDota team names conflict for Radiant and Dire; team attribution was left unassigned.`
		);
		return { radiant: undefined, dire: undefined, warnings };
	}

	if (namedRadiant && namedDire) {
		// Both public names resolve to distinct GGD2L teams, so OpenDota is the
		// authoritative side evidence: participants, result, and actions all
		// come from it. Correct an explicit GGD2L pair instead of silently
		// storing inverted team/action attribution.
		if (explicitBoth && (radiant?.id !== namedRadiant.id || dire?.id !== namedDire.id)) {
			corrected = true;
		} else if (!explicitBoth) {
			completed = true;
		}
		radiant = namedRadiant;
		dire = namedDire;
	} else if (namedRadiant) {
		if (dire && dire.id === namedRadiant.id) {
			dire = radiant && radiant.id !== namedRadiant.id ? radiant : undefined;
			corrected = true;
		} else if (radiant && radiant.id !== namedRadiant.id) {
			corrected = true;
		} else if (!radiant) {
			completed = true;
		}
		radiant = namedRadiant;
		dire ??= headerTeams.find((team) => team.id !== namedRadiant.id);
	} else if (namedDire) {
		if (radiant && radiant.id === namedDire.id) {
			radiant = dire && dire.id !== namedDire.id ? dire : undefined;
			corrected = true;
		} else if (dire && dire.id !== namedDire.id) {
			corrected = true;
		} else if (!dire) {
			completed = true;
		}
		dire = namedDire;
		radiant ??= headerTeams.find((team) => team.id !== namedDire.id);
	} else {
		// GGD2L renders only one expanded game card in a static page; the other
		// card's second team is a client-rendered template. Without a matching
		// OpenDota name, the series header is the best remaining identity
		// source, and the warning makes that inference explicit.
		if (!radiant && dire) {
			radiant = headerTeams.find((team) => team.id !== dire?.id);
		}
		if (!dire && radiant) {
			dire = headerTeams.find((team) => team.id !== radiant?.id);
		}
		if (!radiant && !dire && headerTeams.length >= 2) {
			radiant = headerTeams[0];
			dire = headerTeams[1];
			completed = true;
		}
	}

	if (!explicitBoth && radiant && dire) completed = true;

	if (radiant && dire && radiant.id === dire.id) {
		warnings.push(
			`${label} team identities conflict for Radiant and Dire; team attribution was left unassigned.`
		);
		return { radiant: undefined, dire: undefined, warnings };
	}

	if (corrected) {
		warnings.push(
			`${label} OpenDota team names show GGD2L side ids were reversed; corrected team and action attribution to match the result.`
		);
	} else if (completed) {
		warnings.push(
			`${label} side mapping was completed from OpenDota team names and the series header because GGD2L did not expose both game sides.`
		);
	}

	if (!radiant || !dire) {
		warnings.push(`${label} is missing a distinct GGD2L team identity for Radiant and Dire.`);
	}

	return { radiant, dire, warnings };
}

function findTeamByName(
	teamsBySourceId: ReadonlyMap<string, LeagueTeamRow>,
	name: string | undefined
): LeagueTeamRow | undefined {
	if (!name) return undefined;
	const normalized = normalizeName(name);
	return [...teamsBySourceId.values()].find(
		(team) => team.name !== null && normalizeName(team.name) === normalized
	);
}

function normalizeName(value: string): string {
	return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

function toMatchPlayers(
	match: OpenDotaMatchDetails,
	sides: GameSides
): Array<{
	accountId?: number;
	name?: string;
	playerSlot: number;
	teamId?: number;
	side: 'radiant' | 'dire';
	heroId: number;
	laneRole?: number;
	position?: number;
	isWin: boolean;
}> {
	return match.players.map((player) => ({
		accountId: player.accountId,
		name: player.name,
		playerSlot: player.playerSlot,
		teamId: player.isRadiant ? sides.radiant?.id : sides.dire?.id,
		side: player.isRadiant ? 'radiant' : 'dire',
		heroId: player.heroId,
		laneRole: player.laneRole,
		position: player.position,
		isWin: player.isWin
	}));
}

function toDraftActions(
	match: OpenDotaMatchDetails,
	sides: GameSides
): Array<{
	order: number;
	isPick: boolean;
	heroId: number;
	side: 'radiant' | 'dire';
	teamId?: number;
}> {
	return match.picksBans.map((action) => ({
		order: action.order,
		isPick: action.isPick,
		heroId: action.heroId,
		side: action.team === 0 ? 'radiant' : 'dire',
		teamId: action.team === 0 ? sides.radiant?.id : sides.dire?.id
	}));
}

async function fetchPlayer(
	provider: Ggd2lProvider,
	playerId: string,
	requests: RequestCounts
): Promise<Ggd2lPageResult<Player>> {
	const page = await provider.getPlayer(playerId);
	countGgd2l(requests, page.source);
	return page;
}

async function fetchTeam(
	provider: Ggd2lProvider,
	teamId: string,
	requests: RequestCounts
): Promise<Ggd2lPageResult<Team>> {
	const page = await provider.getTeam(teamId);
	countGgd2l(requests, page.source);
	return page;
}

async function fetchSeries(
	provider: Ggd2lProvider,
	seriesId: string,
	requests: RequestCounts
): Promise<Ggd2lPageResult<Match>> {
	const page = await provider.getMatch(seriesId);
	countGgd2l(requests, page.source);
	return page;
}

function countGgd2l(requests: RequestCounts, source: Ggd2lPageResult<unknown>['source']): void {
	requests.ggd2l[source] += 1;
}

function countOpenDota(requests: RequestCounts, source: 'upstream' | 'cache' | 'stale'): void {
	requests.openDota[source] += 1;
}

function warnFromPage(
	target: string[],
	stage: string,
	page: { warnings: Array<{ code: string; message: string }>; stale: boolean; fetchedAt: string }
): void {
	for (const warning of page.warnings) {
		pushWarning(target, `ggd2l:${stage}:${warning.code}: ${warning.message}`);
	}
	if (page.stale) {
		pushWarning(target, `ggd2l:${stage}: served stale cached data from ${page.fetchedAt}.`);
	}
}

function pushWarning(target: string[], message: string): void {
	if (!target.includes(message)) target.push(message);
}

function toTeamRef(team: LeagueTeamRow): LeagueTeamRef {
	return {
		id: team.id,
		...(team.sourceId ? { sourceId: team.sourceId } : {}),
		...(team.name ? { name: team.name } : {}),
		...(team.url ? { url: team.url } : {})
	};
}

function toDate(value: string | undefined): Date | undefined {
	if (!value) return undefined;
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? undefined : date;
}

function toDateFromSeconds(value: number | undefined): Date | undefined {
	if (value === undefined) return undefined;
	const date = new Date(value * 1000);
	return Number.isNaN(date.getTime()) ? undefined : date;
}

function entityUrl(kind: 'seasons' | 'teams', id: string): string | undefined {
	if (!ID_PATTERN.test(id)) return undefined;
	return `${GGD2L_ORIGIN}/${kind}/${id}`;
}

function seriesUrl(id: string): string {
	return `${GGD2L_ORIGIN}/matches/${id}`;
}

function openDotaMatchUrl(matchId: number): string {
	return `https://www.opendota.com/matches/${matchId}`;
}

function clampInteger(
	value: number | undefined,
	min: number,
	max: number,
	fallback: number
): number {
	if (value === undefined || !Number.isInteger(value)) return fallback;
	return Math.min(Math.max(value, min), max);
}

function describeError(error: unknown): string {
	if (error instanceof Ggd2lError) return error.code;
	if (error instanceof Error) return error.message;
	return 'unknown error';
}

/** Narrow route validation: ids only, never arbitrary URLs to proxy. */
export function validateLeagueSyncRequest(value: unknown): LeagueSyncRequest {
	if (typeof value !== 'object' || value === null) {
		throw new LeagueSyncInputError('Send a JSON object with GGD2L ids.');
	}

	const record = value as Record<string, unknown>;
	const playerId = optionalId(record.playerId, 'playerId');
	const context = optionalEntity(record.context, 'context');
	const team = optionalEntity(record.team, 'team');
	const series = optionalSeries(record.series);
	const maxSeries = optionalInteger(record.maxSeries, 'maxSeries', 1, MAX_SYNC_SERIES_LIMIT);
	const forceMatchesValue = record.forceMatches;
	if (forceMatchesValue !== undefined && typeof forceMatchesValue !== 'boolean') {
		throw new LeagueSyncInputError('forceMatches must be a boolean.');
	}

	if (!playerId && (!context || !series || series.length === 0)) {
		throw new LeagueSyncInputError(
			'Send a GGD2L playerId, or a context plus at least one explicit series id.'
		);
	}
	if (!playerId && series && series.length > 0 && !context) {
		throw new LeagueSyncInputError('Explicit series ids require their GGD2L context source id.');
	}

	return {
		...(playerId ? { playerId } : {}),
		...(context ? { context } : {}),
		...(team ? { team } : {}),
		...(series ? { series } : {}),
		...(maxSeries !== undefined ? { maxSeries } : {}),
		...(forceMatchesValue === true ? { forceMatches: true } : {})
	};
}

function optionalId(value: unknown, field: string): string | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
		throw new LeagueSyncInputError(`${field} must be a GGD2L source id.`);
	}
	return value;
}

function optionalEntity(
	value: unknown,
	field: string
): { sourceId: string; name?: string } | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== 'object' || value === null) {
		throw new LeagueSyncInputError(`${field} must be an object with a sourceId.`);
	}

	const record = value as Record<string, unknown>;
	const sourceId = optionalId(record.sourceId, `${field}.sourceId`);
	if (!sourceId) throw new LeagueSyncInputError(`${field}.sourceId is required.`);
	const name = optionalName(record.name, `${field}.name`);
	return { sourceId, ...(name ? { name } : {}) };
}

function optionalSeries(
	value: unknown
):
	| Array<{ id: string; label?: string; status?: 'upcoming' | 'completed' | 'live' | 'unknown' }>
	| undefined {
	if (value === undefined) return undefined;
	if (!Array.isArray(value)) throw new LeagueSyncInputError('series must be an array.');
	if (value.length > MAX_SYNC_SERIES_LIMIT) {
		throw new LeagueSyncInputError(
			`series may contain at most ${MAX_SYNC_SERIES_LIMIT} GGD2L ids.`
		);
	}

	const result: Array<{
		id: string;
		label?: string;
		status?: 'upcoming' | 'completed' | 'live' | 'unknown';
	}> = [];
	const seen = new Set<string>();
	for (const item of value) {
		if (typeof item !== 'object' || item === null) {
			throw new LeagueSyncInputError('Each series entry must be an object with an id.');
		}

		const record = item as Record<string, unknown>;
		const id = optionalId(record.id, 'series.id');
		if (!id) throw new LeagueSyncInputError('series.id is required.');
		if (seen.has(id)) continue;
		seen.add(id);

		const label = optionalName(record.label, 'series.label');
		const status =
			record.status === undefined
				? undefined
				: typeof record.status === 'string' && STATUSES.has(record.status)
					? (record.status as 'upcoming' | 'completed' | 'live' | 'unknown')
					: (() => {
							throw new LeagueSyncInputError('series.status is not a supported status.');
						})();

		result.push({ id, ...(label ? { label } : {}), ...(status ? { status } : {}) });
	}

	return result;
}

function optionalName(value: unknown, field: string): string | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== 'string' || value.trim() === '' || value.length > 200) {
		throw new LeagueSyncInputError(`${field} must be a short non-empty string.`);
	}
	return value.trim();
}

function optionalInteger(
	value: unknown,
	field: string,
	min: number,
	max: number
): number | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
		throw new LeagueSyncInputError(`${field} must be an integer from ${min} to ${max}.`);
	}
	return value;
}
