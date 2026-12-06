import { describe, expect, it } from 'vitest';
import type { Ggd2lImportPlayer, Ggd2lImportResult } from '../domain/import';
import type { Workspace } from '../domain/workspace';
import { buildManualReport } from '../recommendations/report';
import { createEmptyWorkspace } from '../storage/local/workspace';
import { activeMatchup, rosterForSide } from './view';
import { applyGgd2lImport } from './import-merge';

const NOW = '2026-12-06T12:00:00.000Z';

function player(
	sourceId: string,
	name: string,
	openDotaAccountId?: number,
	position?: 1 | 2 | 3 | 4 | 5
): Ggd2lImportPlayer {
	return {
		sourceId,
		name,
		...(openDotaAccountId !== undefined ? { openDotaAccountId } : {}),
		...(position !== undefined ? { position } : {}),
		history: []
	};
}

function result(overrides: Partial<Ggd2lImportResult> = {}): Ggd2lImportResult {
	const ourTeam = { id: 'team-1', name: 'Our Team', url: 'https://us.ggd2l.com/teams/team-1' };
	const opponentTeam = {
		id: 'team-2',
		name: 'Opponent Team',
		url: 'https://us.ggd2l.com/teams/team-2'
	};

	return {
		input: 'profile-1',
		playerId: 'profile-1',
		profileUrl: 'https://us.ggd2l.com/players/profile-1',
		player: player('profile-1', 'Alpha', 111, 1),
		context: {
			sourceId: 'season-2',
			name: 'Season 2',
			url: 'https://us.ggd2l.com/seasons/season-2'
		},
		ourTeam,
		opponentTeam,
		nextSeries: {
			id: 'series-1',
			url: 'https://us.ggd2l.com/matches/series-1',
			label: 'Week 5',
			status: 'upcoming'
		},
		ourRoster: {
			team: ourTeam,
			history: [],
			players: [player('profile-1', 'Alpha', 111, 1), player('player-2', 'Bravo', 222, 2)]
		},
		opponentRoster: {
			team: opponentTeam,
			history: [],
			players: [player('player-3', 'Charlie', 333, 1)]
		},
		warnings: [],
		stages: [],
		fetchedAt: NOW,
		stale: false,
		requests: 4,
		cacheHits: 0,
		staleHits: 0,
		requestLimit: 13,
		...overrides
	};
}

function workspace(): Workspace {
	return createEmptyWorkspace({ id: 'workspace-1', name: 'Plan', now: NOW });
}

