/**
 * One-ID GGD2L import orchestration.
 *
 * The import is intentionally shallow for Task 6A: one player page, the
 * player's team page, the next match page, the opponent team page, and one
 * player page per roster member to find OpenDota ids. Every page is fetched
 * through the shared 15-minute provider cache, and the total upstream budget
 * is capped so a single paste cannot become a bulk crawl.
 */

import type {
	Ggd2lImportContext,
	Ggd2lImportPlayer,
	Ggd2lImportRoster,
	Ggd2lImportResult,
	Ggd2lImportStage,
	Ggd2lImportStageResult,
	Ggd2lImportStageStatus,
	Ggd2lImportWarning
} from '../../../domain/import';
import type {
	CompetitionRef,
	Match,
	ProviderWarning,
	SeriesRef,
	Team,
	TeamRef
} from '../../../domain/types';
import { Ggd2lError } from './client';
import { getGgd2lProvider, type Ggd2lPageResult, type Ggd2lProvider } from './provider';

export const MAX_IMPORT_UPSTREAM_REQUESTS = 14;
export const MAX_IMPORT_ROSTER = 10;

export class Ggd2lImportInputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'Ggd2lImportInputError';
	}
}

export interface Ggd2lImportOptions {
	provider?: Ggd2lProvider;
	now?: () => Date;
	requestLimit?: number;
}

export interface ParsedGgd2lProfileInput {
	playerId: string;
	profileUrl: string;
}

export function parseGgd2lProfileInput(input: string): ParsedGgd2lProfileInput {
	const value = input.trim();
	if (!value) throw new Ggd2lImportInputError('Enter a GGD2L player id or profile URL.');

	if (isBareId(value)) {
		return {
			playerId: value,
			profileUrl: `https://us.ggd2l.com/players/${value}`
		};
	}

	let url: URL;
	try {
		url = new URL(value);
	} catch {
		throw new Ggd2lImportInputError('That is not a supported GGD2L player id or profile URL.');
	}

	if (!isGgd2lHost(url.hostname)) {
		throw new Ggd2lImportInputError('The profile URL must use a public GGD2L host.');
	}

	const match = /^\/players\/([A-Za-z0-9_-]{1,64})\/?$/.exec(url.pathname);
	if (!match?.[1]) {
		throw new Ggd2lImportInputError(
			'The URL must be a GGD2L player profile such as https://us.ggd2l.com/players/<id>.'
		);
	}

	return {
		playerId: match[1],
		profileUrl: `https://us.ggd2l.com/players/${match[1]}`
	};
}

