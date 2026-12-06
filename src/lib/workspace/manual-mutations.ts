/**
 * Pure manual workspace edits.
 *
 * The browser store wraps these functions with timestamping and persistence.
 * Keeping them pure makes ordering rules and precedence testable in Node, and
 * every no-op returns the original workspace so callers can skip a save.
 */

import type {
	CounterOverride,
	CounterRule,
	DraftPosition,
	PickPreference,
	Workspace,
	WorkspacePlayer,
	WorkspaceSide
} from '../domain/workspace';
import { DRAFT_POSITIONS } from '../domain/positions';

export interface HeroChoice {
	id: number;
	name?: string;
}

export type PlayerPatch = Partial<
	Pick<WorkspacePlayer, 'name' | 'position' | 'ggd2lPlayerId' | 'openDotaAccountId' | 'note'>
>;

export type MoveDirection = 'up' | 'down';

const MAX_PLAYERS_PER_SIDE = 5;

/** ISO timestamp for store-level updates (kept outside rune files for Svelte's Date lint). */
export function currentTimestamp(): string {
	return new Date().toISOString();
}

export function addPlayer(workspace: Workspace, side: WorkspaceSide): Workspace {
	const sidePlayers = workspace.players.filter((player) => player.side === side);
	if (sidePlayers.length >= MAX_PLAYERS_PER_SIDE) return workspace;

	const usedPositions = new Set(sidePlayers.map((player) => player.position));
	const position =
		DRAFT_POSITIONS.find((candidate) => !usedPositions.has(candidate)) ??
		DRAFT_POSITIONS[sidePlayers.length] ??
		5;
	const number = sidePlayers.length + 1;
	const prefix = side === 'us' ? 'Our player' : 'Opponent player';

	return {
		...workspace,
		players: [
			...workspace.players,
			{
				id: createId('player'),
				name: `${prefix} ${number}`,
				side,
				position
			}
		]
	};
}

export function updatePlayer(
	workspace: Workspace,
	playerId: string,
	patch: PlayerPatch
): Workspace {
	const current = workspace.players.find((player) => player.id === playerId);
	if (!current) return workspace;

	const nextPatch: PlayerPatch = { ...patch };
	if (nextPatch.name !== undefined) {
		nextPatch.name = nextPatch.name.trim() || current.name;
	}

	let preferences = workspace.preferences;
	if (nextPatch.position !== undefined && nextPatch.position !== current.position) {
		const position = nextPatch.position;
		preferences = preferences.map((preference) =>
			preference.playerId === playerId ? { ...preference, position } : preference
		);
	}

	return {
		...workspace,
		players: workspace.players.map((player) =>
			player.id === playerId ? { ...player, ...nextPatch } : player
		),
		preferences
	};
}

export function removePlayer(workspace: Workspace, playerId: string): Workspace {
	if (!workspace.players.some((player) => player.id === playerId)) return workspace;

	return {
		...workspace,
		players: workspace.players.filter((player) => player.id !== playerId),
		preferences: workspace.preferences.filter((preference) => preference.playerId !== playerId)
	};
}

export function addPreference(workspace: Workspace, playerId: string, hero: HeroChoice): Workspace {
	const player = workspace.players.find((candidate) => candidate.id === playerId);
	if (!player || player.position === undefined) return workspace;

	const existing = workspace.preferences.find(
		(preference) => preference.playerId === playerId && preference.heroId === hero.id
	);

	if (existing) {
		if (!existing.excluded) return workspace;

		return {
			...workspace,
			preferences: workspace.preferences.map((preference) =>
				preference.id === existing.id
					? {
							...preference,
							excluded: false,
							position: player.position as DraftPosition,
							order: nextOrder(
								workspace.preferences.filter(
									(entry) =>
										entry.playerId === playerId &&
										entry.position === player.position &&
										!entry.excluded
								)
							),
							heroName: preference.heroName ?? hero.name
						}
					: preference
			)
		};
	}

	return {
		...workspace,
		preferences: [
			...workspace.preferences,
			{
				id: createId('preference'),
				playerId,
				position: player.position,
				heroId: hero.id,
				heroName: hero.name,
				order: nextOrder(
					workspace.preferences.filter(
						(entry) => entry.playerId === playerId && entry.position === player.position
					)
				),
				source: 'manual'
			}
		]
	};
}

