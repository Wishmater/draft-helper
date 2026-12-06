import { describe, expect, it } from 'vitest';
import type { CounterOverride, CounterRule, PickPreference } from '../domain/workspace';
import {
	resolveCounterRules,
	resolvePickPreferences,
	type MatchupCounter,
	type PickPreferenceSupplement
} from './manual';

function preference(
	id: string,
	heroId: number,
	order: number,
	overrides: Partial<PickPreference> = {}
): PickPreference {
	return {
		id,
		playerId: 'player-1',
		position: 1,
		heroId,
		order,
		source: 'manual',
		...overrides
	};
}

function supplement(
	heroId: number,
	source: PickPreferenceSupplement['source'],
	overrides: Partial<PickPreferenceSupplement> = {}
): PickPreferenceSupplement {
	return {
		playerId: 'player-1',
		position: 1,
		heroId,
		source,
		...overrides
	};
}

function counterRule(
	id: string,
	plannedHeroId: number,
	enemyHeroId: number,
	order: number
): CounterRule {
	return { id, plannedHeroId, enemyHeroId, order };
}

function matchupCounter(plannedHeroId: number, enemyHeroId: number): MatchupCounter {
	return { plannedHeroId, enemyHeroId };
}

describe('resolvePickPreferences', () => {
	it('keeps manual order first and lets supplements fill only gaps', () => {
		const preferences = [
			preference('pref-1', 1, 2),
			preference('pref-2', 2, 0),
			preference('pref-3', 3, 1)
		];
		const supplements = [supplement(99, 'league'), supplement(2, 'league'), supplement(1, 'pub')];

		const resolved = resolvePickPreferences(preferences, supplements);

		expect(resolved.map((entry) => entry.heroId)).toEqual([2, 3, 1, 99]);
		expect(resolved.map((entry) => entry.order)).toEqual([0, 1, 2, 3]);
		expect(resolved.map((entry) => entry.source)).toEqual(['manual', 'manual', 'manual', 'league']);
	});

	it('drops excluded heroes from manual entries and supplements alike', () => {
		const preferences = [
			preference('pref-1', 1, 0),
			preference('pref-2', 2, 1, { excluded: true, note: 'We never pick it.' }),
			preference('pref-3', 3, 2)
		];

		const resolved = resolvePickPreferences(preferences, [
			supplement(2, 'league'),
			supplement(4, 'pub')
		]);

		expect(resolved.map((entry) => entry.heroId)).toEqual([1, 3, 4]);
		expect(resolved.map((entry) => entry.source)).toEqual(['manual', 'manual', 'pub']);
	});

	it('preserves league and pub source labels and keeps notes', () => {
		const resolved = resolvePickPreferences(
			[preference('pref-1', 1, 0, { note: 'Comfort pick.' })],
			[
				supplement(2, 'league', { note: '12 league games.' }),
				supplement(3, 'pub', { note: 'Recent pubs.' })
			]
		);

		expect(resolved).toEqual([
			{
				playerId: 'player-1',
				position: 1,
				heroId: 1,
				heroName: undefined,
				order: 0,
				source: 'manual',
				note: 'Comfort pick.'
			},
			{
				playerId: 'player-1',
				position: 1,
				heroId: 2,
				heroName: undefined,
				order: 1,
				source: 'league',
				note: '12 league games.'
			},
			{
				playerId: 'player-1',
				position: 1,
				heroId: 3,
				heroName: undefined,
				order: 2,
				source: 'pub',
				note: 'Recent pubs.'
			}
		]);
	});

	it('orders each player and position independently', () => {
		const preferences = [
			preference('pref-1', 1, 1, { playerId: 'player-1', position: 1 }),
			preference('pref-2', 2, 0, { playerId: 'player-1', position: 1 }),
			preference('pref-3', 3, 0, { playerId: 'player-2', position: 2 })
		];

		const resolved = resolvePickPreferences(preferences);

		expect(
			resolved.filter((entry) => entry.playerId === 'player-1').map((entry) => entry.heroId)
		).toEqual([2, 1]);
		expect(
			resolved.filter((entry) => entry.playerId === 'player-1').map((entry) => entry.order)
		).toEqual([0, 1]);
		expect(resolved.find((entry) => entry.playerId === 'player-2')?.order).toBe(0);
	});

	it('does not add an exclusion from another player or position', () => {
		const preferences = [
			preference('pref-1', 7, 0, { excluded: true }),
			preference('pref-2', 7, 0, { playerId: 'player-2' })
		];

		const resolved = resolvePickPreferences(preferences, [supplement(7, 'league')]);

		expect(resolved.map((entry) => entry.playerId)).toEqual(['player-2']);
	});
});

describe('resolveCounterRules', () => {
	it('keeps manual counters first and never lets matchup data replace them', () => {
		const rules = [counterRule('rule-1', 1, 10, 1), counterRule('rule-2', 1, 11, 0)];
		const matchup: MatchupCounter[] = [
			matchupCounter(1, 10),
			matchupCounter(1, 11),
			{ plannedHeroId: 1, enemyHeroId: 13, note: 'Data counter.' }
		];

		const resolved = resolveCounterRules(rules, [], matchup);

		expect(resolved.map((entry) => entry.enemyHeroId)).toEqual([11, 10, 13]);
		expect(resolved.map((entry) => entry.source)).toEqual(['manual', 'manual', 'matchup']);
		expect(resolved.map((entry) => entry.order)).toEqual([0, 1, 2]);
		expect(resolved[2]?.note).toBe('Data counter.');
	});

	it('suppresses a matching matchup counter but keeps the manual counter', () => {
		const rules = [counterRule('rule-1', 1, 10, 0)];
		const overrides: CounterOverride[] = [
			{ id: 'override-1', plannedHeroId: 1, enemyHeroId: 10, note: 'Not a real counter.' },
			{ id: 'override-2', plannedHeroId: 1, enemyHeroId: 12 }
		];
		const matchup: MatchupCounter[] = [
			matchupCounter(1, 10),
			matchupCounter(1, 12),
			matchupCounter(1, 13)
		];

		const resolved = resolveCounterRules(rules, overrides, matchup);

		expect(resolved.map((entry) => entry.enemyHeroId)).toEqual([10, 13]);
		expect(resolved.map((entry) => entry.source)).toEqual(['manual', 'matchup']);
	});

	it('keeps manual notes and orders independent per planned hero', () => {
		const rules = [
			{ ...counterRule('rule-1', 1, 10, 1), note: 'Their comfort hero.' },
			{ ...counterRule('rule-2', 1, 11, 0) },
			{ ...counterRule('rule-3', 2, 20, 5) }
		];

		const resolved = resolveCounterRules(rules, [], []);

		expect(resolved.map((entry) => entry.enemyHeroId)).toEqual([11, 10, 20]);
		expect(resolved.map((entry) => entry.order)).toEqual([0, 1, 0]);
		expect(resolved.find((entry) => entry.enemyHeroId === 10)?.note).toBe('Their comfort hero.');
	});
});
