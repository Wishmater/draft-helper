/**
 * Pure workspace serialization, validation, and migration.
 *
 * This module never touches `localStorage`, so it can run in Node tests and on
 * the server. The browser adapter lives in `storage.ts`.
 *
 * Schema 3 separates global player identities from competition-specific team
 * memberships. Schema 2 stored a side and one position on each player, which
 * works for a single manual matchup but cannot represent one player appearing
 * for different teams across seasons.
 */

import type { DraftPosition, SeriesStatus } from '../../domain/types';
import { findHero } from '../../domain/heroes';
import type {
	CompetitionContext,
	CounterOverride,
	CounterRule,
	PickPreference,
	PreferenceSource,
	TeamMembership,
	Workspace,
	WorkspaceDataSource,
	WorkspaceMatchup,
	WorkspacePlayer,
	WorkspaceSeries,
	WorkspaceTeam
} from '../../domain/workspace';

export const WORKSPACE_SCHEMA_VERSION = 3;

export interface WorkspaceParseSuccess {
	ok: true;
	workspace: Workspace;
	warnings: string[];
	migratedFrom?: number;
}

export interface WorkspaceParseFailure {
	ok: false;
	warnings: string[];
}

export type WorkspaceParseResult = WorkspaceParseSuccess | WorkspaceParseFailure;

export interface WorkspaceCreateOptions {
	id?: string;
	name?: string;
	now?: Date | string;
}

export interface WorkspaceParseOptions {
	now?: Date | string;
}

const PREFERENCE_SOURCES: readonly PreferenceSource[] = ['manual', 'league', 'pub'];
const WORKSPACE_DATA_SOURCES: readonly WorkspaceDataSource[] = ['manual', 'ggd2l'];
const DRAFT_POSITIONS: readonly DraftPosition[] = [1, 2, 3, 4, 5];
const SERIES_STATUSES: readonly SeriesStatus[] = ['upcoming', 'completed', 'live', 'unknown'];
const MANUAL_CONTEXT_ID = 'context-manual';
const MANUAL_MATCHUP_ID = 'matchup-manual';
const OUR_TEAM_ID = 'team-our';
const OPPONENT_TEAM_ID = 'team-opponent';

type MigrationContext = { now: string };

type WorkspaceMigration = (
	raw: Record<string, unknown>,
	context: MigrationContext,
	warnings: string[]
) => Record<string, unknown>;

/**
 * Schema 0 is the unversioned draft shape used before persistence was
 * formalized: preferences and counter rules may exist, but there is no schema
 * version, override list, or workspace metadata. Migration keeps those records
 * and fills the missing fields before normal validation.
 *
 * Schema 1 was created by Task 04's first manual UI, which numbered heroes
 * sequentially instead of using canonical OpenDota ids. Version 2 remaps the
 * affected references; see TASK04_HERO_ID_REMAP.
 *
 * Schema 2 stored a side and one position on each player. Version 3 moves them
 * into a team membership and makes player identity global.
 */
const MIGRATIONS: Record<number, WorkspaceMigration> = {
	0: migrateUnversionedWorkspace,
	1: migrateTask04HeroIds,
	2: migrateTask04WorkspaceToGlobalPlayers
};

/**
 * Hero ids 115-127 in the first Task 04 catalogue were sequential slots, not
 * canonical OpenDota ids. Every affected reference must be remapped before the
 * report is rendered. Early ids (through Monkey King at 114) already matched.
 */
const TASK04_HERO_ID_REMAP: Readonly<Record<number, number>> = {
	115: 119, // Dark Willow
	116: 120, // Pangolier
	117: 121, // Grimstroke
	118: 123, // Hoodwink
	119: 126, // Void Spirit
	120: 128, // Snapfire
	121: 129, // Mars
	122: 135, // Dawnbreaker
	123: 136, // Marci
	124: 137, // Primal Beast
	125: 138, // Muerta
	126: 131, // Ring Master
	127: 145 // Kez
};

