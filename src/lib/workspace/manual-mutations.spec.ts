import { describe, expect, it } from 'vitest';
import type { Workspace } from '../domain/workspace';
import { createEmptyWorkspace } from '../storage/local/workspace';
import {
	addCounterOverride,
	addCounterRule,
	addPlayer,
	addPreference,
	moveCounterRule,
	movePreference,
	removePlayer,
	setPreferenceExcluded,
	setSeriesLabel,
	setTeamName,
	updatePlayer,
	type HeroChoice
} from './manual-mutations';

const NOW = '2026-12-06T12:00:00.000Z';

function workspace(): Workspace {
	return {
		...createEmptyWorkspace({ id: 'workspace-1', name: 'Draft', now: NOW }),
		players: [
			{ id: 'us-1', name: 'Alpha', side: 'us', position: 1 },
			{ id: 'us-2', name: 'Bravo', side: 'us', position: 2 },
			{ id: 'opp-1', name: 'Charlie', side: 'opponent', position: 1 }
		],
		preferences: [
			{
				id: 'pref-1',
				playerId: 'us-1',
				position: 1,
				heroId: 10,
				heroName: 'Morphling',
				order: 0,
				source: 'manual'
			},
			{
				id: 'pref-2',
				playerId: 'us-1',
				position: 1,
				heroId: 12,
				heroName: 'Phantom Lancer',
				order: 1,
				source: 'manual'
			},
			{
				id: 'pref-3',
				playerId: 'us-2',
				position: 2,
				heroId: 20,
				heroName: 'Vengeful Spirit',
				order: 0,
				source: 'manual'
			}
		],
		counterRules: [
			{
				id: 'counter-1',
				plannedHeroId: 10,
				plannedHeroName: 'Morphling',
				enemyHeroId: 30,
				enemyHeroName: 'Witch Doctor',
				order: 0
			},
			{
				id: 'counter-2',
				plannedHeroId: 10,
				plannedHeroName: 'Morphling',
				enemyHeroId: 31,
				enemyHeroName: 'Lich',
				order: 1
			}
		]
	};
}

const morphling: HeroChoice = { id: 10, name: 'Morphling' };
const puck: HeroChoice = { id: 13, name: 'Puck' };
const axe: HeroChoice = { id: 2, name: 'Axe' };

describe('roster mutations', () => {
	it('adds players with the first free position and stops at five', () => {
		let draft = workspace();
		draft = addPlayer(draft, 'us');
		draft = addPlayer(draft, 'us');
		draft = addPlayer(draft, 'us');

		const us = draft.players.filter((player) => player.side === 'us');
		expect(us).toHaveLength(5);
		expect(us.map((player) => player.position)).toEqual([1, 2, 3, 4, 5]);

		const capped = addPlayer(draft, 'us');
		expect(capped).toBe(draft);
	});

	it('keeps a non-empty name and moves preferences with a position change', () => {
		let draft = workspace();
		draft = updatePlayer(draft, 'us-1', { name: '   ' });
		expect(draft.players.find((player) => player.id === 'us-1')?.name).toBe('Alpha');

		draft = updatePlayer(draft, 'us-1', { position: 3 });
		expect(draft.preferences.filter((preference) => preference.playerId === 'us-1')).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ id: 'pref-1', position: 3 }),
				expect.objectContaining({ id: 'pref-2', position: 3 })
			])
		);
	});

	it('removes a player together with their preferences', () => {
		const draft = removePlayer(workspace(), 'us-1');

		expect(draft.players.some((player) => player.id === 'us-1')).toBe(false);
		expect(draft.preferences.some((preference) => preference.playerId === 'us-1')).toBe(false);
	});
});

