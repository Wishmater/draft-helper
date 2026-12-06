/**
 * Turns a manual workspace into the report view model.
 *
 * This module is deliberately pure: no storage, no providers, no UI. It reuses
 * the Task 03 resolvers so the report and the editors agree on manual ordering,
 * exclusion, and source precedence.
 */

import { heroDisplayName } from '../domain/heroes';
import type {
	CounterOverride,
	DraftPosition,
	PickPreference,
	TeamMembership,
	Workspace,
	WorkspacePlayer,
	WorkspaceSide
} from '../domain/workspace';
import {
	resolveCounterRules,
	resolvePickPreferences,
	type ResolvedCounterRule,
	type ResolvedPickPreference
} from './manual';
import { rosterForSide } from '../workspace/view';

export interface ManualReportHero extends ResolvedPickPreference {
	/** Back-reference so editors can move, exclude, or delete the stored row. */
	preferenceId: string;
}

export interface ManualReportPlayer {
	player: WorkspacePlayer;
	membership: TeamMembership;
	heroes: ManualReportHero[];
	excluded: PickPreference[];
}

export interface ManualDangerBan {
	heroId: number;
	heroName: string;
	playerId: string;
	playerName: string;
	position?: DraftPosition;
	order: number;
	note?: string;
}

export interface ManualProtectCounter extends ResolvedCounterRule {
	/** Back-reference to the stored manual counter row. */
	ruleId: string;
}

export interface ManualProtectGroup {
	plannedHeroId: number;
	plannedHeroName: string;
	counters: ManualProtectCounter[];
}

export interface ManualReport {
	plannedPicks: ManualReportPlayer[];
	opponentScout: ManualReportPlayer[];
	dangerBans: ManualDangerBan[];
	protectGroups: ManualProtectGroup[];
	overrides: CounterOverride[];
}

export function buildManualReport(workspace: Workspace): ManualReport {
	const plannedPicks = buildSideReport(workspace, 'us');
	const opponentScout = buildSideReport(workspace, 'opponent');

	const dangerBans = opponentScout.flatMap(({ player, membership, heroes }) =>
		heroes.map((hero) => ({
			heroId: hero.heroId,
			heroName: heroDisplayName(hero.heroId, hero.heroName),
			playerId: player.id,
			playerName: player.name,
			position: membership.position,
			order: hero.order,
			note: hero.note
		}))
	);

	const heroRanks = new Map<number, number>();
	for (const pool of plannedPicks) {
		for (const hero of pool.heroes) {
			if (!heroRanks.has(hero.heroId)) heroRanks.set(hero.heroId, heroRanks.size);
		}
	}

	const resolvedCounters = resolveCounterRules(workspace.counterRules, workspace.counterOverrides);
	const groups = new Map<number, ManualProtectCounter[]>();

	for (const counter of resolvedCounters) {
		const stored = workspace.counterRules.find(
			(rule) =>
				rule.plannedHeroId === counter.plannedHeroId && rule.enemyHeroId === counter.enemyHeroId
		);
		const item: ManualProtectCounter = {
			...counter,
			plannedHeroName: heroDisplayName(counter.plannedHeroId, counter.plannedHeroName),
			enemyHeroName: heroDisplayName(counter.enemyHeroId, counter.enemyHeroName),
			ruleId: stored?.id ?? `counter-${counter.plannedHeroId}-${counter.enemyHeroId}`
		};

		const group = groups.get(counter.plannedHeroId);
		if (group) group.push(item);
		else groups.set(counter.plannedHeroId, [item]);
	}

	const protectGroups = [...groups.entries()]
		.map(([plannedHeroId, counters]) => ({
			plannedHeroId,
			plannedHeroName: heroDisplayName(plannedHeroId, counters[0]?.plannedHeroName),
			counters
		}))
		.sort(
			(a, b) =>
				(heroRanks.get(a.plannedHeroId) ?? Number.MAX_SAFE_INTEGER) -
				(heroRanks.get(b.plannedHeroId) ?? Number.MAX_SAFE_INTEGER)
		);

	return {
		plannedPicks,
		opponentScout,
		dangerBans,
		protectGroups,
		overrides: workspace.counterOverrides
	};
}

function buildSideReport(workspace: Workspace, side: WorkspaceSide): ManualReportPlayer[] {
	return rosterForSide(workspace, side).map(({ player, membership }) =>
		buildPlayerReport(workspace, player, membership)
	);
}

function buildPlayerReport(
	workspace: Workspace,
	player: WorkspacePlayer,
	membership: TeamMembership
): ManualReportPlayer {
	const preferences = workspace.preferences.filter(
		(preference) =>
			preference.playerId === player.id &&
			(membership.position === undefined || preference.position === membership.position)
	);
	const resolved = resolvePickPreferences(
		membership.position === undefined
			? []
			: preferences.filter((preference) => preference.position === membership.position)
	);

	const heroes = resolved.map((entry, index) => {
		const stored = preferences.find(
			(preference) =>
				!preference.excluded &&
				preference.heroId === entry.heroId &&
				preference.position === entry.position
		);

		return {
			...entry,
			heroName: heroDisplayName(entry.heroId, entry.heroName),
			preferenceId: stored?.id ?? `preference-${player.id}-${entry.heroId}-${index}`
		};
	});

	const excluded = preferences
		.map((preference, index) => ({ preference, index }))
		.filter(({ preference }) => preference.excluded === true)
		.sort((a, b) => a.preference.order - b.preference.order || a.index - b.index)
		.map(({ preference }) => preference);

	return { player, membership, heroes, excluded };
}