export async function importGgd2lProfile(
	input: string,
	options: Ggd2lImportOptions = {}
): Promise<Ggd2lImportResult> {
	const parsed = parseGgd2lProfileInput(input);
	const provider = options.provider ?? (await getGgd2lProvider());
	const requestLimit = options.requestLimit ?? MAX_IMPORT_UPSTREAM_REQUESTS;
	const fetchedAt = (options.now?.() ?? new Date()).toISOString();
	const warnings: Ggd2lImportWarning[] = [];
	const stages: Ggd2lImportStageResult[] = [];
	let requests = 0;
	let cacheHits = 0;
	let staleHits = 0;
	let stale = false;

	const player = await lookup(() => provider.getPlayer(parsed.playerId));
	const playerData = player.value.data;
	warnFromProvider('player', player.value.warnings, warnings);
	stale = player.value.stale || stale;
	if (!playerData.name) {
		warnings.push({
			stage: 'player',
			code: 'missing-name',
			message: 'The player name could not be read; enter it manually.'
		});
	}
	stages.push(
		stage('player', playerData.name ? 'ok' : 'partial', playerData.name ?? 'Name missing')
	);

	if (!playerData.team) {
		warnings.push({
			stage: 'team',
			code: 'missing-team',
			message: 'No current GGD2L team was found; add the team and roster manually.'
		});
		stages.push(stage('team', 'missing', 'No current team link'));
	}

	let team: { value: Ggd2lPageResult<Team> } | undefined;
	if (playerData.team) {
		try {
			team = await lookup(() => provider.getTeam(playerData.team?.id ?? ''));
			warnFromProvider('team', team?.value.warnings ?? [], warnings);
			stale = (team?.value.stale ?? false) || stale;
			stages.push(
				stage(
					'team',
					team.value.data.name ? 'ok' : 'partial',
					team.value.data.name ?? playerData.team?.name ?? 'Team name missing'
				)
			);
		} catch (error) {
			warnings.push({
				stage: 'team',
				code: 'team-page-failed',
				message: `The current team page could not be loaded (${describeError(error)}); the player data was kept and the roster can be completed manually.`
			});
			stages.push(stage('team', 'partial', 'Player team metadata only'));
		}
	}

	const ourTeamRef = team?.value.data ?? playerData.team;
	const season = playerData.season ?? team?.value.data.season;
	const nextSeries = team?.value.data.nextSeries ?? playerData.nextSeries;
	const context = buildContext(
		season,
		nextSeries,
		ourTeamRef,
		parsed.playerId,
		fetchedAt,
		warnings
	);

	let opponentRef: TeamRef | undefined;
	let opponentTeam: { value: Ggd2lPageResult<Team> } | undefined;
	let match: { value: Ggd2lPageResult<Match> } | undefined;

	if (!nextSeries) {
		warnings.push({
			stage: 'next-series',
			code: 'missing-next-series',
			message: 'No upcoming series was found; choose the opponent manually.'
		});
		stages.push(stage('next-series', 'missing', 'No upcoming series'));
		stages.push(stage('opponent', 'missing', 'No scheduled opponent'));
	} else {
		stages.push(stage('next-series', 'ok', nextSeries.label ?? 'Upcoming series'));
		try {
			match = await lookup(() => provider.getMatch(nextSeries.id));
			warnFromProvider('next-series', match?.value.warnings ?? [], warnings);
			stale = (match?.value.stale ?? false) || stale;
			opponentRef = match.value.data.teams.find((teamRef) => teamRef.id !== ourTeamRef?.id);
			if (!opponentRef) {
				throw new Error('match page did not name a distinct opponent team');
			}
			stages.push(stage('opponent', 'ok', opponentRef.name ?? 'Opponent found'));
		} catch (error) {
			warnings.push({
				stage: 'opponent',
				code: 'opponent-lookup-failed',
				message: `The next-series page could not provide an opponent (${describeError(error)}).`
			});
			stages.push(stage('opponent', 'missing', 'Opponent missing'));
		}
	}

	if (opponentRef) {
		try {
			opponentTeam = await lookup(() => provider.getTeam(opponentRef?.id ?? ''));
			warnFromProvider('opponent', opponentTeam?.value.warnings ?? [], warnings);
			stale = (opponentTeam?.value.stale ?? false) || stale;
			stages.push(
				stage(
					'opponent',
					opponentTeam.value.data.name ? 'ok' : 'partial',
					opponentTeam.value.data.name ?? 'Opponent roster loaded'
				)
			);
		} catch (error) {
			warnings.push({
				stage: 'opponent',
				code: 'opponent-team-failed',
				message: `The opponent team page could not be loaded (${describeError(error)}); add their roster manually.`
			});
			stages.push(stage('opponent', 'partial', 'Opponent team metadata only'));
		}
	}

	const rosterRefs = uniqueRosterRefs([
		...(team?.value.data.roster ?? []),
		...(ourTeamRef && (team?.value.data.roster.length ?? 0) === 0
			? [
					{
						id: parsed.playerId,
						name: playerData.name,
						url: parsed.profileUrl
					}
				]
			: []),
		...(opponentTeam?.value.data.roster ?? [])
	]);
	const detailedPlayers = new Map<string, Ggd2lImportPlayer>();
	detailedPlayers.set(parsed.playerId, toImportPlayer(playerData, player.value.data.team?.id));

	if (rosterRefs.length > 0) {
		const enriched = await mapWithConcurrency(
			rosterRefs.slice(0, MAX_IMPORT_ROSTER),
			4,
			async (ref) => {
				if (detailedPlayers.has(ref.id)) return;
				if (requests >= requestLimit) {
					warnings.push({
						stage: 'source-ids',
						code: 'request-budget',
						message: `Stopped enriching roster source IDs at the ${requestLimit}-request import limit; complete the remaining OpenDota IDs manually.`
					});
					return;
				}

				try {
					const result = await lookup(() => provider.getPlayer(ref.id));
					warnFromProvider(
						'source-ids',
						result.value.warnings
							.filter(
								(item) => item.code === 'missing-open-dota-id' || item.code === 'missing-name'
							)
							.map((item) => ({ ...item, message: `${ref.name ?? ref.id}: ${item.message}` })),
						warnings
					);
					stale = result.value.stale || stale;
					detailedPlayers.set(ref.id, toImportPlayer(result.value.data, ref.id));
				} catch (error) {
					warnings.push({
						stage: 'source-ids',
						code: 'player-page-failed',
						message: `Could not load ${ref.name ?? ref.id}'s profile (${describeError(error)}); enter their OpenDota id manually.`
					});
				}
			}
		);
		void enriched;
	}

	const teamRoster = team?.value.data.roster ?? [];
	const ourRoster = ourTeamRef
		? buildRoster(
				ourTeamRef,
				team?.value.data.matchHistory ?? playerData.matchHistory,
				// A rendered team page with changed markup can parse with an empty
				// roster. Keep the profile player we already have instead of
				// dropping the whole side.
				teamRoster.length > 0 ? teamRoster : playerData.team ? [playerData] : [],
				detailedPlayers
			)
		: undefined;
	const opponentRoster = opponentRef
		? buildRoster(
				opponentTeam?.value.data ?? opponentRef,
				opponentTeam?.value.data.matchHistory ?? [],
				opponentTeam?.value.data.roster ?? [],
				detailedPlayers
			)
		: undefined;

	stages.push(
		stage(
			'rosters',
			ourRoster &&
				ourRoster.players.length > 0 &&
				opponentRoster &&
				opponentRoster.players.length > 0
				? 'ok'
				: ourRoster || opponentRoster
					? 'partial'
					: 'missing',
			`Our roster ${ourRoster?.players.length ?? 0}/5 · opponent ${opponentRoster?.players.length ?? 0}/5`
		)
	);

	const rosterPlayers = new Map<string, Ggd2lImportPlayer>();
	for (const player of [
		...(ourRoster?.players ?? []),
		...(opponentRoster?.players ?? []),
		...detailedPlayers.values()
	]) {
		rosterPlayers.set(player.sourceId, player);
	}
	const missingOpenDota = [...rosterPlayers.values()].filter(
		(player) => player.openDotaAccountId === undefined
	);
	stages.push(
		stage(
			'source-ids',
			missingOpenDota.length > 0 ? 'partial' : 'ok',
			missingOpenDota.length > 0
				? `${missingOpenDota.length} roster player(s) need an OpenDota id`
				: 'OpenDota ids found'
		)
	);

	const historyCount = (ourRoster?.history.length ?? 0) + (opponentRoster?.history.length ?? 0);
	stages.push(
		stage(
			'history',
			historyCount > 0 ? 'ok' : 'missing',
			`${historyCount} league series link(s) discovered; durable match history is stored by the league sync API`
		)
	);

	if (season) {
		for (let index = warnings.length - 1; index >= 0; index -= 1) {
			const warning = warnings[index];
			if (
				warning?.code === 'missing-season' &&
				(warning.stage === 'team' || warning.stage === 'opponent')
			) {
				warnings.splice(index, 1);
			}
		}
	}

	return {
		input,
		playerId: parsed.playerId,
		profileUrl: parsed.profileUrl,
		player: detailedPlayers.get(parsed.playerId) ?? toImportPlayer(playerData),
		context,
		ourTeam: ourTeamRef,
		opponentTeam: opponentRef,
		nextSeries: nextSeries ?? undefined,
		ourRoster,
		opponentRoster,
		warnings,
		stages,
		fetchedAt,
		stale,
		requests,
		cacheHits,
		staleHits,
		requestLimit
	};

	async function lookup<T>(
		fetcher: () => Promise<Ggd2lPageResult<T>>
	): Promise<{ value: Ggd2lPageResult<T> }> {
		const value = await fetcher();
		if (value.source === 'upstream') requests += 1;
		else if (value.source === 'stale') staleHits += 1;
		else cacheHits += 1;
		return { value };
	}
}