export function createEmptyWorkspace(options: WorkspaceCreateOptions = {}): Workspace {
	const now = toIsoString(options.now);
	const id = options.id ?? createId('workspace');

	return {
		schemaVersion: WORKSPACE_SCHEMA_VERSION,
		id,
		name: options.name ?? 'Untitled workspace',
		createdAt: now,
		updatedAt: now,
		players: [],
		contexts: [
			{
				id: MANUAL_CONTEXT_ID,
				source: 'manual',
				name: 'Manual'
			}
		],
		teams: [],
		memberships: [],
		matchups: [
			{
				id: MANUAL_MATCHUP_ID,
				contextId: MANUAL_CONTEXT_ID
			}
		],
		activeMatchupId: MANUAL_MATCHUP_ID,
		preferences: [],
		counterRules: [],
		counterOverrides: []
	};
}

export function serializeWorkspace(workspace: Workspace): string {
	return JSON.stringify(workspace);
}

export function parseStoredWorkspace(
	serialized: string | null | undefined,
	options: WorkspaceParseOptions = {}
): WorkspaceParseResult {
	if (serialized === null || serialized === undefined || serialized.trim() === '') {
		return { ok: false, warnings: ['No workspace data was found.'] };
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(serialized);
	} catch {
		return { ok: false, warnings: ['Workspace data is not valid JSON.'] };
	}

	if (!isRecord(parsed)) {
		return { ok: false, warnings: ['Workspace data must be a JSON object.'] };
	}

	const rawVersion = parsed.schemaVersion;
	let version: number;
	if (rawVersion === undefined) {
		version = 0;
	} else if (typeof rawVersion === 'number' && Number.isInteger(rawVersion) && rawVersion >= 0) {
		version = rawVersion;
	} else {
		return { ok: false, warnings: ['Workspace schema version is invalid.'] };
	}

	if (version > WORKSPACE_SCHEMA_VERSION) {
		return {
			ok: false,
			warnings: [
				`Workspace schema version ${version} is newer than this app supports (${WORKSPACE_SCHEMA_VERSION}).`
			]
		};
	}

	const warnings: string[] = [];
	const migratedFrom = version < WORKSPACE_SCHEMA_VERSION ? version : undefined;
	const context: MigrationContext = { now: toIsoString(options.now) };
	let migrated: Record<string, unknown> = parsed;

	while (version < WORKSPACE_SCHEMA_VERSION) {
		const migration = MIGRATIONS[version];
		if (!migration) {
			return {
				ok: false,
				warnings: [...warnings, `No migration exists from workspace schema version ${version}.`]
			};
		}

		migrated = migration(migrated, context, warnings);
		version += 1;
	}

	migrated.schemaVersion = WORKSPACE_SCHEMA_VERSION;
	const workspace = normalizeWorkspace(migrated, context, warnings);

	return { ok: true, workspace, warnings, migratedFrom };
}

function migrateUnversionedWorkspace(
	raw: Record<string, unknown>,
	context: MigrationContext,
	warnings: string[]
): Record<string, unknown> {
	warnings.push('Migrated an unversioned workspace to schema version 1.');

	return {
		...raw,
		schemaVersion: 1,
		id: asNonEmptyString(raw.id) ?? 'workspace',
		name: asNonEmptyString(raw.name) ?? 'Recovered workspace',
		createdAt: asNonEmptyString(raw.createdAt) ?? context.now,
		updatedAt: asNonEmptyString(raw.updatedAt) ?? context.now,
		players: Array.isArray(raw.players) ? raw.players : [],
		preferences: migrateLegacyPreferences(raw.preferences),
		counterRules: migrateLegacyCounterRules(raw.counterRules),
		counterOverrides: Array.isArray(raw.counterOverrides) ? raw.counterOverrides : []
	};
}

function migrateLegacyPreferences(value: unknown): unknown[] {
	if (!Array.isArray(value)) return [];

	const entries: unknown[] = value;
	return entries.map((entry, index) => {
		if (!isRecord(entry)) return entry;

		return {
			...entry,
			id: asNonEmptyString(entry.id) ?? `preference-${index}`,
			source: asPreferenceSource(entry.source) ?? 'manual',
			order: typeof entry.order === 'number' && Number.isFinite(entry.order) ? entry.order : index
		};
	});
}

