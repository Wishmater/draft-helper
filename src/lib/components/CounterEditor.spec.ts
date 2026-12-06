import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import type { ManualReport } from '../recommendations/report';
import type { WorkspaceStore } from '../state/workspace.svelte';
import CounterEditor from './CounterEditor.svelte';

function report(overrides: Partial<ManualReport> = {}): ManualReport {
	return {
		plannedPicks: [],
		opponentScout: [],
		dangerBans: [],
		protectGroups: [
			{
				plannedHeroId: 13,
				plannedHeroName: 'Puck',
				counters: [
					{
						plannedHeroId: 13,
						plannedHeroName: 'Puck',
						enemyHeroId: 2,
						enemyHeroName: 'Axe',
						order: 0,
						source: 'manual',
						note: 'Armor call',
						ruleId: 'counter-1'
					}
				]
			}
		],
		overrides: [
			{
				id: 'override-1',
				plannedHeroId: 13,
				enemyHeroId: 50,
				note: 'Not a real counter'
			}
		],
		...overrides
	};
}

function renderEditor(value: ManualReport): string {
	return render(CounterEditor, {
		props: { report: value, store: {} as WorkspaceStore }
	}).body;
}

describe('CounterEditor', () => {
	it('keeps existing protect groups and overrides visible when no planned pick remains', () => {
		const body = renderEditor(report());

		expect(body).toContain('Protect Puck');
		expect(body).toContain('Remove Axe counter against Puck');
		expect(body).toContain('Remove override hiding Dazzle');
		expect(body).toContain('Add at least one planned pick to create new counters.');
		expect(body).toContain('Add a planned pick to create new overrides.');

		expect(body).not.toContain('Choose a planned hero');
		expect(body).not.toContain('No protect bans are stored for this workspace.');
		expect(body).not.toContain('No overrides yet.');
	});

	it('shows the add controls when at least one planned pick is active', () => {
		const body = renderEditor(
			report({
				plannedPicks: [
					{
						player: { id: 'us-1', name: 'Alpha' },
						membership: {
							id: 'member-us-1',
							playerId: 'us-1',
							teamId: 'team-us',
							contextId: 'context-manual',
							position: 1,
							source: 'manual'
						},
						heroes: [
							{
								playerId: 'us-1',
								position: 1,
								heroId: 13,
								heroName: 'Puck',
								order: 0,
								source: 'manual',
								preferenceId: 'pref-1'
							}
						],
						excluded: []
					}
				]
			})
		);

		expect(body).toContain('Add counter');
		expect(body).toContain('Add override');
		expect(body).toContain('Choose a planned hero');
	});
});
