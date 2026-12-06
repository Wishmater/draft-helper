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
	OpenDotaHeroConstant,
	OpenDotaMatch,
	ParsedHeroConstants,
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

	const lobbyType = integerAtLeast(value.lobby_type, -1);
	if (lobbyType !== undefined) match.lobbyType = lobbyType;

	const gameMode = integerAtLeast(value.game_mode, 0);
	if (gameMode !== undefined) match.gameMode = gameMode;

	const leagueId = integerAtLeast(value.leagueid, 0);
	if (leagueId !== undefined) match.leagueId = leagueId;

	return match;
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
	let malformed = 0;

	for (const row of rows) {
		const hero = parseHeroConstant(row);
		if (!hero) {
			skipped += 1;
			malformed += 1;
			continue;
		}

		byId.set(hero.id, hero);
	}

	if (byId.size === 0 && malformed > 0) {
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

function integerInRange(value: unknown, min: number, max: number): number | undefined {
	return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
		? value
		: undefined;
}

function integerAtLeast(value: unknown, min: number): number | undefined {
	return typeof value === 'number' && Number.isInteger(value) && value >= min ? value : undefined;
}

function positiveInteger(value: unknown): number | undefined {
	return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
	return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
