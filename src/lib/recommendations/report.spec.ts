import { describe, expect, it } from 'vitest';
import type { EvidenceHeroSample, ReportEvidence } from './evidence';
import type { Workspace } from '../domain/workspace';
import { createEmptyWorkspace } from '../storage/local/workspace';
import { buildManualReport } from './report';

const NOW = '2026-12-06T12:00:00.000Z';

function leagueSample(
	heroId: number,
	games: number,
	wins: number,
	teamRelation: EvidenceHeroSample['teamRelation'] = 'current'
): EvidenceHeroSample {
	return {
		heroId,
		scope: 'league',
		teamRelation,
		games,
		wins,
		positionGames: games,
		lastPlayedAt: '2026-12-05T12:00:00.000Z'
	};
}

function evidence(overrides: Partial<ReportEvidence> = {}): ReportEvidence {
	return {
		contextSourceId: 'season-a',
		contextName: 'Season A',
		opponentTeamSourceId: 'opp-team',
		opponentTeamName: 'Opponent Team',
		team: [],
		players: [],
		fetchedAt: NOW,
		stale: false,
		warnings: [],
		...overrides
	};
}

function workspace(): Workspace {
	return {
		...createEmptyWorkspace({ id: 'workspace-1', name: 'League prep', now: NOW }),
		teams: [
			{ id: 'team-us', name: 'Our Team' },
			{ id: 'team-opp', name: 'Opponent Team' }
		],
		matchups: [
			{
				id: 'matchup-manual',
				contextId: 'context-manual',
				ourTeamId: 'team-us',
				opponentTeamId: 'team-opp',
				nextSeries: { label: 'Week 5' }
			}
		],
		activeMatchupId: 'matchup-manual',
		players: [
			{ id: 'opp-2', name: 'Delta' },
			{ id: 'us-2', name: 'Bravo' },
			{ id: 'opp-1', name: 'Charlie' },
			{ id: 'us-1', name: 'Alpha' }
		],
		memberships: [
			{
				id: 'member-opp-2',
				playerId: 'opp-2',
				teamId: 'team-opp',
				contextId: 'context-manual',
				position: 2,
				source: 'manual'
			},
			{
				id: 'member-us-2',
				playerId: 'us-2',
				teamId: 'team-us',
				contextId: 'context-manual',
				position: 2,
				source: 'manual'
			},
			{
				id: 'member-opp-1',
				playerId: 'opp-1',
				teamId: 'team-opp',
				contextId: 'context-manual',
				position: 1,
				source: 'manual'
			},
			{
				id: 'member-us-1',
				playerId: 'us-1',
				teamId: 'team-us',
				contextId: 'context-manual',
				position: 1,
				source: 'manual'
			}
		],
		preferences: [
			{
				id: 'pref-us-1a',
				playerId: 'us-1',
				position: 1,
				heroId: 10,
				order: 2,
				source: 'manual',
				note: 'Comfort carry'
			},
			{
				id: 'pref-us-1b',
				playerId: 'us-1',
				position: 1,
				heroId: 11,
				order: 0,
				source: 'manual'
			},
			{
				id: 'pref-us-1c',
				playerId: 'us-1',
				position: 1,
				heroId: 12,
				order: 1,
				source: 'manual',
				excluded: true,
				note: 'Never pick'
			},
			{
				id: 'pref-us-2a',
				playerId: 'us-2',
				position: 2,
				heroId: 13,
				order: 0,
				source: 'manual'
			},
			{
				id: 'pref-opp-1a',
				playerId: 'opp-1',
				position: 1,
				heroId: 30,
				order: 1,
				source: 'manual'
			},
			{
				id: 'pref-opp-1b',
				playerId: 'opp-1',
				position: 1,
				heroId: 31,
				order: 0,
				source: 'manual',
				note: 'First-phase threat'
			},
			{
				id: 'pref-opp-2a',
				playerId: 'opp-2',
				position: 2,
				heroId: 32,
				order: 0,
				source: 'manual'
			}
		],
		counterRules: [
			{
				id: 'counter-1',
				plannedHeroId: 10,
				enemyHeroId: 30,
				order: 1
			},
			{
				id: 'counter-2',
				plannedHeroId: 10,
				enemyHeroId: 31,
				order: 0,
				note: 'Locks down the lane'
			},
			{
				id: 'counter-3',
				plannedHeroId: 13,
				enemyHeroId: 40,
				order: 0
			}
		],
		counterOverrides: [
			{ id: 'override-1', plannedHeroId: 10, enemyHeroId: 50, note: 'Not a real counter' }
		]
	};
}