export function updatePreferenceNote(
	workspace: Workspace,
	preferenceId: string,
	note: string
): Workspace {
	return mapPreference(workspace, preferenceId, (preference) => ({
		...preference,
		note: note.trim() || undefined
	}));
}

export function setPreferenceExcluded(
	workspace: Workspace,
	preferenceId: string,
	excluded: boolean
): Workspace {
	const preference = workspace.preferences.find((entry) => entry.id === preferenceId);
	if (!preference || (preference.excluded === true) === excluded) return workspace;

	if (excluded) {
		return mapPreference(workspace, preferenceId, (entry) => ({ ...entry, excluded: true }));
	}

	return mapPreference(workspace, preferenceId, (entry) => ({
		...entry,
		excluded: false,
		order: nextOrder(
			workspace.preferences.filter(
				(candidate) =>
					candidate.id !== preferenceId &&
					candidate.playerId === entry.playerId &&
					candidate.position === entry.position &&
					!candidate.excluded
			)
		)
	}));
}

export function movePreference(
	workspace: Workspace,
	preferenceId: string,
	direction: MoveDirection
): Workspace {
	const target = workspace.preferences.find((preference) => preference.id === preferenceId);
	if (!target || target.excluded) return workspace;

	const list = sortOrdered(
		workspace.preferences.filter(
			(preference) =>
				!preference.excluded &&
				preference.playerId === target.playerId &&
				preference.position === target.position
		)
	);
	const moved = moveWithin(list, (entry) => entry.id === preferenceId, direction);
	if (!moved) return workspace;

	const orders = new Map(moved.map((entry, index) => [entry.id, index]));
	return {
		...workspace,
		preferences: workspace.preferences.map((preference) =>
			orders.has(preference.id)
				? { ...preference, order: orders.get(preference.id) as number }
				: preference
		)
	};
}

export function removePreference(workspace: Workspace, preferenceId: string): Workspace {
	if (!workspace.preferences.some((preference) => preference.id === preferenceId)) {
		return workspace;
	}

	return {
		...workspace,
		preferences: workspace.preferences.filter((preference) => preference.id !== preferenceId)
	};
}

export function addCounterRule(
	workspace: Workspace,
	plannedHero: HeroChoice,
	enemyHero: HeroChoice
): Workspace {
	const duplicate = workspace.counterRules.some(
		(rule) => rule.plannedHeroId === plannedHero.id && rule.enemyHeroId === enemyHero.id
	);
	if (duplicate) return workspace;

	return {
		...workspace,
		counterRules: [
			...workspace.counterRules,
			{
				id: createId('counter-rule'),
				plannedHeroId: plannedHero.id,
				plannedHeroName: plannedHero.name,
				enemyHeroId: enemyHero.id,
				enemyHeroName: enemyHero.name,
				order: nextOrder(
					workspace.counterRules.filter((rule) => rule.plannedHeroId === plannedHero.id)
				)
			}
		]
	};
}

export function updateCounterRuleNote(
	workspace: Workspace,
	ruleId: string,
	note: string
): Workspace {
	return mapCounterRule(workspace, ruleId, (rule) => ({
		...rule,
		note: note.trim() || undefined
	}));
}

export function moveCounterRule(
	workspace: Workspace,
	ruleId: string,
	direction: MoveDirection
): Workspace {
	const target = workspace.counterRules.find((rule) => rule.id === ruleId);
	if (!target) return workspace;

	const list = sortOrdered(
		workspace.counterRules.filter((rule) => rule.plannedHeroId === target.plannedHeroId)
	);
	const moved = moveWithin(list, (rule) => rule.id === ruleId, direction);
	if (!moved) return workspace;

	const orders = new Map(moved.map((rule, index) => [rule.id, index]));
	return {
		...workspace,
		counterRules: workspace.counterRules.map((rule) =>
			orders.has(rule.id) ? { ...rule, order: orders.get(rule.id) as number } : rule
		)
	};
}

export function removeCounterRule(workspace: Workspace, ruleId: string): Workspace {
	if (!workspace.counterRules.some((rule) => rule.id === ruleId)) return workspace;

	return {
		...workspace,
		counterRules: workspace.counterRules.filter((rule) => rule.id !== ruleId)
	};
}