function buildContext(
	season: CompetitionRef | undefined,
	nextSeries: SeriesRef | undefined,
	ourTeam: TeamRef | undefined,
	playerId: string,
	fetchedAt: string,
	warnings: Ggd2lImportWarning[]
): Ggd2lImportContext {
	if (season) {
		return {
			sourceId: season.id,
			name: season.name ?? 'GGD2L',
			url: season.url
		};
	}

	const seriesKey = nextSeries?.id ? `series:${nextSeries.id}` : undefined;
	const fallbackKey = seriesKey ?? `unknown:${playerId}:${fetchedAt}:${isolationSuffix()}`;

	warnings.push({
		stage: 'player',
		code: 'missing-season',
		message: seriesKey
			? 'No season/competition link was found. The next series is used as an isolated context key so another season cannot be overwritten.'
			: 'No season/competition link or upcoming series was found. This import is stored in an isolated context.'
	});
	warnings.push({
		stage: 'player',
		code: 'manual-season-required',
		message:
			'Confirm or set the season/competition manually; imports without a stable season or series identity never merge into an existing unknown-season context.'
	});

	return {
		sourceId: fallbackKey,
		name: seriesKey ? 'GGD2L (series context)' : 'GGD2L (season unknown)',
		...(ourTeam ? { url: ourTeam.url } : {})
	};
}