function migrateLegacyCounterRules(value: unknown): unknown[] {
	if (!Array.isArray(value)) return [];

	const entries: unknown[] = value;
	return entries.map((entry, index) => {
		if (!isRecord(entry)) return entry;

		return {
			...entry,
			id: asNonEmptyString(entry.id) ?? `counter-rule-${index}`,
			order: typeof entry.order === 'number' && Number.isFinite(entry.order) ? entry.order : index
		};
	});
}

function migrateTask04HeroIds(
	raw: Record<string, unknown>,
	_context: MigrationContext,
	warnings: string[]
): Record<string, unknown> {
	let remapped = 0;

	const preferences = mapRawRecords(raw.preferences, (entry) => {
		const heroId = asNonNegativeInteger(entry.heroId);
		if (heroId === undefined) return entry;

		const canonicalId = TASK04_HERO_ID_REMAP[heroId] ?? heroId;
		if (canonicalId !== heroId) remapped += 1;

		const hero = findHero(canonicalId);
		return {
			...entry,
			heroId: canonicalId,
			...(hero ? { heroName: hero.name } : {})
		};
	});

	const counterRules = mapRawRecords(raw.counterRules, (entry) => {
		let next = entry;

		const plannedHeroId = asNonNegativeInteger(entry.plannedHeroId);
		if (plannedHeroId !== undefined) {
			const canonicalId = TASK04_HERO_ID_REMAP[plannedHeroId] ?? plannedHeroId;
			if (canonicalId !== plannedHeroId) remapped += 1;

			const hero = findHero(canonicalId);
			next = {
				...next,
				plannedHeroId: canonicalId,
				...(hero ? { plannedHeroName: hero.name } : {})
			};
		}

		const enemyHeroId = asNonNegativeInteger(entry.enemyHeroId);
		if (enemyHeroId !== undefined) {
			const canonicalId = TASK04_HERO_ID_REMAP[enemyHeroId] ?? enemyHeroId;
			if (canonicalId !== enemyHeroId) remapped += 1;

			const hero = findHero(canonicalId);
			next = {
				...next,
				enemyHeroId: canonicalId,
				...(hero ? { enemyHeroName: hero.name } : {})
			};
		}

		return next;
	});

	const counterOverrides = mapRawRecords(raw.counterOverrides, (entry) => {
		let next = entry;

		const plannedHeroId = asNonNegativeInteger(entry.plannedHeroId);
		if (plannedHeroId !== undefined) {
			const canonicalId = TASK04_HERO_ID_REMAP[plannedHeroId] ?? plannedHeroId;
			if (canonicalId !== plannedHeroId) remapped += 1;
			next = { ...next, plannedHeroId: canonicalId };
		}

		const enemyHeroId = asNonNegativeInteger(entry.enemyHeroId);
		if (enemyHeroId !== undefined) {
			const canonicalId = TASK04_HERO_ID_REMAP[enemyHeroId] ?? enemyHeroId;
			if (canonicalId !== enemyHeroId) remapped += 1;
			next = { ...next, enemyHeroId: canonicalId };
		}

		return next;
	});

	if (remapped > 0) {
		warnings.push(
			`Updated ${remapped} Task 04 hero reference${remapped === 1 ? '' : 's'} to canonical OpenDota ids.`
		);
	}

	return {
		...raw,
		schemaVersion: 2,
		preferences,
		counterRules,
		counterOverrides
	};
}

