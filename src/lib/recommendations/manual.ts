import type {
	CounterOverride,
	CounterRule,
	CounterSource,
	DraftPosition,
	PickPreference,
	RecommendationSource
} from '../domain/workspace';

/** A history-derived preference the user has not made part of the manual plan. */
export interface PickPreferenceSupplement {
	playerId: string;
	position: DraftPosition;
	heroId: number;
	heroName?: string;
	source: 'league' | 'pub';
	note?: string;
}

/** A protect-ban relationship derived from matchup data. */
export interface MatchupCounter {
	plannedHeroId: number;
	plannedHeroName?: string;
	enemyHeroId: number;
	enemyHeroName?: string;
	note?: string;
}

export interface ResolvedPickPreference {
	playerId: string;
	position: DraftPosition;
	heroId: number;
	heroName?: string;
	order: number;
	source: RecommendationSource;
	note?: string;
}

export interface ResolvedCounterRule {
	plannedHeroId: number;
	plannedHeroName?: string;
	enemyHeroId: number;
	enemyHeroName?: string;
	order: number;
	source: CounterSource;
	note?: string;
}

function preferenceKey(playerId: string, position: DraftPosition, heroId: number): string {
	return `${playerId}\u0000${position}\u0000${heroId}`;
}

function preferenceGroup(playerId: string, position: DraftPosition): string {
	return `${playerId}\u0000${position}`;
}

function counterKey(plannedHeroId: number, enemyHeroId: number): string {
	return `${plannedHeroId}\u0000${enemyHeroId}`;
}

/**
 * Resolves a hero pool from stored manual preferences plus optional history
 * supplements.
 *
 * Manual entries keep their order and always come first. Exclusions are scoped
 * to a player and position and remove both manual entries and supplements for
 * that hero. Supplements only fill gaps: they cannot displace, duplicate, or
 * reorder a manual preference, and each result keeps its source label.
 */
export function resolvePickPreferences(
	preferences: readonly PickPreference[],
	supplements: readonly PickPreferenceSupplement[] = []
): ResolvedPickPreference[] {
	const orderedManual = preferences
		.map((preference, index) => ({ preference, index }))
		.sort((a, b) => a.preference.order - b.preference.order || a.index - b.index);

	const excluded = new Set(
		preferences
			.filter((preference) => preference.excluded === true)
			.map((preference) =>
				preferenceKey(preference.playerId, preference.position, preference.heroId)
			)
	);

	const seen = new Set<string>();
	const nextOrder = new Map<string, number>();
	const resolved: ResolvedPickPreference[] = [];

	for (const { preference } of orderedManual) {
		const key = preferenceKey(preference.playerId, preference.position, preference.heroId);
		if (excluded.has(key) || seen.has(key)) continue;

		seen.add(key);
		resolved.push(
			toResolvedPreference(
				preference.playerId,
				preference.position,
				preference.heroId,
				preference.heroName,
				preference.source,
				preference.note,
				nextOrder
			)
		);
	}

	for (const supplement of supplements) {
		const key = preferenceKey(supplement.playerId, supplement.position, supplement.heroId);
		if (excluded.has(key) || seen.has(key)) continue;

		seen.add(key);
		resolved.push(
			toResolvedPreference(
				supplement.playerId,
				supplement.position,
				supplement.heroId,
				supplement.heroName,
				supplement.source,
				supplement.note,
				nextOrder
			)
		);
	}

	return resolved;
}

function toResolvedPreference(
	playerId: string,
	position: DraftPosition,
	heroId: number,
	heroName: string | undefined,
	source: RecommendationSource,
	note: string | undefined,
	nextOrder: Map<string, number>
): ResolvedPickPreference {
	const group = preferenceGroup(playerId, position);
	const order = nextOrder.get(group) ?? 0;
	nextOrder.set(group, order + 1);

	return {
		playerId,
		position,
		heroId,
		heroName,
		order,
		source,
		note
	};
}

/**
 * Resolves protect bans from manual counters, manual suppression overrides,
 * and optional matchup data.
 *
 * Manual counters keep their order and always come first. An override removes
 * only the matching data-derived counter; it never removes a manual counter.
 * Matchup data cannot duplicate or reorder the manual list, and every result
 * keeps a `manual` or `matchup` source label.
 */
export function resolveCounterRules(
	rules: readonly CounterRule[],
	overrides: readonly CounterOverride[] = [],
	matchupCounters: readonly MatchupCounter[] = []
): ResolvedCounterRule[] {
	const orderedManual = rules
		.map((rule, index) => ({ rule, index }))
		.sort((a, b) => a.rule.order - b.rule.order || a.index - b.index);

	const overridden = new Set(
		overrides.map((override) => counterKey(override.plannedHeroId, override.enemyHeroId))
	);

	const seen = new Set<string>();
	const nextOrder = new Map<number, number>();
	const resolved: ResolvedCounterRule[] = [];

	for (const { rule } of orderedManual) {
		const key = counterKey(rule.plannedHeroId, rule.enemyHeroId);
		if (seen.has(key)) continue;

		seen.add(key);
		resolved.push(
			toResolvedCounter(
				rule.plannedHeroId,
				rule.plannedHeroName,
				rule.enemyHeroId,
				rule.enemyHeroName,
				'manual',
				rule.note,
				nextOrder
			)
		);
	}

	for (const counter of matchupCounters) {
		const key = counterKey(counter.plannedHeroId, counter.enemyHeroId);
		if (overridden.has(key) || seen.has(key)) continue;

		seen.add(key);
		resolved.push(
			toResolvedCounter(
				counter.plannedHeroId,
				counter.plannedHeroName,
				counter.enemyHeroId,
				counter.enemyHeroName,
				'matchup',
				counter.note,
				nextOrder
			)
		);
	}

	return resolved;
}

function toResolvedCounter(
	plannedHeroId: number,
	plannedHeroName: string | undefined,
	enemyHeroId: number,
	enemyHeroName: string | undefined,
	source: CounterSource,
	note: string | undefined,
	nextOrder: Map<number, number>
): ResolvedCounterRule {
	const order = nextOrder.get(plannedHeroId) ?? 0;
	nextOrder.set(plannedHeroId, order + 1);

	return {
		plannedHeroId,
		plannedHeroName,
		enemyHeroId,
		enemyHeroName,
		order,
		source,
		note
	};
}