describe('buildManualReport', () => {
	it('sorts players by position and keeps manual pick order and notes', () => {
		const report = buildManualReport(workspace());

		expect(report.plannedPicks.map((pool) => pool.player.id)).toEqual(['us-1', 'us-2']);
		expect(report.opponentScout.map((pool) => pool.player.id)).toEqual(['opp-1', 'opp-2']);

		const alpha = report.plannedPicks[0];
		expect(alpha?.heroes.map((hero) => hero.heroId)).toEqual([11, 10]);
		expect(alpha?.heroes.map((hero) => hero.preferenceId)).toEqual(['pref-us-1b', 'pref-us-1a']);
		expect(alpha?.heroes.every((hero) => hero.source === 'manual')).toBe(true);
		expect(alpha?.heroes[1]?.note).toBe('Comfort carry');
		expect(alpha?.excluded.map((hero) => hero.id)).toEqual(['pref-us-1c']);
	});

	it('builds danger bans from the opponent scout in player and pick order', () => {
		const report = buildManualReport(workspace());

		expect(report.dangerBans.map((ban) => ban.playerName)).toEqual(['Charlie', 'Charlie', 'Delta']);
		expect(report.dangerBans.map((ban) => ban.heroId)).toEqual([31, 30, 32]);
		expect(report.dangerBans.map((ban) => ban.heroName)).toEqual(['Lich', 'Witch Doctor', 'Riki']);
		expect(report.dangerBans[0]?.note).toBe('First-phase threat');
	});

	it('groups manual counters by planned pick and keeps their order and source', () => {
		const report = buildManualReport(workspace());

		expect(report.protectGroups.map((group) => group.plannedHeroId)).toEqual([10, 13]);
		expect(report.protectGroups[0]?.plannedHeroName).toBe('Morphling');
		expect(report.protectGroups[0]?.counters.map((counter) => counter.enemyHeroId)).toEqual([
			31, 30
		]);
		expect(report.protectGroups[0]?.counters.map((counter) => counter.ruleId)).toEqual([
			'counter-2',
			'counter-1'
		]);
		expect(report.protectGroups[0]?.counters.every((counter) => counter.source === 'manual')).toBe(
			true
		);
		expect(report.protectGroups[0]?.counters[0]?.note).toBe('Locks down the lane');
	});

	it('keeps overrides separate from manual protect bans', () => {
		const report = buildManualReport(workspace());

		expect(report.overrides).toEqual([
			{ id: 'override-1', plannedHeroId: 10, enemyHeroId: 50, note: 'Not a real counter' }
		]);
		expect(
			report.protectGroups
				.flatMap((group) => group.counters)
				.some((counter) => counter.enemyHeroId === 50)
		).toBe(false);
	});

	it('handles an empty workspace without throwing', () => {
		const report = buildManualReport(createEmptyWorkspace({ now: NOW }));

		expect(report.plannedPicks).toEqual([]);
		expect(report.opponentScout).toEqual([]);
		expect(report.dangerBans).toEqual([]);
		expect(report.protectGroups).toEqual([]);
		expect(report.overrides).toEqual([]);
	});
});