export function addCounterOverride(
	workspace: Workspace,
	plannedHero: HeroChoice,
	enemyHero: HeroChoice
): Workspace {
	const duplicate = workspace.counterOverrides.some(
		(override) => override.plannedHeroId === plannedHero.id && override.enemyHeroId === enemyHero.id
	);
	if (duplicate) return workspace;

	return {
		...workspace,
		counterOverrides: [
			...workspace.counterOverrides,
			{
				id: createId('counter-override'),
				plannedHeroId: plannedHero.id,
				enemyHeroId: enemyHero.id
			}
		]
	};
}

export function updateCounterOverrideNote(
	workspace: Workspace,
	overrideId: string,
	note: string
): Workspace {
	return mapCounterOverride(workspace, overrideId, (override) => ({
		...override,
		note: note.trim() || undefined
	}));
}

export function removeCounterOverride(workspace: Workspace, overrideId: string): Workspace {
	if (!workspace.counterOverrides.some((override) => override.id === overrideId)) {
		return workspace;
	}

	return {
		...workspace,
		counterOverrides: workspace.counterOverrides.filter((override) => override.id !== overrideId)
	};
}

export function setWorkspaceName(workspace: Workspace, name: string): Workspace {
	const trimmed = name.trim();
	if (!trimmed || trimmed === workspace.name) return workspace;
	return { ...workspace, name: trimmed };
}

export function setTeamName(workspace: Workspace, side: WorkspaceSide, name: string): Workspace {
	const trimmed = name.trim();

	if (side === 'us') {
		const team = { ...workspace.ourTeam, name: trimmed || undefined };
		const next = hasTeamContent(team) ? team : undefined;
		return { ...workspace, ourTeam: next };
	}

	const team = { ...workspace.opponentTeam, name: trimmed || undefined };
	const next = hasTeamContent(team) ? team : undefined;
	return { ...workspace, opponentTeam: next };
}

export function setSeriesLabel(workspace: Workspace, label: string): Workspace {
	const trimmed = label.trim();
	const series = { ...workspace.nextSeries, label: trimmed || undefined };
	const next =
		series.id || series.url || series.label || series.scheduledAt || series.status
			? series
			: undefined;
	return { ...workspace, nextSeries: next };
}

function hasTeamContent(team: Workspace['ourTeam']): team is NonNullable<Workspace['ourTeam']> {
	return Boolean(team?.id || team?.name || team?.url);
}

function mapPreference(
	workspace: Workspace,
	preferenceId: string,
	update: (preference: PickPreference) => PickPreference
): Workspace {
	if (!workspace.preferences.some((preference) => preference.id === preferenceId)) {
		return workspace;
	}

	return {
		...workspace,
		preferences: workspace.preferences.map((preference) =>
			preference.id === preferenceId ? update(preference) : preference
		)
	};
}

function mapCounterRule(
	workspace: Workspace,
	ruleId: string,
	update: (rule: CounterRule) => CounterRule
): Workspace {
	if (!workspace.counterRules.some((rule) => rule.id === ruleId)) return workspace;

	return {
		...workspace,
		counterRules: workspace.counterRules.map((rule) => (rule.id === ruleId ? update(rule) : rule))
	};
}

function mapCounterOverride(
	workspace: Workspace,
	overrideId: string,
	update: (override: CounterOverride) => CounterOverride
): Workspace {
	if (!workspace.counterOverrides.some((override) => override.id === overrideId)) {
		return workspace;
	}

	return {
		...workspace,
		counterOverrides: workspace.counterOverrides.map((override) =>
			override.id === overrideId ? update(override) : override
		)
	};
}

function nextOrder(entries: readonly { order: number }[]): number {
	if (entries.length === 0) return 0;
	return Math.max(...entries.map((entry) => entry.order)) + 1;
}

function sortOrdered<T extends { order: number }>(entries: readonly T[]): T[] {
	return [...entries].sort((a, b) => a.order - b.order);
}

function moveWithin<T extends { id: string }>(
	entries: readonly T[],
	matches: (entry: T) => boolean,
	direction: MoveDirection
): T[] | undefined {
	const index = entries.findIndex(matches);
	if (index < 0) return undefined;

	const target = direction === 'up' ? index - 1 : index + 1;
	if (target < 0 || target >= entries.length) return undefined;

	const reordered = [...entries];
	const [item] = reordered.splice(index, 1);
	if (!item) return undefined;
	reordered.splice(target, 0, item);
	return reordered;
}

function createId(prefix: string): string {
	const uuid = globalThis.crypto?.randomUUID?.();
	if (uuid) return `${prefix}-${uuid}`;

	return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
