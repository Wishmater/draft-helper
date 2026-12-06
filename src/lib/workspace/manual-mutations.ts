/**
 * Pure manual workspace edits.
 *
 * The browser store wraps these functions with timestamping and persistence.
 * Keeping them pure makes ordering rules and precedence testable in Node, and
 * every no-op returns the original workspace so callers can skip a save.
 */

import type {
	CompetitionContext,
	CounterOverride,
	CounterRule,
	DraftPosition,
	PickPreference,
	Workspace,
	WorkspacePlayer,
	WorkspaceSide,
	WorkspaceTeam
} from '../domain/workspace';
import { DRAFT_POSITIONS } from '../domain/positions';
import { activeMatchup } from './view';

export interface HeroChoice {
	id: number;
	name?: string;
}

export type PlayerPatch = Partial<
	Pick<WorkspacePlayer, 'name' | 'ggd2lPlayerId' | 'openDotaAccountId' | 'note'>
>;

export type MoveDirection = 'up' | 'down';

const MAX_PLAYERS_PER_SIDE = 5;

/** ISO timestamp for store-level updates (kept outside rune files for Svelte's Date lint). */
export function currentTimestamp(): string {
	return new Date().toISOString();
}

export function addPlayer(workspace: Workspace, side: WorkspaceSide): Workspace {
	const setup = ensureTeamForSide(workspace, side);
	if (!setup) return workspace;

	const existing = rosterSize(setup.workspace, setup.teamId, setup.contextId);
	if (existing >= MAX_PLAYERS_PER_SIDE) return workspace;

	const usedPositions = new Set(
		setup.workspace.memberships
			.filter(
				(membership) =>
					membership.contextId === setup.contextId && membership.teamId === setup.teamId
			)
			.map((membership) => membership.position)
	);
	const position =
		DRAFT_POSITIONS.find((candidate) => !usedPositions.has(candidate)) ??
		DRAFT_POSITIONS[existing] ??
		5;
	const number = existing + 1;
	const prefix = side === 'us' ? 'Our player' : 'Opponent player';
	const playerId = createId('player');

	return {
		...setup.workspace,
		players: [
			...setup.workspace.players,
			{
				id: playerId,
				name: `${prefix} ${number}`
			}
		],
		memberships: [
			...setup.workspace.memberships,
			{
				id: createId('membership'),
				playerId,
				teamId: setup.teamId,
				contextId: setup.contextId,
				position,
				source: 'manual'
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

	return {
		...workspace,
		players: workspace.players.map((player) =>
			player.id === playerId ? { ...player, ...nextPatch } : player
		)
	};
}

export function removeMembership(workspace: Workspace, membershipId: string): Workspace {
	const membership = workspace.memberships.find((entry) => entry.id === membershipId);
	if (!membership) return workspace;

	const memberships = workspace.memberships.filter((entry) => entry.id !== membershipId);
	const stillKnown = memberships.some((entry) => entry.playerId === membership.playerId);

	if (stillKnown) {
		return { ...workspace, memberships };
	}

	return {
		...workspace,
		memberships,
		players: workspace.players.filter((player) => player.id !== membership.playerId),
		preferences: workspace.preferences.filter(
			(preference) => preference.playerId !== membership.playerId
		)
	};
}

export function setMembershipPosition(
	workspace: Workspace,
	membershipId: string,
	position: DraftPosition
): Workspace {
	const current = workspace.memberships.find((membership) => membership.id === membershipId);
	if (!current || current.position === position) return workspace;

	return {
		...workspace,
		memberships: workspace.memberships.map((membership) =>
			membership.id === membershipId ? { ...membership, position } : membership
		)
	};
}

export function addPreference(
	workspace: Workspace,
	playerId: string,
	position: DraftPosition,
	hero: HeroChoice
): Workspace {
	const player = workspace.players.find((candidate) => candidate.id === playerId);
	if (!player) return workspace;

	const existing = workspace.preferences.find(
		(preference) =>
			preference.playerId === playerId &&
			preference.position === position &&
			preference.heroId === hero.id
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
							order: nextOrder(
								workspace.preferences.filter(
									(entry) =>
										entry.playerId === playerId && entry.position === position && !entry.excluded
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
				position,
				heroId: hero.id,
				heroName: hero.name,
				order: nextOrder(
					workspace.preferences.filter(
						(entry) => entry.playerId === playerId && entry.position === position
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
	const setup = ensureTeamForSide(workspace, side);
	if (!setup) return workspace;

	const trimmed = name.trim();
	const team = setup.workspace.teams.find((entry) => entry.id === setup.teamId);
	if (!team) return workspace;

	return {
		...setup.workspace,
		teams: setup.workspace.teams.map((entry) =>
			entry.id === setup.teamId ? { ...entry, name: trimmed || undefined } : entry
		)
	};
}

export function setSeriesLabel(workspace: Workspace, label: string): Workspace {
	const setup = ensureMatchup(workspace);
	const matchup = setup.matchups.find((entry) => entry.id === setup.activeMatchupId);
	if (!matchup) return workspace;

	const trimmed = label.trim();
	const series = { ...matchup.nextSeries, label: trimmed || undefined };
	const nextSeries =
		series.id || series.url || series.label || series.scheduledAt || series.status
			? series
			: undefined;

	return {
		...setup,
		matchups: setup.matchups.map((entry) =>
			entry.id === matchup.id ? { ...entry, nextSeries } : entry
		)
	};
}

export function selectMatchup(workspace: Workspace, matchupId: string): Workspace {
	if (workspace.activeMatchupId === matchupId) return workspace;
	if (!workspace.matchups.some((matchup) => matchup.id === matchupId)) return workspace;
	return { ...workspace, activeMatchupId: matchupId };
}

interface MatchupSetup extends Workspace {
	activeMatchupId: string;
}

function ensureMatchup(workspace: Workspace): MatchupSetup {
	const active = activeMatchup(workspace);
	if (active) return { ...workspace, activeMatchupId: active.id };

	const existing = workspace.matchups[0];
	if (existing) return { ...workspace, activeMatchupId: existing.id };

	const context = ensureManualContext(workspace);
	const matchupId = createId('matchup');
	const matchup: Workspace['matchups'][number] = {
		id: matchupId,
		contextId: context.contextId
	};

	return {
		...context.workspace,
		matchups: [...context.workspace.matchups, matchup],
		activeMatchupId: matchupId
	};
}

function ensureManualContext(workspace: Workspace): {
	workspace: Workspace;
	contextId: string;
} {
	const existing = workspace.contexts.find((context) => context.source === 'manual');
	if (existing) return { workspace, contextId: existing.id };

	const context: CompetitionContext = {
		id: createId('context'),
		source: 'manual',
		name: 'Manual'
	};

	return {
		workspace: { ...workspace, contexts: [...workspace.contexts, context] },
		contextId: context.id
	};
}

function ensureTeamForSide(
	workspace: Workspace,
	side: WorkspaceSide
): {
	workspace: MatchupSetup;
	matchup: Workspace['matchups'][number];
	teamId: string;
	contextId: string;
} | null {
	const withMatchup = ensureMatchup(workspace);
	let selected = withMatchup.matchups.find((entry) => entry.id === withMatchup.activeMatchupId);
	if (!selected) return null;

	let contexts = withMatchup.contexts;
	let contextId = selected.contextId;
	if (!contextId) {
		const context = ensureManualContext(withMatchup);
		contexts = context.workspace.contexts;
		contextId = context.contextId;
		selected = { ...selected, contextId };
	}

	const currentTeamId = side === 'us' ? selected.ourTeamId : selected.opponentTeamId;
	if (currentTeamId && withMatchup.teams.some((team) => team.id === currentTeamId)) {
		return {
			workspace: {
				...withMatchup,
				contexts,
				matchups: withMatchup.matchups.map((entry) =>
					entry.id === selected?.id ? selected : entry
				)
			},
			matchup: selected,
			teamId: currentTeamId,
			contextId
		};
	}

	const team: WorkspaceTeam = { id: createId('team') };
	const nextMatchup = {
		...selected,
		...(side === 'us' ? { ourTeamId: team.id } : { opponentTeamId: team.id })
	};

	return {
		workspace: {
			...withMatchup,
			contexts,
			teams: [...withMatchup.teams, team],
			matchups: withMatchup.matchups.map((entry) =>
				entry.id === selected?.id ? nextMatchup : entry
			)
		},
		matchup: nextMatchup,
		teamId: team.id,
		contextId
	};
}

function rosterSize(workspace: Workspace, teamId: string, contextId: string): number {
	return workspace.memberships.filter(
		(membership) => membership.teamId === teamId && membership.contextId === contextId
	).length;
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