function migrateTask04WorkspaceToGlobalPlayers(
	raw: Record<string, unknown>,
	_context: MigrationContext,
	warnings: string[]
): Record<string, unknown> {
	const rawPlayers = Array.isArray(raw.players) ? raw.players : [];
	const players: Record<string, unknown>[] = [];
	const memberships: Record<string, unknown>[] = [];

	for (const entry of rawPlayers) {
		if (!isRecord(entry)) continue;

		const id = asNonEmptyString(entry.id);
		const name = asNonEmptyString(entry.name);
		const side = entry.side === 'us' || entry.side === 'opponent' ? entry.side : undefined;
		if (!id || !name || !side) continue;

		players.push({
			id,
			name,
			...(asNonEmptyString(entry.ggd2lPlayerId)
				? { ggd2lPlayerId: asNonEmptyString(entry.ggd2lPlayerId) }
				: {}),
			...(asNonNegativeInteger(entry.openDotaAccountId) !== undefined
				? { openDotaAccountId: asNonNegativeInteger(entry.openDotaAccountId) }
				: {}),
			...(asNonEmptyString(entry.note) ? { note: asNonEmptyString(entry.note) } : {})
		});
		memberships.push({
			id: `membership-${id}`,
			playerId: id,
			teamId: side === 'us' ? OUR_TEAM_ID : OPPONENT_TEAM_ID,
			contextId: MANUAL_CONTEXT_ID,
			...(asDraftPosition(entry.position) !== undefined
				? { position: asDraftPosition(entry.position) }
				: {}),
			source: 'manual'
		});
	}

	const hasOurPlayers = memberships.some((entry) => entry.teamId === OUR_TEAM_ID);
	const hasOpponentPlayers = memberships.some((entry) => entry.teamId === OPPONENT_TEAM_ID);
	const ourTeam =
		migrateLegacyTeam(raw.ourTeam, OUR_TEAM_ID) ?? (hasOurPlayers ? { id: OUR_TEAM_ID } : null);
	const opponentTeam =
		migrateLegacyTeam(raw.opponentTeam, OPPONENT_TEAM_ID) ??
		(hasOpponentPlayers ? { id: OPPONENT_TEAM_ID } : null);
	const teams = [ourTeam, opponentTeam].filter((team): team is WorkspaceTeam => team !== null);
	const nextSeries = normalizeSeries(raw.nextSeries, []);

	const matchup: WorkspaceMatchup = {
		id: MANUAL_MATCHUP_ID,
		contextId: MANUAL_CONTEXT_ID,
		...(ourTeam ? { ourTeamId: OUR_TEAM_ID } : {}),
		...(opponentTeam ? { opponentTeamId: OPPONENT_TEAM_ID } : {}),
		...(nextSeries ? { nextSeries } : {})
	};

	warnings.push(
		'Migrated schema 2 players into global identities and competition-specific team memberships.'
	);

	return {
		schemaVersion: 3,
		id: raw.id,
		name: raw.name,
		createdAt: raw.createdAt,
		updatedAt: raw.updatedAt,
		players,
		contexts: [
			{
				id: MANUAL_CONTEXT_ID,
				source: 'manual',
				name: 'Manual'
			}
		],
		teams,
		memberships,
		matchups: [matchup],
		activeMatchupId: MANUAL_MATCHUP_ID,
		preferences: raw.preferences,
		counterRules: raw.counterRules,
		counterOverrides: raw.counterOverrides
	};
}

function migrateLegacyTeam(value: unknown, id: string): WorkspaceTeam | null {
	if (!isRecord(value)) return null;

	const sourceId = asNonEmptyString(value.id);
	const name = asNonEmptyString(value.name);
	const url = asNonEmptyString(value.url);
	if (!sourceId && !name && !url) return null;

	return {
		id,
		...(sourceId ? { sourceId } : {}),
		...(name ? { name } : {}),
		...(url ? { url } : {})
	};
}

function mapRawRecords(
	value: unknown,
	map: (entry: Record<string, unknown>) => Record<string, unknown>
): unknown {
	if (!Array.isArray(value)) return value;

	const entries = value as unknown[];
	return entries.map((entry) => (isRecord(entry) ? map(entry) : entry));
}

