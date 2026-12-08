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

	it('renders matchup counters after manual ones with figures and a hide override', () => {
		const body = renderEditor(
			report({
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
							},
							{
								plannedHeroId: 13,
								plannedHeroName: 'Puck',
								enemyHeroId: 50,
								enemyHeroName: 'Dazzle',
								order: 1,
								source: 'matchup',
								ruleId: 'counter-13-50',
								evidence: {
									plannedHeroId: 13,
									plannedHeroName: 'Puck',
									enemyHeroId: 50,
									enemyHeroName: 'Dazzle',
									matchup: {
										games: 400,
										wins: 120,
										observedWinShare: 0.3,
										baselineExpectedWinShare: 0.3817,
										rawDeviation: -0.0817,
										sampleFactor: 0.6667,
										adjustedDeviation: -0.0545,
										counterThreat: 0.0545,
										plannedBaselineGames: 10_000,
										enemyBaselineGames: 10_000
									},
									opponentLikelihood: {
										value: 0.4,
										teamPicks: 2,
										teamGames: 5,
										headToHeadPicks: 1,
										headToHeadGames: 1,
										leagueGames: 6,
										pubGames: 9,
										playerNames: ['Charlie'],
										coveredPlayers: 1,
										coverageBonus: 0
									},
									preference: {
										order: 0,
										importance: 1,
										playerId: 'us-1',
										playerName: 'Alpha',
										position: 1
									},
									score: 0.0218,
									confidence: 'high',
									warnings: [],
									explanation:
										'Data supplement for Puck against Dazzle: 400 matchup game(s), 120-280 for Puck.'
								}
							}
						]
					}
				]
			})
		);

		expect(body.indexOf('Armor call')).toBeLessThan(body.indexOf('Data supplement for Puck'));
		expect(body).toContain('Data supplement for Puck against Dazzle');
		expect(body).toContain('Hide data counter');
		expect(body).toContain('high sample');
		expect(body).toContain('1 manual');
		expect(body).toContain('1 matchup data');

		// The only manual counter has no later manual counter to move below,
		// even though a data counter follows it in the same group.
		const downLabel = 'aria-label="Move Axe counter down against Puck"';
		const labelIndex = body.indexOf(downLabel);
		const buttonStart = body.lastIndexOf('<button', labelIndex);
		const buttonTag = body.slice(buttonStart, body.indexOf('>', labelIndex));
		expect(buttonTag).toContain('disabled');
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