describe('preference ordering', () => {
	it('appends manual picks in order and ignores duplicates', () => {
		let draft = addPreference(workspace(), 'us-1', puck);
		expect(draft.preferences.find((preference) => preference.heroId === 13)?.order).toBe(2);

		const unchanged = addPreference(draft, 'us-1', puck);
		expect(unchanged).toBe(draft);

		draft = addPreference(draft, 'us-1', morphling);
		expect(draft.preferences.filter((preference) => preference.heroId === 10)).toHaveLength(1);
	});

	it('restores an excluded hero at the end of the active list', () => {
		let draft = workspace();
		draft = setPreferenceExcluded(draft, 'pref-1', true);
		expect(draft.preferences.find((preference) => preference.id === 'pref-1')?.excluded).toBe(true);

		draft = addPreference(draft, 'us-1', morphling);
		const restored = draft.preferences.find((preference) => preference.id === 'pref-1');
		expect(restored?.excluded).toBe(false);
		expect(restored?.order).toBe(2);

		const unresolved = addPreference(draft, 'us-1', morphling);
		expect(unresolved).toBe(draft);
	});

	it('reorders only within the same player and respects the edges', () => {
		const draft = movePreference(workspace(), 'pref-2', 'up');
		const active = draft.preferences
			.filter((preference) => preference.playerId === 'us-1')
			.sort((a, b) => a.order - b.order);

		expect(active.map((preference) => preference.heroId)).toEqual([12, 10]);
		expect(active.map((preference) => preference.order)).toEqual([0, 1]);

		const atTop = movePreference(draft, 'pref-2', 'up');
		expect(atTop).toBe(draft);

		const otherPlayer = draft.preferences.find((preference) => preference.id === 'pref-3');
		expect(otherPlayer?.order).toBe(0);
	});

	it('does not move excluded heroes', () => {
		const draft = setPreferenceExcluded(workspace(), 'pref-1', true);
		const unchanged = movePreference(draft, 'pref-1', 'down');
		expect(unchanged).toBe(draft);
	});
});

describe('counter mutations', () => {
	it('appends counters per planned hero and de-duplicates pairs', () => {
		let draft = addCounterRule(workspace(), morphling, axe);
		expect(draft.counterRules.find((rule) => rule.enemyHeroId === 2)?.order).toBe(2);

		const duplicate = addCounterRule(draft, morphling, axe);
		expect(duplicate).toBe(draft);

		draft = addCounterRule(draft, { id: 20, name: 'Vengeful Spirit' }, axe);
		expect(draft.counterRules.find((rule) => rule.plannedHeroId === 20)?.order).toBe(0);
	});

	it('reorders counters within a planned hero only', () => {
		const draft = moveCounterRule(workspace(), 'counter-2', 'up');
		const morphlingCounters = draft.counterRules
			.filter((rule) => rule.plannedHeroId === 10)
			.sort((a, b) => a.order - b.order);

		expect(morphlingCounters.map((rule) => rule.enemyHeroId)).toEqual([31, 30]);
		expect(morphlingCounters.map((rule) => rule.order)).toEqual([0, 1]);
	});

	it('stores overrides without touching manual counters and de-duplicates pairs', () => {
		const draft = addCounterOverride(workspace(), morphling, { id: 50, name: 'Dazzle' });
		expect(draft.counterOverrides).toHaveLength(1);
		expect(draft.counterRules).toHaveLength(2);

		const duplicate = addCounterOverride(draft, morphling, { id: 50, name: 'Dazzle' });
		expect(duplicate).toBe(draft);
	});
});

describe('matchup header mutations', () => {
	it('stores manual team and series labels and removes empty shells', () => {
		let draft = setTeamName(workspace(), 'us', 'Team Liquid');
		expect(draft.ourTeam).toEqual({ name: 'Team Liquid' });

		draft = setSeriesLabel(draft, 'Week 5 · bo3');
		expect(draft.nextSeries).toEqual({ label: 'Week 5 · bo3' });

		draft = setSeriesLabel(draft, '  ');
		expect(draft.nextSeries).toBeUndefined();

		draft = setTeamName(draft, 'us', '');
		expect(draft.ourTeam).toBeUndefined();
	});
});