function normalizeWorkspace(
	raw: Record<string, unknown>,
	context: MigrationContext,
	warnings: string[]
): Workspace {
	const players = normalizeCollection(raw.players, 'players', warnings, normalizePlayer);
	const contexts = normalizeCollection(raw.contexts, 'contexts', warnings, normalizeContext);
	const teams = normalizeCollection(raw.teams, 'teams', warnings, normalizeTeam);
	const memberships = normalizeCollection(
		raw.memberships,
		'memberships',
		warnings,
		normalizeMembership
	).filter((membership) => {
		const valid =
			players.some((player) => player.id === membership.playerId) &&
			teams.some((team) => team.id === membership.teamId) &&
			contexts.some((entry) => entry.id === membership.contextId);
		if (!valid) {
			warnings.push(
				`Dropped a membership referencing a missing player, team, or competition context.`
			);
		}
		return valid;
	});
	const matchups = normalizeCollection(raw.matchups, 'matchups', warnings, normalizeMatchup);
	const activeMatchupId = asNonEmptyString(raw.activeMatchupId);
	const active =
		matchups.find((matchup) => matchup.id === activeMatchupId)?.id ?? matchups[0]?.id ?? undefined;

	const workspace: Workspace = {
		schemaVersion: WORKSPACE_SCHEMA_VERSION,
		id: asNonEmptyString(raw.id) ?? 'workspace',
		name: asNonEmptyString(raw.name) ?? 'Untitled workspace',
		createdAt: asNonEmptyString(raw.createdAt) ?? context.now,
		updatedAt: asNonEmptyString(raw.updatedAt) ?? context.now,
		players,
		contexts,
		teams,
		memberships,
		matchups,
		preferences: normalizeCollection(raw.preferences, 'preferences', warnings, normalizePreference),
		counterRules: normalizeCollection(
			raw.counterRules,
			'counterRules',
			warnings,
			normalizeCounterRule
		),
		counterOverrides: normalizeCollection(
			raw.counterOverrides,
			'counterOverrides',
			warnings,
			normalizeCounterOverride
		)
	};

	if (active) workspace.activeMatchupId = active;
	return workspace;
}

function normalizeCollection<T>(
	value: unknown,
	label: string,
	warnings: string[],
	normalize: (entry: unknown, index: number, warnings: string[]) => T | null
): T[] {
	if (value === undefined) return [];

	if (!Array.isArray(value)) {
		warnings.push(`${label} was not an array; using an empty list.`);
		return [];
	}

	const entries: T[] = [];
	value.forEach((entry, index) => {
		const normalized = normalize(entry, index, warnings);
		if (normalized) entries.push(normalized);
	});

	return entries;
}

function normalizePlayer(
	value: unknown,
	index: number,
	warnings: string[]
): WorkspacePlayer | null {
	if (!isRecord(value)) {
		warnings.push(`players[${index}] was not an object and was dropped.`);
		return null;
	}

	const id = asNonEmptyString(value.id);
	const name = asNonEmptyString(value.name);
	if (!id || !name) {
		warnings.push(`players[${index}] is missing a valid id or name and was dropped.`);
		return null;
	}

	const player: WorkspacePlayer = { id, name };
	assignOptionalString(value.ggd2lPlayerId, (text) => {
		player.ggd2lPlayerId = text;
	});
	assignOpenDotaId(
		value.openDotaAccountId,
		`players[${index}].openDotaAccountId`,
		warnings,
		(accountId) => {
			player.openDotaAccountId = accountId;
		}
	);
	assignOptionalString(value.note, (text) => {
		player.note = text;
	});

	return player;
}

function normalizeContext(
	value: unknown,
	index: number,
	warnings: string[]
): CompetitionContext | null {
	if (!isRecord(value)) {
		warnings.push(`contexts[${index}] was not an object and was dropped.`);
		return null;
	}

	const id = asNonEmptyString(value.id);
	const source = WORKSPACE_DATA_SOURCES.find((candidate) => candidate === value.source);
	if (!id || !source) {
		warnings.push(`contexts[${index}] is missing a valid id or source and was dropped.`);
		return null;
	}

	const context: CompetitionContext = { id, source };
	assignOptionalString(value.sourceId, (text) => {
		context.sourceId = text;
	});
	assignOptionalString(value.name, (text) => {
		context.name = text;
	});
	assignOptionalString(value.url, (text) => {
		context.url = text;
	});
	assignOptionalString(value.importedAt, (text) => {
		context.importedAt = text;
	});
	return context;
}

function normalizeTeam(value: unknown, index: number, warnings: string[]): WorkspaceTeam | null {
	if (!isRecord(value)) {
		warnings.push(`teams[${index}] was not an object and was dropped.`);
		return null;
	}

	const id = asNonEmptyString(value.id);
	if (!id) {
		warnings.push(`teams[${index}] is missing a valid id and was dropped.`);
		return null;
	}

	const team: WorkspaceTeam = { id };
	assignOptionalString(value.sourceId, (text) => {
		team.sourceId = text;
	});
	assignOptionalString(value.name, (text) => {
		team.name = text;
	});
	assignOptionalString(value.url, (text) => {
		team.url = text;
	});
	return team;
}

