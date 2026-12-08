/**
 * Runtime validation for OpenDota payloads.
 *
 * OpenDota is a public, unauthenticated API; a malformed body, an HTML error
 * page, or one broken row must become a typed error or a skipped row instead of
 * leaking into the report. Valid rows are normalized to provider-internal
 * camelCase records.
 */

import { OpenDotaError } from './errors';
import type {
	OpenDotaDraftAction,
	OpenDotaHeroBaseline,
	OpenDotaHeroConstant,
	OpenDotaHeroMatchup,
	OpenDotaMatch,
	OpenDotaMatchDetails,
	OpenDotaMatchPlayer,
	ParsedHeroConstants,
	ParsedHeroMatchups,
	ParsedHeroStats,
	ParsedMatchDetails,
	ParsedMatches
} from './types';

export function parseMatches(value: unknown): ParsedMatches {
	if (!Array.isArray(value)) {
		throw new OpenDotaError(
			'invalid-response',
			'OpenDota player matches response was not an array.'
		);
	}

	const matches: OpenDotaMatch[] = [];
	let skipped = 0;

	for (const row of value) {
		const match = parseMatch(row);
		if (match) matches.push(match);
		else skipped += 1;
	}

	return { matches, skipped };
}

function parseMatch(value: unknown): OpenDotaMatch | null {
	if (!isRecord(value)) return null;

	const matchId = positiveInteger(value.match_id);
	const heroId = positiveInteger(value.hero_id);
	const playerSlot = integerInRange(value.player_slot, 0, 255);
	const radiantWin = value.radiant_win;

	if (matchId === undefined || heroId === undefined || playerSlot === undefined) return null;
	if (typeof radiantWin !== 'boolean') return null;

	const match: OpenDotaMatch = { matchId, heroId, playerSlot, radiantWin };

	const startTime = positiveInteger(value.start_time);
	if (startTime !== undefined) match.startTime = startTime;

	// Optional classification fields may be omitted by OpenDota, but a field
	// that is present with the wrong type must reject the row. Silently treating
	// a malformed league/custom marker as missing could move that game into pub
	// aggregates and poison the cached history.
	const lobbyType = optionalInteger(value, 'lobby_type', -1);
	const gameMode = optionalInteger(value, 'game_mode', 0);
	const leagueId = optionalInteger(value, 'leagueid', 0);
	if (!lobbyType.valid || !gameMode.valid || !leagueId.valid) return null;

	if (lobbyType.value !== undefined) match.lobbyType = lobbyType.value;
	if (gameMode.value !== undefined) match.gameMode = gameMode.value;
	if (leagueId.value !== undefined) match.leagueId = leagueId.value;

	return match;
}

/**
 * Validates one public `/matches/{id}` payload.
 *
 * A private or unparsed match may omit players or picks_bans. Those omissions
 * become explicit warnings on a partial record instead of fabricated data; only
 * a missing match id or result makes the payload unusable.
 */
