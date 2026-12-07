/**
 * Turns validated OpenDota match rows into per-hero league and pub aggregates.
 *
 * League matches, known GGD2L match ids, and non-public/custom lobbies are all
 * kept out of the pub bucket. That prevents a league game from being counted
 * once as league history and again as pub history. Non-pub/custom rows are
 * aggregated with the league scope because they are useful scouting evidence,
 * while the totals still expose how many were custom rather than league.
 */

import { findHero } from '../../../domain/heroes';
import type { PlayerHeroStat } from '../../../domain/types';
import type { OpenDotaMatch } from './types';

/** Public matchmaking lobby types from OpenDota's constants/lobby_type. */
const PUBLIC_LOBBY_TYPES = new Set([0, 5, 6, 7, 9, 14, 15]);
const TOURNAMENT_LOBBY_TYPE = 2;
const CUSTOM_GAME_MODE = 15;

export interface HeroHistoryTotals {
	/** Rows returned by the API, including rows that failed validation. */
	fetched: number;
	/** Rows left after duplicate match ids were removed. */
	unique: number;
	league: number;
	custom: number;
	pub: number;
	/** League games recognised by a supplied durable match id. */
	knownLeague: number;
	duplicates: number;
	skipped: number;
}

export interface PlayerHeroHistory {
	accountId: number;
	/** Known league and custom non-pub games. */
	league: PlayerHeroStat[];
	/** Public matchmaking games only. */
	pub: PlayerHeroStat[];
	totals: HeroHistoryTotals;
}

/** History plus cache freshness metadata returned by the provider. */
export interface PlayerHeroHistoryResult extends PlayerHeroHistory {
	fetchedAt: string;
	stale: boolean;
}

export interface NormalizeHistoryOptions {
	/** Match ids known to be league games from GGD2L or another source. */
	knownLeagueMatchIds?: readonly number[];
	/** Rows the client already rejected while validating the payload. */
	skippedRows?: number;
}

export function normalizePlayerHeroHistory(
	accountId: number,
	matches: readonly OpenDotaMatch[],
	options: NormalizeHistoryOptions = {}
): PlayerHeroHistory {
	const knownLeagueIds = new Set(
		(options.knownLeagueMatchIds ?? []).filter((id) => Number.isSafeInteger(id) && id > 0)
	);
	const seenMatches = new Set<number>();
	const league = new Map<number, MutableHeroStat>();
	const pub = new Map<number, MutableHeroStat>();

	let duplicates = 0;
	let leagueGames = 0;
	let customGames = 0;
	let pubGames = 0;
	let knownLeagueGames = 0;

	for (const match of matches) {
		if (seenMatches.has(match.matchId)) {
			duplicates += 1;
			continue;
		}
		seenMatches.add(match.matchId);

		const win = match.playerSlot < 128 === match.radiantWin;
		const knownLeague = knownLeagueIds.has(match.matchId);
		const bucket = scopeFor(match, knownLeagueIds);

		if (bucket === 'pub') {
			addGame(pub, match, win);
			pubGames += 1;
			continue;
		}

		addGame(league, match, win);
		leagueGames += 1;
		if (knownLeague) knownLeagueGames += 1;
		if (bucket === 'custom') customGames += 1;
	}

	return {
		accountId,
		league: toStats(accountId, league, 'league'),
		pub: toStats(accountId, pub, 'pub'),
		totals: {
			fetched: matches.length + (options.skippedRows ?? 0),
			unique: seenMatches.size,
			league: leagueGames,
			custom: customGames,
			pub: pubGames,
			knownLeague: knownLeagueGames,
			duplicates,
			skipped: options.skippedRows ?? 0
		}
	};
}

type MatchScope = 'league' | 'custom' | 'pub';

function scopeFor(match: OpenDotaMatch, knownLeagueIds: ReadonlySet<number>): MatchScope {
	if (
		knownLeagueIds.has(match.matchId) ||
		(match.leagueId !== undefined && match.leagueId > 0) ||
		match.lobbyType === TOURNAMENT_LOBBY_TYPE
	) {
		return 'league';
	}

	if (
		match.gameMode === CUSTOM_GAME_MODE ||
		(match.lobbyType !== undefined && !PUBLIC_LOBBY_TYPES.has(match.lobbyType))
	) {
		return 'custom';
	}

	return 'pub';
}

interface MutableHeroStat {
	games: number;
	wins: number;
	lastPlayedAt?: string;
}

function addGame(target: Map<number, MutableHeroStat>, match: OpenDotaMatch, win: boolean): void {
	let stat = target.get(match.heroId);
	if (!stat) {
		stat = { games: 0, wins: 0 };
		target.set(match.heroId, stat);
	}

	stat.games += 1;
	if (win) stat.wins += 1;

	const playedAt = match.startTime ? new Date(match.startTime * 1000).toISOString() : undefined;
	if (playedAt && (!stat.lastPlayedAt || playedAt > stat.lastPlayedAt)) {
		stat.lastPlayedAt = playedAt;
	}
}

function toStats(
	accountId: number,
	source: Map<number, MutableHeroStat>,
	scope: PlayerHeroStat['scope']
): PlayerHeroStat[] {
	return [...source.entries()]
		.map(([heroId, stat]) => {
			const result: PlayerHeroStat = {
				playerId: String(accountId),
				heroId,
				scope,
				games: stat.games,
				wins: stat.wins
			};

			const hero = findHero(heroId);
			if (hero) result.heroName = hero.name;
			if (stat.lastPlayedAt) result.lastPlayedAt = stat.lastPlayedAt;

			return result;
		})
		.sort((a, b) => b.games - a.games || b.wins - a.wins || a.heroId - b.heroId);
}