describe('applyGgd2lImport', () => {
	it('populates both rosters and stores source ids without duplicating global players', () => {
		const merged = applyGgd2lImport(workspace(), result(), { now: NOW });
		const mergedWorkspace = merged.workspace;

		expect(merged.summary.playersAdded).toBe(3);
		expect(mergedWorkspace.players).toHaveLength(3);
		expect(mergedWorkspace.players.map((entry) => entry.ggd2lPlayerId)).toEqual([
			'profile-1',
			'player-2',
			'player-3'
		]);
		expect(mergedWorkspace.players.map((entry) => entry.openDotaAccountId)).toEqual([
			111, 222, 333
		]);
		expect(rosterForSide(mergedWorkspace, 'us').map((entry) => entry.player.name)).toEqual([
			'Alpha',
			'Bravo'
		]);
		expect(rosterForSide(mergedWorkspace, 'opponent').map((entry) => entry.player.name)).toEqual([
			'Charlie'
		]);
		expect(activeMatchup(mergedWorkspace)?.nextSeries?.id).toBe('series-1');
	});

	it('reuses a global player who appears in both rosters by source identity', () => {
		const shared = player('shared-player', 'Shared', 999, 1);
		const imported = result({
			ourRoster: {
				team: result().ourTeam!,
				history: [],
				players: [shared]
			},
			opponentRoster: {
				team: result().opponentTeam!,
				history: [],
				players: [{ ...shared, position: 2 }]
			}
		});

		const merged = applyGgd2lImport(workspace(), imported, { now: NOW });

		expect(merged.workspace.players).toHaveLength(1);
		expect(merged.workspace.memberships).toHaveLength(2);
		expect(merged.workspace.memberships.map((membership) => membership.position).sort()).toEqual([
			1, 2
		]);
	});

	it('does not overwrite manual names, notes, pools, counters, or overrides on refresh', () => {
		let current = applyGgd2lImport(workspace(), result(), { now: NOW }).workspace;
		const alpha = current.players.find((entry) => entry.ggd2lPlayerId === 'profile-1');
		if (!alpha) throw new Error('Expected imported player');
		current = {
			...current,
			players: current.players.map((entry) =>
				entry.id === alpha.id ? { ...entry, name: 'Manual Alpha', note: 'Manual note' } : entry
			),
			preferences: [
				{
					id: 'pref-1',
					playerId: alpha.id,
					position: 1,
					heroId: 10,
					order: 0,
					source: 'manual',
					note: 'Manual pool'
				}
			],
			counterRules: [
				{ id: 'counter-1', plannedHeroId: 10, enemyHeroId: 20, order: 0, note: 'Manual' }
			],
			counterOverrides: [
				{ id: 'override-1', plannedHeroId: 10, enemyHeroId: 21, note: 'Manual override' }
			]
		};

		const refreshed = applyGgd2lImport(
			current,
			result({
				ourRoster: {
					team: result().ourTeam!,
					history: [],
					players: [
						player('profile-1', 'Changed Name', 111, 4),
						player('player-2', 'Bravo', 222, 2)
					]
				}
			}),
			{ now: '2026-12-06T13:00:00.000Z' }
		).workspace;

		const refreshedAlpha = refreshed.players.find((entry) => entry.ggd2lPlayerId === 'profile-1');
		expect(refreshedAlpha?.name).toBe('Manual Alpha');
		expect(refreshedAlpha?.note).toBe('Manual note');
		expect(refreshed.preferences).toEqual(current.preferences);
		expect(refreshed.counterRules).toEqual(current.counterRules);
		expect(refreshed.counterOverrides).toEqual(current.counterOverrides);
		expect(
			refreshed.memberships.find((membership) => membership.playerId === refreshedAlpha?.id)
				?.position
		).toBe(1);
	});

	it('keeps a second context and its matchup while one player moves teams and positions', () => {
		const first = applyGgd2lImport(workspace(), result(), { now: NOW }).workspace;

		const second = applyGgd2lImport(
			first,
			result({
				context: { sourceId: 'season-3', name: 'Season 3' },
				ourTeam: { id: 'team-3', name: 'New Team', url: 'https://us.ggd2l.com/teams/team-3' },
				opponentTeam: {
					id: 'team-4',
					name: 'Other Opponent',
					url: 'https://us.ggd2l.com/teams/team-4'
				},
				ourRoster: {
					team: { id: 'team-3', name: 'New Team', url: 'https://us.ggd2l.com/teams/team-3' },
					history: [],
					players: [player('profile-1', 'Alpha', 111, 3)]
				},
				opponentRoster: {
					team: {
						id: 'team-4',
						name: 'Other Opponent',
						url: 'https://us.ggd2l.com/teams/team-4'
					},
					history: [],
					players: []
				}
			}),
			{ now: '2026-12-06T14:00:00.000Z' }
		);

		expect(second.summary.playersAdded).toBe(0);
		expect(
			second.workspace.players.filter((entry) => entry.ggd2lPlayerId === 'profile-1')
		).toHaveLength(1);
		const alphaMemberships = second.workspace.memberships.filter(
			(entry) =>
				entry.playerId ===
				second.workspace.players.find((candidate) => candidate.ggd2lPlayerId === 'profile-1')?.id
		);
		expect(alphaMemberships.map((entry) => entry.position).sort()).toEqual([1, 3]);
		expect(second.workspace.matchups).toHaveLength(3);
		expect(second.workspace.contexts.map((entry) => entry.sourceId)).toEqual([
			undefined,
			'season-2',
			'season-3'
		]);
		expect(rosterForSide(second.workspace, 'us').map((entry) => entry.player.name)).toEqual([
			'Alpha'
		]);
	});

	it('keeps one global player pool across contexts while reporting the active position', () => {
		let current = applyGgd2lImport(workspace(), result(), { now: NOW }).workspace;
		const alpha = current.players.find((entry) => entry.ggd2lPlayerId === 'profile-1');
		if (!alpha) throw new Error('Expected imported player');
		current = {
			...current,
			preferences: [
				{
					id: 'pref-p1',
					playerId: alpha.id,
					position: 1,
					heroId: 10,
					order: 0,
					source: 'manual'
				},
				{
					id: 'pref-p3',
					playerId: alpha.id,
					position: 3,
					heroId: 13,
					order: 0,
					source: 'manual'
				}
			]
		};

		const second = applyGgd2lImport(
			current,
			result({
				context: { sourceId: 'season-3', name: 'Season 3' },
				ourTeam: { id: 'team-3', name: 'New Team', url: 'https://us.ggd2l.com/teams/team-3' },
				opponentTeam: undefined,
				ourRoster: {
					team: { id: 'team-3', name: 'New Team', url: 'https://us.ggd2l.com/teams/team-3' },
					history: [],
					players: [player('profile-1', 'Alpha', 111, 3)]
				},
				opponentRoster: undefined,
				nextSeries: undefined
			}),
			{ now: '2026-12-06T14:00:00.000Z' }
		).workspace;

		const report = buildManualReport(second);
		expect(report.plannedPicks).toHaveLength(1);
		expect(report.plannedPicks[0]?.membership.position).toBe(3);
		expect(report.plannedPicks[0]?.heroes.map((hero) => hero.heroId)).toEqual([13]);
		expect(second.preferences).toHaveLength(2);
	});

	it('reconciles split GGD2L and OpenDota identities, memberships, and pools', () => {
		const first = applyGgd2lImport(
			workspace(),
			result({
				player: player('profile-1', 'Alpha'),
				ourRoster: {
					team: result().ourTeam!,
					history: [],
					players: [player('profile-1', 'Alpha')]
				},
				opponentTeam: undefined,
				opponentRoster: undefined,
				nextSeries: undefined
			}),
			{ now: NOW }
		).workspace;

		const second = applyGgd2lImport(
			first,
			result({
				context: { sourceId: 'season-3', name: 'Season 3' },
				player: player('other-profile', 'Alpha', 111, 3),
				ourTeam: { id: 'team-3', name: 'New Team', url: 'https://us.ggd2l.com/teams/team-3' },
				ourRoster: {
					team: { id: 'team-3', name: 'New Team', url: 'https://us.ggd2l.com/teams/team-3' },
					history: [],
					players: [player('other-profile', 'Alpha', 111, 3)]
				},
				opponentTeam: undefined,
				opponentRoster: undefined,
				nextSeries: undefined
			}),
			{ now: '2026-12-06T13:00:00.000Z' }
		).workspace;

		const openDotaPlayer = second.players.find((candidate) => candidate.openDotaAccountId === 111);
		const ggd2lPlayer = second.players.find((candidate) => candidate.ggd2lPlayerId === 'profile-1');
		if (!openDotaPlayer || !ggd2lPlayer) throw new Error('Expected both split identities');
		second.players = second.players.map((candidate) =>
			candidate.id === openDotaPlayer.id ? { ...candidate, note: 'Manual split note' } : candidate
		);
		second.preferences = [
			...second.preferences,
			{
				id: 'pref-canonical',
				playerId: ggd2lPlayer.id,
				position: 3,
				heroId: 13,
				order: 0,
				source: 'manual',
				note: 'Canonical pool'
			},
			{
				id: 'pref-split',
				playerId: openDotaPlayer.id,
				position: 3,
				heroId: 13,
				order: 0,
				source: 'manual',
				note: 'Manual split pool'
			}
		];

		const reconciled = applyGgd2lImport(second, result(), {
			now: '2026-12-06T14:00:00.000Z'
		});

		const players = reconciled.workspace.players.filter(
			(candidate) => candidate.ggd2lPlayerId === 'profile-1' || candidate.openDotaAccountId === 111
		);
		expect(players).toHaveLength(1);
		expect(players[0]?.note).toBe('Manual split note');
		expect(
			reconciled.workspace.memberships.filter(
				(membership) => membership.playerId === players[0]?.id
			)
		).toHaveLength(2);
		const mergedPreference = reconciled.workspace.preferences.find(
			(preference) => preference.id === 'pref-canonical'
		);
		expect(mergedPreference?.playerId).toBe(players[0]?.id);
		expect(mergedPreference?.note).toBe('Canonical pool · Manual split pool');
		expect(reconciled.summary.warnings.join(' ')).toContain('Merged');
	});

	it('re-points duplicate memberships without touching a teammate in the same context/team', () => {
		const base = createEmptyWorkspace({ id: 'split-team', name: 'Split team', now: NOW });
		const setup: Workspace = {
			...base,
			contexts: [{ id: 'context-ggd2l', source: 'ggd2l', sourceId: 'season-2', name: 'Season 2' }],
			teams: [{ id: 'team-local', sourceId: 'team-1', name: 'Our Team' }],
			players: [
				{ id: 'canonical', name: 'Alpha', ggd2lPlayerId: 'profile-1' },
				{ id: 'duplicate', name: 'Alpha', openDotaAccountId: 111 },
				{ id: 'teammate', name: 'Mate' }
			],
			memberships: [
				{
					id: 'member-duplicate',
					playerId: 'duplicate',
					teamId: 'team-local',
					contextId: 'context-ggd2l',
					position: 2,
					source: 'manual'
				},
				{
					id: 'member-teammate',
					playerId: 'teammate',
					teamId: 'team-local',
					contextId: 'context-ggd2l',
					position: 4,
					source: 'manual'
				}
			]
		};

		const merged = applyGgd2lImport(setup, result(), { now: NOW }).workspace;

		const canonicalMembership = merged.memberships.find(
			(membership) => membership.playerId === 'canonical'
		);
		const teammateMembership = merged.memberships.find(
			(membership) => membership.playerId === 'teammate'
		);
		expect(canonicalMembership).toMatchObject({ position: 2, source: 'manual' });
		expect(teammateMembership).toEqual(setup.memberships[1]);
	});

	it('stops a split-identity merge when both names are nonempty and differ', () => {
		const base = createEmptyWorkspace({ id: 'name-conflict', name: 'Name conflict', now: NOW });
		const setup: Workspace = {
			...base,
			contexts: [{ id: 'context-ggd2l', source: 'ggd2l', sourceId: 'season-2', name: 'Season 2' }],
			teams: [{ id: 'team-local', sourceId: 'team-1', name: 'Our Team' }],
			players: [
				{ id: 'canonical', name: 'Alpha', ggd2lPlayerId: 'profile-1' },
				{ id: 'duplicate', name: 'Manual Alpha', openDotaAccountId: 111, note: 'Manual note' }
			],
			memberships: [
				{
					id: 'member-duplicate',
					playerId: 'duplicate',
					teamId: 'team-local',
					contextId: 'context-ggd2l',
					position: 2,
					source: 'manual'
				}
			],
			preferences: [
				{
					id: 'pref-duplicate',
					playerId: 'duplicate',
					position: 2,
					heroId: 10,
					order: 0,
					source: 'manual',
					note: 'Manual pool'
				}
			]
		};

		const merged = applyGgd2lImport(setup, result(), { now: NOW });

		expect(
			merged.workspace.players.filter(
				(entry) => entry.id === 'canonical' || entry.id === 'duplicate'
			)
		).toEqual(setup.players);
		expect(merged.workspace.memberships.find((entry) => entry.id === 'member-duplicate')).toEqual(
			setup.memberships[0]
		);
		expect(merged.workspace.memberships.some((entry) => entry.playerId === 'canonical')).toBe(
			false
		);
		expect(merged.workspace.preferences).toContainEqual(setup.preferences[0]);
		expect(merged.summary.warnings.join(' ')).toContain('Conflicting names');
	});

	it('keeps both matchups for the same series imported from opposite team perspectives', () => {
		const first = applyGgd2lImport(workspace(), result(), { now: NOW }).workspace;

		const opposite = applyGgd2lImport(
			first,
			result({
				ourTeam: { id: 'team-2', name: 'Opponent Team', url: 'https://us.ggd2l.com/teams/team-2' },
				opponentTeam: {
					id: 'team-1',
					name: 'Our Team',
					url: 'https://us.ggd2l.com/teams/team-1'
				},
				ourRoster: {
					team: { id: 'team-2', name: 'Opponent Team', url: 'https://us.ggd2l.com/teams/team-2' },
					history: [],
					players: [player('player-3', 'Charlie', 333, 1)]
				},
				opponentRoster: {
					team: { id: 'team-1', name: 'Our Team', url: 'https://us.ggd2l.com/teams/team-1' },
					history: [],
					players: [player('profile-1', 'Alpha', 111, 1)]
				}
			}),
			{ now: '2026-12-06T13:00:00.000Z' }
		);

		const contextMatchups = opposite.workspace.matchups.filter(
			(matchup) => matchup.contextId === opposite.summary.contextId
		);
		expect(contextMatchups).toHaveLength(2);
		expect(contextMatchups.map((matchup) => matchup.ourTeamId)).toHaveLength(2);
		expect(new Set(contextMatchups.map((matchup) => matchup.ourTeamId)).size).toBe(2);
		expect(contextMatchups.map((matchup) => matchup.opponentTeamId)).toHaveLength(2);
	});

	it('keeps unknown-season imports isolated when their context keys differ', () => {
		const first = applyGgd2lImport(
			workspace(),
			result({ context: { sourceId: 'unknown:first', name: 'GGD2L (season unknown)' } }),
			{ now: NOW }
		).workspace;
		const second = applyGgd2lImport(
			first,
			result({
				context: { sourceId: 'unknown:second', name: 'GGD2L (season unknown)' },
				ourTeam: { id: 'team-3', name: 'Other Team', url: 'https://us.ggd2l.com/teams/team-3' },
				opponentTeam: undefined,
				opponentRoster: undefined
			}),
			{ now: '2026-12-06T13:00:00.000Z' }
		).workspace;

		expect(
			second.contexts.filter((context) => context.sourceId?.startsWith('unknown:'))
		).toHaveLength(2);
		expect(second.matchups).toHaveLength(3);
	});

	it('keeps two matchups in one season when different teams import', () => {
		const first = applyGgd2lImport(workspace(), result(), { now: NOW }).workspace;

		const second = applyGgd2lImport(
			first,
			result({
				context: { sourceId: 'season-2', name: 'Season 2' },
				ourTeam: { id: 'team-3', name: 'Second Team', url: 'https://us.ggd2l.com/teams/team-3' },
				opponentTeam: {
					id: 'team-4',
					name: 'Other Opponent',
					url: 'https://us.ggd2l.com/teams/team-4'
				},
				nextSeries: {
					id: 'series-2',
					url: 'https://us.ggd2l.com/matches/series-2',
					label: 'Week 6',
					status: 'upcoming'
				},
				ourRoster: {
					team: { id: 'team-3', name: 'Second Team', url: 'https://us.ggd2l.com/teams/team-3' },
					history: [],
					players: []
				},
				opponentRoster: {
					team: {
						id: 'team-4',
						name: 'Other Opponent',
						url: 'https://us.ggd2l.com/teams/team-4'
					},
					history: [],
					players: []
				}
			}),
			{ now: '2026-12-06T13:00:00.000Z' }
		);

		const seasonMatchups = second.workspace.matchups.filter(
			(matchup) => matchup.contextId === second.summary.contextId
		);
		expect(seasonMatchups).toHaveLength(2);
		expect(seasonMatchups.map((matchup) => matchup.nextSeries?.id).sort()).toEqual([
			'series-1',
			'series-2'
		]);
		expect(second.workspace.activeMatchupId).toBe(second.summary.matchupId);
	});

	it('preserves a manually completed opponent when the same partial matchup is refreshed', () => {
		const partial = applyGgd2lImport(
			workspace(),
			result({
				opponentTeam: undefined,
				opponentRoster: undefined,
				nextSeries: undefined
			}),
			{ now: NOW }
		).workspace;
		const partialMatchup = activeMatchup(partial);
		if (!partialMatchup) throw new Error('Expected partial matchup');
		const manualTeam = { id: 'manual-rival', name: 'Manual Rival' };
		const withManualCompletion: Workspace = {
			...partial,
			teams: [...partial.teams, manualTeam],
			matchups: partial.matchups.map((matchup) =>
				matchup.id === partialMatchup.id
					? {
							...matchup,
							opponentTeamId: manualTeam.id,
							nextSeries: { label: 'Manual week' }
						}
					: matchup
			)
		};

		const refreshed = applyGgd2lImport(withManualCompletion, result(), {
			now: '2026-12-06T13:00:00.000Z'
		});

		const active = activeMatchup(refreshed.workspace);
		expect(active?.opponentTeamId).toBe(manualTeam.id);
		expect(active?.nextSeries).toMatchObject({ id: 'series-1', label: 'Manual week' });
	});

	it('keeps a previous valid opponent when a later refresh omits it', () => {
		const first = applyGgd2lImport(workspace(), result(), { now: NOW }).workspace;
		const refreshed = applyGgd2lImport(
			first,
			result({ opponentTeam: undefined, opponentRoster: undefined }),
			{ now: '2026-12-06T13:00:00.000Z' }
		).workspace;

		expect(activeMatchup(refreshed)?.opponentTeamId).toBeDefined();
		expect(rosterForSide(refreshed, 'opponent')).toHaveLength(1);
	});

	it('keeps successful team data and allows manual completion when the opponent is missing', () => {
		const merged = applyGgd2lImport(
			workspace(),
			result({
				opponentTeam: undefined,
				opponentRoster: undefined,
				nextSeries: undefined,
				warnings: [
					{
						stage: 'opponent',
						code: 'missing-next-series',
						message: 'No opponent'
					}
				]
			}),
			{ now: NOW }
		);

		expect(rosterForSide(merged.workspace, 'us').map((entry) => entry.player.name)).toEqual([
			'Alpha',
			'Bravo'
		]);
		expect(rosterForSide(merged.workspace, 'opponent')).toEqual([]);
		expect(activeMatchup(merged.workspace)?.opponentTeamId).toBeUndefined();
		expect(activeMatchup(merged.workspace)?.nextSeries).toBeUndefined();
	});

	it('preserves a manually typed series label while adding imported match metadata', () => {
		const base = workspace();
		const matchup = base.matchups[0];
		if (!matchup) throw new Error('Expected manual matchup');
		const withLabel: Workspace = {
			...base,
			contexts: [
				...base.contexts,
				{
					id: 'context-ggd2l',
					source: 'ggd2l',
					sourceId: 'season-2',
					name: 'Season 2'
				}
			],
			matchups: [
				{
					...matchup,
					contextId: 'context-ggd2l',
					nextSeries: { label: 'Manual label' }
				}
			]
		};

		const merged = applyGgd2lImport(withLabel, result(), { now: NOW });

		const manualMatchup = merged.workspace.matchups.find((entry) => entry.id === matchup.id);
		expect(manualMatchup?.nextSeries?.label).toBe('Manual label');
		expect(manualMatchup?.contextId).toBe('context-ggd2l');
		expect(activeMatchup(merged.workspace)?.nextSeries).toMatchObject({
			id: 'series-1',
			label: 'Week 5',
			status: 'upcoming'
		});
	});
});