function normalizeMembership(
	value: unknown,
	index: number,
	warnings: string[]
): TeamMembership | null {
	if (!isRecord(value)) {
		warnings.push(`memberships[${index}] was not an object and was dropped.`);
		return null;
	}

	const id = asNonEmptyString(value.id);
	const playerId = asNonEmptyString(value.playerId);
	const teamId = asNonEmptyString(value.teamId);
	const contextId = asNonEmptyString(value.contextId);
	const source = WORKSPACE_DATA_SOURCES.find((candidate) => candidate === value.source);
	if (!id || !playerId || !teamId || !contextId || !source) {
		warnings.push(
			`memberships[${index}] is missing a valid id, player, team, context, or source and was dropped.`
		);
		return null;
	}

	const membership: TeamMembership = { id, playerId, teamId, contextId, source };
	assignPosition(value.position, `memberships[${index}].position`, warnings, (position) => {
		membership.position = position;
	});
	assignOptionalString(value.importedAt, (text) => {
		membership.importedAt = text;
	});
	return membership;
}

function normalizeMatchup(
	value: unknown,
	index: number,
	warnings: string[]
): WorkspaceMatchup | null {
	if (!isRecord(value)) {
		warnings.push(`matchups[${index}] was not an object and was dropped.`);
		return null;
	}

	const id = asNonEmptyString(value.id);
	if (!id) {
		warnings.push(`matchups[${index}] is missing a valid id and was dropped.`);
		return null;
	}

	const matchup: WorkspaceMatchup = { id };
	assignOptionalString(value.contextId, (text) => {
		matchup.contextId = text;
	});
	assignOptionalString(value.ourTeamId, (text) => {
		matchup.ourTeamId = text;
	});
	assignOptionalString(value.opponentTeamId, (text) => {
		matchup.opponentTeamId = text;
	});
	assignOptionalString(value.importedAt, (text) => {
		matchup.importedAt = text;
	});
	const nextSeries = normalizeSeries(value.nextSeries, warnings);
	if (nextSeries) matchup.nextSeries = nextSeries;
	return matchup;
}

function normalizePreference(
	value: unknown,
	index: number,
	warnings: string[]
): PickPreference | null {
	if (!isRecord(value)) {
		warnings.push(`preferences[${index}] was not an object and was dropped.`);
		return null;
	}

	const id = asNonEmptyString(value.id);
	const playerId = asNonEmptyString(value.playerId);
	const position = asDraftPosition(value.position);
	const heroId = asNonNegativeInteger(value.heroId);
	const order = asFiniteNumber(value.order);
	const source = asPreferenceSource(value.source);

	if (!id || !playerId || position === undefined || heroId === undefined || !source) {
		warnings.push(
			`preferences[${index}] is missing a valid id, player, position, hero, or source and was dropped.`
		);
		return null;
	}

	if (order === undefined) {
		warnings.push(`preferences[${index}] has an invalid order and was dropped.`);
		return null;
	}

	const preference: PickPreference = { id, playerId, position, heroId, order, source };
	assignOptionalString(value.heroName, (text) => {
		preference.heroName = text;
	});
	assignOptionalString(value.note, (text) => {
		preference.note = text;
	});
	if (value.excluded !== undefined) {
		if (typeof value.excluded === 'boolean') {
			preference.excluded = value.excluded;
		} else {
			warnings.push(`preferences[${index}].excluded was not a boolean and was ignored.`);
		}
	}

	return preference;
}

