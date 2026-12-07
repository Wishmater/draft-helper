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
import type { ReportEvidence } from './evidence';
import {
	buildDangerRecommendations,
	buildPreferenceSupplements,
	buildProtectRecommendations,
	type DangerRecommendation,
	type PlannedPreferenceRef,
	type PreferenceSupplement,
	type ProtectRecommendation
} from './history';
import {
	resolveCounterRules,
	resolvePickPreferences,
	type MatchupCounter,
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
	/** `manual` entries come from the opponent scout editor. */
	source: 'manual' | 'data';
	/** Evidence attached to a matching manual ban or to a data-only ban. */
	evidence?: DangerRecommendation;
}

export interface ManualProtectCounter extends ResolvedCounterRule {
	/** Back-reference to the stored manual counter row. */
	ruleId: string;
	/** Matchup figures and explanation for a data-derived counter. */
	evidence?: ProtectRecommendation;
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

export function buildManualReport(workspace: Workspace, evidence?: ReportEvidence): ManualReport {
	const supplements = evidence ? buildPreferenceSupplements(evidence) : [];
	const plannedPicks = buildSideReport(workspace, 'us', supplements);
	const opponentScout = buildSideReport(workspace, 'opponent', supplements);

	const dangerRecommendations = evidence ? buildDangerRecommendations(evidence) : [];
	const recommendationByPlayerHero = new Map<string, DangerRecommendation>();
	const recommendationByHero = new Map<number, DangerRecommendation>();
	for (const recommendation of dangerRecommendations) {
		recommendationByHero.set(recommendation.heroId, recommendation);
		for (const player of recommendation.players) {
			recommendationByPlayerHero.set(
				dangerKey(player.playerId, recommendation.heroId),
				recommendation
			);
		}
	}

	const attachedManualEvidence = new Set<number>();
	const manualDangerBans: ManualDangerBan[] = opponentScout.flatMap(
		({ player, membership, heroes }) =>
			heroes
				.filter((hero) => hero.source === 'manual')
				.map((hero) => {
					const directEvidence = recommendationByPlayerHero.get(dangerKey(player.id, hero.heroId));
					const evidenceMatch = attachedManualEvidence.has(hero.heroId)
						? undefined
						: (directEvidence ?? recommendationByHero.get(hero.heroId));
					if (evidenceMatch) attachedManualEvidence.add(hero.heroId);
					return {
						heroId: hero.heroId,
						heroName: heroDisplayName(hero.heroId, hero.heroName),
						playerId: player.id,
						playerName: player.name,
						position: membership.position,
						order: hero.order,
						note: hero.note,
						source: 'manual' as const,
						...(evidenceMatch ? { evidence: evidenceMatch } : {})
					};
				})
	);

	const manualHeroIds = new Set(manualDangerBans.map((ban) => ban.heroId));
	const dataDangerBans: ManualDangerBan[] = dangerRecommendations
		.filter((recommendation) => !manualHeroIds.has(recommendation.heroId))
		.map((recommendation, index) => {
			const top = recommendation.players[0];
			return {
				heroId: recommendation.heroId,
				heroName: heroDisplayName(recommendation.heroId, recommendation.heroName),
				playerId: top?.playerId ?? `team:${evidence?.opponentTeamSourceId ?? 'opponent'}`,
				playerName: top?.playerName ?? evidence?.opponentTeamName ?? 'Opponent team',
				...(top?.position !== undefined ? { position: top.position } : {}),
				order: manualDangerBans.length + index,
				note: recommendation.explanation,
				source: 'data' as const,
				evidence: recommendation
			};
		});

	const dangerBans = [...manualDangerBans, ...dataDangerBans];

	const heroRanks = new Map<number, number>();
	for (const pool of plannedPicks) {
		for (const hero of pool.heroes) {
			if (!heroRanks.has(hero.heroId)) heroRanks.set(hero.heroId, heroRanks.size);
		}
	}

	const plannedRefs: PlannedPreferenceRef[] = plannedPicks.flatMap((pool) =>
		pool.heroes.map((hero) => ({
			heroId: hero.heroId,
			playerId: pool.player.id,
			playerName: pool.player.name,
			...(pool.membership.position !== undefined ? { position: pool.membership.position } : {}),
			order: hero.order,
			source: hero.source
		}))
	);
	const protectRecommendations = evidence
		? buildProtectRecommendations(evidence, plannedRefs, dangerRecommendations)
		: [];
	const protectByKey = new Map(
		protectRecommendations.map((recommendation) => [
			protectKey(recommendation.plannedHeroId, recommendation.enemyHeroId),
			recommendation
		])
	);
	const matchupCounters: MatchupCounter[] = protectRecommendations.map((recommendation) => ({
		plannedHeroId: recommendation.plannedHeroId,
		plannedHeroName: recommendation.plannedHeroName,
		enemyHeroId: recommendation.enemyHeroId,
		enemyHeroName: recommendation.enemyHeroName,
		note: recommendation.explanation
	}));

	const resolvedCounters = resolveCounterRules(
		workspace.counterRules,
		workspace.counterOverrides,
		matchupCounters
	);
	const groups = new Map<number, ManualProtectCounter[]>();

	for (const counter of resolvedCounters) {
		const stored = workspace.counterRules.find(
			(rule) =>
				rule.plannedHeroId === counter.plannedHeroId && rule.enemyHeroId === counter.enemyHeroId
		);
		const dataEvidence =
			counter.source === 'matchup'
				? protectByKey.get(protectKey(counter.plannedHeroId, counter.enemyHeroId))
				: undefined;
		const item: ManualProtectCounter = {
			...counter,
			plannedHeroName: heroDisplayName(counter.plannedHeroId, counter.plannedHeroName),
			enemyHeroName: heroDisplayName(counter.enemyHeroId, counter.enemyHeroName),
			ruleId: stored?.id ?? `counter-${counter.plannedHeroId}-${counter.enemyHeroId}`,
			...(dataEvidence ? { evidence: dataEvidence } : {})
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
				manualGroupRank(a.counters) - manualGroupRank(b.counters) ||
				(heroRanks.get(a.plannedHeroId) ?? Number.MAX_SAFE_INTEGER) -
					(heroRanks.get(b.plannedHeroId) ?? Number.MAX_SAFE_INTEGER) ||
				a.plannedHeroId - b.plannedHeroId
		);

	return {
		plannedPicks,
		opponentScout,
		dangerBans,
		protectGroups,
		overrides: workspace.counterOverrides
	};
}

function buildSideReport(
	workspace: Workspace,
	side: WorkspaceSide,
	supplements: readonly PreferenceSupplement[]
): ManualReportPlayer[] {
	return rosterForSide(workspace, side).map(({ player, membership }) =>
		buildPlayerReport(workspace, player, membership, supplements)
	);
}

function buildPlayerReport(
	workspace: Workspace,
	player: WorkspacePlayer,
	membership: TeamMembership,
	supplements: readonly PreferenceSupplement[]
): ManualReportPlayer {
	const preferences = workspace.preferences.filter(
		(preference) =>
			preference.playerId === player.id &&
			(membership.position === undefined || preference.position === membership.position)
	);
	const poolSupplements =
		membership.position === undefined
			? []
			: supplements.filter(
					(supplement) =>
						supplement.playerId === player.id && supplement.position === membership.position
				);
	const resolved = resolvePickPreferences(
		membership.position === undefined
			? []
			: preferences.filter((preference) => preference.position === membership.position),
		poolSupplements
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

function dangerKey(playerId: string, heroId: number): string {
	return `${playerId}\u0000${heroId}`;
}

function protectKey(plannedHeroId: number, enemyHeroId: number): string {
	return `${plannedHeroId}\u0000${enemyHeroId}`;
}

/** Groups with manual rules come before data-only groups. */
function manualGroupRank(counters: readonly ManualProtectCounter[]): number {
	return counters.some((counter) => counter.source === 'manual') ? 0 : 1;
}