export function parseMatchDetails(value: unknown): ParsedMatchDetails {
	if (!isRecord(value)) {
		throw new OpenDotaError('invalid-response', 'OpenDota match response was not an object.');
	}

	const matchId = positiveInteger(value.match_id);
	const radiantWin = value.radiant_win;
	if (matchId === undefined || typeof radiantWin !== 'boolean') {
		throw new OpenDotaError(
			'invalid-response',
			'OpenDota match response did not include a match id and result.'
		);
	}

	const warnings: string[] = [];
	const players: OpenDotaMatchPlayer[] = [];
	let skippedPlayers = 0;

	if (!Array.isArray(value.players)) {
		warnings.push('OpenDota did not return a players array.');
	} else {
		for (const row of value.players) {
			const player = parseMatchPlayer(row, radiantWin);
			if (player) players.push(player);
			else skippedPlayers += 1;
		}
	}

	if (players.length === 0) warnings.push('OpenDota returned no valid participating players.');

	const actions: OpenDotaDraftAction[] = [];
	const seenOrders = new Set<number>();
	let skippedDraftActions = 0;
	if (!Array.isArray(value.picks_bans)) {
		warnings.push('OpenDota did not return a picks_bans array.');
	} else {
		for (const row of value.picks_bans) {
			const action = parseDraftAction(row);
			if (!action || seenOrders.has(action.order)) {
				skippedDraftActions += 1;
				continue;
			}

			seenOrders.add(action.order);
			actions.push(action);
		}
	}

	if (actions.length === 0) warnings.push('OpenDota returned no valid pick/ban actions.');

	const startTime = positiveInteger(value.start_time);
	if (startTime === undefined) warnings.push('OpenDota did not return a match start time.');

	const match: OpenDotaMatchDetails = {
		matchId,
		radiantWin,
		players,
		picksBans: actions
	};

	if (startTime !== undefined) match.startTime = startTime;

	const duration = optionalInteger(value, 'duration', 0);
	if (duration.valid && duration.value !== undefined) match.durationSeconds = duration.value;

	const leagueId = optionalInteger(value, 'leagueid', 0);
	if (leagueId.valid && leagueId.value !== undefined) match.leagueId = leagueId.value;

	const lobbyType = optionalInteger(value, 'lobby_type', -1);
	if (lobbyType.valid && lobbyType.value !== undefined) match.lobbyType = lobbyType.value;

	const gameMode = optionalInteger(value, 'game_mode', 0);
	if (gameMode.valid && gameMode.value !== undefined) match.gameMode = gameMode.value;

	const seriesId = optionalInteger(value, 'series_id', 0);
	if (seriesId.valid && seriesId.value !== undefined && seriesId.value > 0) {
		match.seriesId = seriesId.value;
	}

	const radiantTeamId = positiveInteger(value.radiant_team_id);
	if (radiantTeamId !== undefined) match.radiantTeamId = radiantTeamId;

	const direTeamId = positiveInteger(value.dire_team_id);
	if (direTeamId !== undefined) match.direTeamId = direTeamId;

	const radiantName = nonEmptyString(value.radiant_name);
	if (radiantName) match.radiantName = radiantName;

	const direName = nonEmptyString(value.dire_name);
	if (direName) match.direName = direName;

	const radiantScore = optionalInteger(value, 'radiant_score', 0);
	if (radiantScore.valid && radiantScore.value !== undefined)
		match.radiantScore = radiantScore.value;

	const direScore = optionalInteger(value, 'dire_score', 0);
	if (direScore.valid && direScore.value !== undefined) match.direScore = direScore.value;

	return { match, skippedPlayers, skippedDraftActions, warnings };
}

function parseMatchPlayer(value: unknown, radiantWin: boolean): OpenDotaMatchPlayer | null {
	if (!isRecord(value)) return null;

	const playerSlot = integerInRange(value.player_slot, 0, 255);
	const heroId = positiveInteger(value.hero_id);
	if (playerSlot === undefined || heroId === undefined) return null;

	const isRadiant = playerSlot < 128;
	const player: OpenDotaMatchPlayer = {
		playerSlot,
		heroId,
		isRadiant,
		isWin: isRadiant === radiantWin
	};

	const accountId = positiveInteger(value.account_id);
	if (accountId !== undefined) player.accountId = accountId;

	const laneRole = integerInRange(value.lane_role, 0, 5);
	if (laneRole !== undefined) player.laneRole = laneRole;

	const position = integerInRange(value.position_est ?? value.position, 1, 5);
	if (position !== undefined) player.position = position;

	const name = nonEmptyString(value.personaname) ?? nonEmptyString(value.name);
	if (name) player.name = name;

	return player;
}

function parseDraftAction(value: unknown): OpenDotaDraftAction | null {
	if (!isRecord(value)) return null;

	const order = integerInRange(value.order, 0, Number.MAX_SAFE_INTEGER);
	const heroId = positiveInteger(value.hero_id);
	const team = value.team;
	const isPick = value.is_pick;
	if (order === undefined || heroId === undefined) return null;
	if (team !== 0 && team !== 1) return null;
	if (typeof isPick !== 'boolean') return null;

	return { order, isPick, heroId, team };
}

export function parseHeroConstants(value: unknown): ParsedHeroConstants {
	const rows = Array.isArray(value) ? value : isRecord(value) ? Object.values(value) : undefined;
	if (!rows) {
		throw new OpenDotaError(
			'invalid-response',
			'OpenDota hero constants response was not an object or array.'
		);
	}

	const byId = new Map<number, OpenDotaHeroConstant>();
	let skipped = 0;

	for (const row of rows) {
		const hero = parseHeroConstant(row);
		if (!hero) {
			skipped += 1;
			continue;
		}

		byId.set(hero.id, hero);
	}

	// Hero constants are required runtime data. An empty payload is not a valid
	// "no heroes" state: caching it as fresh would blank every editor for a week
	// and could overwrite a good expired row instead of falling back to it.
	if (byId.size === 0) {
		throw new OpenDotaError(
			'invalid-response',
			'OpenDota hero constants response contained no valid heroes.'
		);
	}

	const heroes = [...byId.values()].sort((a, b) => a.id - b.id);
	return { heroes, skipped };
}