describe('buildManualReport with history evidence', () => {
	it('keeps manual preferences first and only appends non-excluded supplements below them', () => {
		const report = buildManualReport(
			workspace(),
			evidence({
				players: [
					{
						playerId: 'us-1',
						side: 'us',
						name: 'Alpha',
						position: 1,
						league: [leagueSample(11, 10, 8), leagueSample(99, 5, 4), leagueSample(12, 5, 4)],
						pub: [],
						warnings: []
					}
				]
			})
		);

		const alpha = report.plannedPicks.find((pool) => pool.player.id === 'us-1');
		expect(alpha?.heroes.map((hero) => hero.heroId)).toEqual([11, 10, 99]);
		expect(alpha?.heroes.map((hero) => hero.source)).toEqual(['manual', 'manual', 'league']);
	});

	it('attaches evidence to matching manual danger bans and appends data-only threats after them', () => {
		const report = buildManualReport(
			workspace(),
			evidence({
				players: [
					{
						playerId: 'opp-1',
						side: 'opponent',
						name: 'Charlie',
						position: 1,
						league: [leagueSample(30, 6, 5), leagueSample(99, 5, 4)],
						pub: [],
						warnings: []
					}
				]
			})
		);

		expect(report.dangerBans.map((ban) => ban.heroId)).toEqual([31, 30, 32, 99]);
		expect(report.dangerBans.map((ban) => ban.source)).toEqual([
			'manual',
			'manual',
			'manual',
			'data'
		]);
		expect(report.dangerBans[1]?.evidence?.heroId).toBe(30);
		expect(report.dangerBans[3]?.evidence?.players[0]?.playerId).toBe('opp-1');
	});

	it('does not let a manual entry hide another opponent’s data evidence for the same hero', () => {
		const report = buildManualReport(
			workspace(),
			evidence({
				players: [
					{
						playerId: 'opp-2',
						side: 'opponent',
						name: 'Delta',
						position: 2,
						league: [leagueSample(30, 6, 5)],
						pub: [],
						warnings: []
					}
				]
			})
		);

		const heroThirty = report.dangerBans.filter((ban) => ban.heroId === 30);
		expect(heroThirty).toHaveLength(1);
		expect(heroThirty[0]?.source).toBe('manual');
		expect(heroThirty[0]?.playerId).toBe('opp-1');
		expect(heroThirty[0]?.evidence?.players.map((player) => player.playerId)).toContain('opp-2');
	});

	it('appends data-derived counters after manual counters and suppresses overridden data only', () => {
		const report = buildManualReport(
			workspace(),
			evidence({
				players: [
					{
						playerId: 'opp-1',
						side: 'opponent',
						name: 'Charlie',
						position: 1,
						league: [leagueSample(50, 6, 5), leagueSample(51, 6, 5)],
						pub: [],
						warnings: []
					}
				],
				matchups: {
					rows: [
						{ plannedHeroId: 10, enemyHeroId: 50, games: 400, wins: 120 },
						{ plannedHeroId: 10, enemyHeroId: 51, games: 400, wins: 120 }
					],
					baselines: [
						{ heroId: 10, games: 10_000, wins: 4_400 },
						{ heroId: 50, games: 10_000, wins: 5_600 },
						{ heroId: 51, games: 10_000, wins: 5_600 }
					],
					fetchedAt: NOW,
					stale: false,
					warnings: []
				}
			})
		);

		const group = report.protectGroups.find((entry) => entry.plannedHeroId === 10);
		const enemies = group?.counters.map((counter) => counter.enemyHeroId) ?? [];
		expect(enemies).toEqual([31, 30, 51]);
		expect(group?.counters.map((counter) => counter.source)).toEqual([
			'manual',
			'manual',
			'matchup'
		]);
		// The stored 10 -> 50 override hides the data counter; it never touches
		// the manual 10 -> 30 or 10 -> 31 rules.
		expect(enemies).not.toContain(50);
		expect(report.overrides).toHaveLength(1);

		const dataCounter = group?.counters[2];
		expect(dataCounter?.evidence?.plannedHeroId).toBe(10);
		expect(dataCounter?.evidence?.matchup.games).toBe(400);
		expect(dataCounter?.note).toContain('Data supplement for Morphling against Clockwerk');
		expect(dataCounter?.note).toContain('Opponent likelihood:');
	});

	it('places groups with manual rules before data-only groups', () => {
		const base = workspace();
		const manualOnly: Workspace = {
			...base,
			counterRules: base.counterRules.filter((rule) => rule.plannedHeroId === 13),
			counterOverrides: []
		};
		const report = buildManualReport(
			manualOnly,
			evidence({
				players: [
					{
						playerId: 'opp-1',
						side: 'opponent',
						name: 'Charlie',
						position: 1,
						league: [leagueSample(50, 6, 5)],
						pub: [],
						warnings: []
					}
				],
				matchups: {
					rows: [{ plannedHeroId: 10, enemyHeroId: 50, games: 400, wins: 120 }],
					baselines: [
						{ heroId: 10, games: 10_000, wins: 4_400 },
						{ heroId: 50, games: 10_000, wins: 5_600 }
					],
					fetchedAt: NOW,
					stale: false,
					warnings: []
				}
			})
		);

		expect(report.protectGroups.map((group) => group.plannedHeroId)).toEqual([13, 10]);
		expect(report.protectGroups.map((group) => group.counters[0]?.source)).toEqual([
			'manual',
			'matchup'
		]);
	});

	it('leaves the manual protect report unchanged when matchup data is missing', () => {
		const report = buildManualReport(
			workspace(),
			evidence({
				players: [
					{
						playerId: 'opp-1',
						side: 'opponent',
						name: 'Charlie',
						position: 1,
						league: [leagueSample(50, 6, 5)],
						pub: [],
						warnings: []
					}
				]
			})
		);

		const group = report.protectGroups.find((entry) => entry.plannedHeroId === 10);
		expect(group?.counters.map((counter) => counter.enemyHeroId)).toEqual([31, 30]);
		expect(group?.counters.every((counter) => counter.source === 'manual')).toBe(true);
	});

	it('keeps one global player+position pool shared across team memberships', () => {
		const base = workspace();
		const second: Workspace = {
			...base,
			contexts: [...base.contexts, { id: 'context-b', source: 'manual', name: 'Season B' }],
			teams: [...base.teams, { id: 'team-us-b', name: 'Our Team B' }],
			matchups: [
				...base.matchups,
				{
					id: 'matchup-b',
					contextId: 'context-b',
					ourTeamId: 'team-us-b',
					opponentTeamId: 'team-opp',
					nextSeries: { label: 'Week 1' }
				}
			],
			memberships: [
				...base.memberships,
				{
					id: 'member-us-1-b',
					playerId: 'us-1',
					teamId: 'team-us-b',
					contextId: 'context-b',
					position: 1,
					source: 'manual'
				}
			]
		};
		const history = evidence({
			players: [
				{
					playerId: 'us-1',
					side: 'us',
					name: 'Alpha',
					position: 1,
					league: [leagueSample(99, 5, 4)],
					pub: [],
					warnings: []
				}
			]
		});

		const reportA = buildManualReport({ ...second, activeMatchupId: 'matchup-manual' }, history);
		const reportB = buildManualReport({ ...second, activeMatchupId: 'matchup-b' }, history);
		const poolA = reportA.plannedPicks.find((pool) => pool.player.id === 'us-1');
		const poolB = reportB.plannedPicks.find((pool) => pool.player.id === 'us-1');

		expect(poolA?.heroes.map((hero) => hero.heroId)).toEqual([11, 10, 99]);
		expect(poolB?.heroes.map((hero) => hero.heroId)).toEqual([11, 10, 99]);
		expect(poolB?.heroes.map((hero) => hero.source)).toEqual(['manual', 'manual', 'league']);
	});
});