function normalizeCounterRule(
	value: unknown,
	index: number,
	warnings: string[]
): CounterRule | null {
	if (!isRecord(value)) {
		warnings.push(`counterRules[${index}] was not an object and was dropped.`);
		return null;
	}

	const id = asNonEmptyString(value.id);
	const plannedHeroId = asNonNegativeInteger(value.plannedHeroId);
	const enemyHeroId = asNonNegativeInteger(value.enemyHeroId);
	const order = asFiniteNumber(value.order);

	if (!id || plannedHeroId === undefined || enemyHeroId === undefined || order === undefined) {
		warnings.push(
			`counterRules[${index}] is missing a valid id, planned hero, enemy hero, or order and was dropped.`
		);
		return null;
	}

	const rule: CounterRule = { id, plannedHeroId, enemyHeroId, order };
	assignOptionalString(value.plannedHeroName, (text) => {
		rule.plannedHeroName = text;
	});
	assignOptionalString(value.enemyHeroName, (text) => {
		rule.enemyHeroName = text;
	});
	assignOptionalString(value.note, (text) => {
		rule.note = text;
	});

	return rule;
}

function normalizeCounterOverride(
	value: unknown,
	index: number,
	warnings: string[]
): CounterOverride | null {
	if (!isRecord(value)) {
		warnings.push(`counterOverrides[${index}] was not an object and was dropped.`);
		return null;
	}

	const id = asNonEmptyString(value.id);
	const plannedHeroId = asNonNegativeInteger(value.plannedHeroId);
	const enemyHeroId = asNonNegativeInteger(value.enemyHeroId);

	if (!id || plannedHeroId === undefined || enemyHeroId === undefined) {
		warnings.push(
			`counterOverrides[${index}] is missing a valid id, planned hero, or enemy hero and was dropped.`
		);
		return null;
	}

	const override: CounterOverride = { id, plannedHeroId, enemyHeroId };
	assignOptionalString(value.note, (text) => {
		override.note = text;
	});

	return override;
}

function normalizeSeries(value: unknown, warnings: string[]): WorkspaceSeries | undefined {
	if (value === undefined) return undefined;

	if (!isRecord(value)) {
		warnings.push('nextSeries was not an object and was ignored.');
		return undefined;
	}

	const series: WorkspaceSeries = {};
	assignOptionalString(value.id, (text) => {
		series.id = text;
	});
	assignOptionalString(value.url, (text) => {
		series.url = text;
	});
	assignOptionalString(value.label, (text) => {
		series.label = text;
	});
	assignOptionalString(value.scheduledAt, (text) => {
		series.scheduledAt = text;
	});
	if (value.status !== undefined) {
		if (isSeriesStatus(value.status)) {
			series.status = value.status;
		} else {
			warnings.push('nextSeries.status was invalid and was ignored.');
		}
	}

	return series.id || series.url || series.label || series.scheduledAt || series.status
		? series
		: undefined;
}

function assignPosition(
	value: unknown,
	label: string,
	warnings: string[],
	assign: (position: DraftPosition) => void
): void {
	if (value === undefined) return;

	const position = asDraftPosition(value);
	if (position === undefined) {
		warnings.push(`${label} was invalid and was ignored.`);
		return;
	}

	assign(position);
}

function assignOptionalString(value: unknown, assign: (text: string) => void): void {
	const text = asNonEmptyString(value);
	if (text) assign(text);
}

function assignOpenDotaId(
	value: unknown,
	label: string,
	warnings: string[],
	assign: (accountId: number) => void
): void {
	if (value === undefined) return;

	const accountId = asNonNegativeInteger(value);
	if (accountId === undefined) {
		warnings.push(`${label} was invalid and was ignored.`);
		return;
	}

	assign(accountId);
}

function asPreferenceSource(value: unknown): PreferenceSource | undefined {
	return PREFERENCE_SOURCES.find((source) => source === value);
}

function asDraftPosition(value: unknown): DraftPosition | undefined {
	return DRAFT_POSITIONS.find((position) => position === value);
}

function isSeriesStatus(value: unknown): value is SeriesStatus {
	return SERIES_STATUSES.some((status) => status === value);
}

function asFiniteNumber(value: unknown): number | undefined {
	return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function asNonNegativeInteger(value: unknown): number | undefined {
	return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}

function asNonEmptyString(value: unknown): string | undefined {
	return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toIsoString(value: Date | string | undefined): string {
	if (typeof value === 'string') return value;
	return (value ?? new Date()).toISOString();
}

function createId(prefix: string): string {
	const uuid = globalThis.crypto?.randomUUID?.();
	if (uuid) return `${prefix}-${uuid}`;

	return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