function parseHeroConstant(value: unknown): OpenDotaHeroConstant | null {
	if (!isRecord(value)) return null;

	const id = positiveInteger(value.id);
	const internalName = nonEmptyString(value.name);
	const name = nonEmptyString(value.localized_name);
	if (id === undefined || !internalName || !name) return null;

	const primaryAttribute = nonEmptyString(value.primary_attr) ?? 'unknown';
	const attackType = nonEmptyString(value.attack_type);
	const image = nonEmptyString(value.img);
	const roles = Array.isArray(value.roles)
		? value.roles.filter((role): role is string => typeof role === 'string' && role.trim() !== '')
		: [];

	const hero: OpenDotaHeroConstant = { id, internalName, name, primaryAttribute, roles };
	if (attackType) hero.attackType = attackType;
	if (image) hero.image = image;

	return hero;
}

/**
 * Validates one `/heroes/{hero_id}/matchups` response.
 *
 * OpenDota's current source returns `games_played`; older payloads/examples
 * sometimes call it `games`, so both are accepted while the normalized result
 * uses one name. `hero_id` is the opposing hero and `wins` counts games won by
 * the queried hero: the API query filters player rows by `hero_id = $1` and sums
 * wins from that player's side. A malformed row is skipped rather than rejecting
 * the whole table: one bad enemy row must not erase every usable matchup for the
 * planned hero. Duplicate enemy ids are summed so a repeated row cannot
 * double-count.
 */
export function parseHeroMatchups(value: unknown, heroId: number): ParsedHeroMatchups {
	if (!Array.isArray(value)) {
		throw new OpenDotaError('invalid-response', 'OpenDota hero matchup response was not an array.');
	}

	const byEnemy = new Map<number, OpenDotaHeroMatchup>();
	let skipped = 0;

	for (const row of value) {
		if (!isRecord(row)) {
			skipped += 1;
			continue;
		}

		const enemyHeroId = positiveInteger(row.hero_id);
		const games = nonNegativeInteger(row.games_played ?? row.games);
		const wins = nonNegativeInteger(row.wins);
		if (enemyHeroId === undefined || games === undefined || wins === undefined || wins > games) {
			skipped += 1;
			continue;
		}

		const existing = byEnemy.get(enemyHeroId);
		if (existing) {
			existing.games += games;
			existing.wins += wins;
		} else {
			byEnemy.set(enemyHeroId, { enemyHeroId, games, wins });
		}
	}

	return {
		heroId,
		matchups: [...byEnemy.values()].sort((a, b) => a.enemyHeroId - b.enemyHeroId),
		skipped
	};
}

/**
 * Validates `/heroStats` into the public-match win/loss baseline used by the
 * protect scorer. Other bracket, pro, and trend fields are intentionally
 * ignored so the baseline has one explicit, documented meaning.
 */
export function parseHeroStats(value: unknown): ParsedHeroStats {
	if (!Array.isArray(value)) {
		throw new OpenDotaError('invalid-response', 'OpenDota hero stats response was not an array.');
	}

	const byId = new Map<number, OpenDotaHeroBaseline>();
	let skipped = 0;

	for (const row of value) {
		if (!isRecord(row)) {
			skipped += 1;
			continue;
		}

		const heroId = positiveInteger(row.id);
		const games = nonNegativeInteger(row.pub_pick);
		const wins = nonNegativeInteger(row.pub_win);
		if (heroId === undefined || games === undefined || wins === undefined || wins > games) {
			skipped += 1;
			continue;
		}

		byId.set(heroId, { heroId, games, wins });
	}

	if (byId.size === 0) {
		throw new OpenDotaError(
			'invalid-response',
			'OpenDota hero stats response contained no usable public baselines.'
		);
	}

	return {
		heroes: [...byId.values()].sort((a, b) => a.heroId - b.heroId),
		skipped
	};
}

function integerInRange(value: unknown, min: number, max: number): number | undefined {
	return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
		? value
		: undefined;
}

interface OptionalInteger {
	valid: boolean;
	value?: number;
}

/** Omitted means absent or `undefined`; null and wrong types are malformed. */
function optionalInteger(
	record: Record<string, unknown>,
	key: string,
	min: number
): OptionalInteger {
	const value = record[key];
	if (value === undefined) return { valid: true };

	if (typeof value !== 'number' || !Number.isInteger(value) || value < min) {
		return { valid: false };
	}

	return { valid: true, value };
}

function positiveInteger(value: unknown): number | undefined {
	return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

function nonNegativeInteger(value: unknown): number | undefined {
	return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
	return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