function isolationSuffix(): string {
	const uuid = globalThis.crypto?.randomUUID?.();
	if (uuid) return uuid;
	return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function warnFromProvider(
	stageName: Ggd2lImportStage,
	providerWarnings: readonly ProviderWarning[],
	target: Ggd2lImportWarning[]
): void {
	for (const item of providerWarnings) {
		target.push({
			stage: stageName,
			code: item.code,
			message: item.message
		});
	}
}

function toImportPlayer(
	player: {
		id: string;
		name?: string;
		openDotaAccountId?: number;
		matchHistory: SeriesRef[];
	},
	teamId?: string
): Ggd2lImportPlayer {
	void teamId;
	return {
		sourceId: player.id,
		...(player.name ? { name: player.name } : {}),
		...(player.openDotaAccountId !== undefined
			? { openDotaAccountId: player.openDotaAccountId }
			: {}),
		history: player.matchHistory
	};
}

function buildRoster(
	team: TeamRef,
	history: SeriesRef[],
	roster: ReadonlyArray<{ id: string; name?: string; position?: Ggd2lImportPlayer['position'] }>,
	detailedPlayers: ReadonlyMap<string, Ggd2lImportPlayer>
): Ggd2lImportRoster {
	const players = uniqueRosterRefs(roster).map((ref) => {
		const detailed = detailedPlayers.get(ref.id);
		return {
			sourceId: ref.id,
			...(ref.name ? { name: ref.name } : {}),
			...(detailed?.name ? { name: detailed.name } : {}),
			...(detailed?.openDotaAccountId !== undefined
				? { openDotaAccountId: detailed.openDotaAccountId }
				: {}),
			...(ref.position !== undefined ? { position: ref.position } : {}),
			history: detailed?.history ?? []
		};
	});

	return { team, history, players };
}

function uniqueRosterRefs<T extends { id: string }>(entries: readonly T[]): T[] {
	const seen = new Set<string>();
	const result: T[] = [];
	for (const entry of entries) {
		if (seen.has(entry.id)) continue;
		seen.add(entry.id);
		result.push(entry);
	}
	return result;
}

async function mapWithConcurrency<T>(
	items: readonly T[],
	limit: number,
	mapper: (item: T, index: number) => Promise<void>
): Promise<void> {
	let next = 0;

	async function worker(): Promise<void> {
		while (next < items.length) {
			const index = next;
			next += 1;
			const item = items[index];
			if (item !== undefined) await mapper(item, index);
		}
	}

	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
}

function isBareId(value: string): boolean {
	return /^[A-Za-z0-9_-]{1,64}$/.test(value) && !value.includes('/');
}

function isGgd2lHost(hostname: string): boolean {
	return hostname === 'ggd2l.com' || hostname.endsWith('.ggd2l.com');
}

function stage(
	stageName: Ggd2lImportStage,
	status: Ggd2lImportStageStatus,
	message: string
): Ggd2lImportStageResult {
	return { stage: stageName, status, message };
}

function describeError(error: unknown): string {
	if (error instanceof Ggd2lError) return error.code;
	return error instanceof Error ? error.message : 'unknown error';
}
