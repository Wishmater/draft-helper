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
	Workspace,
	WorkspacePlayer
} from '../domain/workspace';
import {
	resolveCounterRules,
	resolvePickPreferences,
	type ResolvedCounterRule,
	type ResolvedPickPreference
} from './manual';

export interface ManualReportHero extends ResolvedPickPreference {
	/** Back-reference so editors can move, exclude, or delete the stored row. */
	preferenceId: string;
}

export interface ManualReportPlayer {
	player: WorkspacePlayer;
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
	const plannedPicks = sortPlayers(workspace.players.filter((player) => player.side === 'us')).map(
		(player) => buildPlayerReport(workspace, player)
	);
	const opponentScout = sortPlayers(
		workspace.players.filter((player) => player.side === 'opponent')
	).map((player) => buildPlayerReport(workspace, player));

	const dangerBans = opponentScout.flatMap(({ player, heroes }) =>
		heroes.map((hero) => ({
			heroId: hero.heroId,
			heroName: heroDisplayName(hero.heroId, hero.heroName),
			playerId: player.id,
			playerName: player.name,
			position: player.position,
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

function buildPlayerReport(workspace: Workspace, player: WorkspacePlayer): ManualReportPlayer {
	const preferences = workspace.preferences.filter(
		(preference) => preference.playerId === player.id
	);
	const resolved = resolvePickPreferences(preferences);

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

	return { player, heroes, excluded };
}

function sortPlayers(players: readonly WorkspacePlayer[]): WorkspacePlayer[] {
	return players
		.map((player, index) => ({ player, index }))
		.sort((a, b) => (a.player.position ?? 6) - (b.player.position ?? 6) || a.index - b.index)
		.map(({ player }) => player);
}
