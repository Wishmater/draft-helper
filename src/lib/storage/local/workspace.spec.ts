import { describe, expect, it } from 'vitest';
import type { Workspace } from '../../domain/workspace';
import {
	createEmptyWorkspace,
	parseStoredWorkspace,
	serializeWorkspace,
	WORKSPACE_SCHEMA_VERSION
} from './workspace';

const NOW = '2026-12-06T12:00:00.000Z';

function populatedWorkspace(): Workspace {
	return {
		...createEmptyWorkspace({ id: 'workspace-1', name: 'League prep', now: NOW }),
		contexts: [
			{ id: 'context-manual', source: 'manual', name: 'Manual' },
			{
				id: 'context-ggd2l',
				source: 'ggd2l',
				sourceId: 'season-2',
				name: 'Season 2',
				url: 'https://us.ggd2l.com/seasons/season-2',
				importedAt: NOW
			}
		],
		teams: [
			{ id: 'team-us', name: 'Our Team', url: 'https://us.ggd2l.com/teams/team-us' },
			{ id: 'team-opponent', name: 'Opponent Team', sourceId: 'gg-team-2' }
		],
		memberships: [
			{
				id: 'member-1',
				playerId: 'player-1',
				teamId: 'team-us',
				contextId: 'context-ggd2l',
				position: 1,
				source: 'ggd2l',
				importedAt: NOW
			},
			{
				id: 'member-2',
				playerId: 'player-1',
				teamId: 'team-us',
				contextId: 'context-manual',
				position: 3,
				source: 'manual'
			},
			{
				id: 'member-3',
				playerId: 'player-2',
				teamId: 'team-opponent',
				contextId: 'context-ggd2l',
				position: 2,
				source: 'manual'
			}
		],
		matchups: [
			{
				id: 'matchup-manual',
				contextId: 'context-manual',
				ourTeamId: 'team-us'
			},
			{
				id: 'matchup-ggd2l',
				contextId: 'context-ggd2l',
				ourTeamId: 'team-us',
				opponentTeamId: 'team-opponent',
				nextSeries: {
					id: 'series-1',
					url: 'https://us.ggd2l.com/matches/series-1',
					label: 'Week 5',
					scheduledAt: '2026-12-12T22:00:00.000Z',
					status: 'upcoming'
				},
				importedAt: NOW
			}
		],
		activeMatchupId: 'matchup-ggd2l',
		players: [
			{
				id: 'player-1',
				name: 'Alpha',
				ggd2lPlayerId: 'gg-player-1',
				openDotaAccountId: 123456789,
				note: 'Captain'
			},
			{ id: 'player-2', name: 'Bravo' }
		],
		preferences: [
			{
				id: 'pref-1',
				playerId: 'player-1',
				position: 1,
				heroId: 10,
				heroName: 'Morphling',
				order: 0,
				source: 'manual',
				note: 'Comfort pick'
			},
			{
				id: 'pref-2',
				playerId: 'player-1',
				position: 1,
				heroId: 11,
				order: 1,
				source: 'manual',
				excluded: true,
				note: 'Never pick'
			},
			{
				id: 'pref-3',
				playerId: 'player-1',
				position: 3,
				heroId: 12,
				order: 0,
				source: 'league'
			}
		],
		counterRules: [
			{
				id: 'counter-1',
				plannedHeroId: 10,
				plannedHeroName: 'Morphling',
				enemyHeroId: 20,
				enemyHeroName: 'Axe',
				order: 0,
				note: 'Calls the illusion'
			}
		],
		counterOverrides: [
			{ id: 'override-1', plannedHeroId: 10, enemyHeroId: 21, note: 'Not a real counter' }
		]
	};
}

describe('createEmptyWorkspace', () => {
	it('creates a versioned workspace with a manual context and matchup', () => {
		const workspace = createEmptyWorkspace({ id: 'workspace-1', now: NOW });

		expect(workspace.schemaVersion).toBe(WORKSPACE_SCHEMA_VERSION);
		expect(workspace.id).toBe('workspace-1');
		expect(workspace.createdAt).toBe(NOW);
		expect(workspace.updatedAt).toBe(NOW);
		expect(workspace.players).toEqual([]);
		expect(workspace.contexts).toEqual([
			{ id: 'context-manual', source: 'manual', name: 'Manual' }
		]);
		expect(workspace.matchups).toEqual([{ id: 'matchup-manual', contextId: 'context-manual' }]);
		expect(workspace.activeMatchupId).toBe('matchup-manual');
		expect(workspace.preferences).toEqual([]);
		expect(workspace.counterRules).toEqual([]);
		expect(workspace.counterOverrides).toEqual([]);
	});
});

describe('workspace serialization', () => {
	it('round-trips a populated schema-3 workspace', () => {
		const workspace = populatedWorkspace();
		const result = parseStoredWorkspace(serializeWorkspace(workspace), { now: NOW });

		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error('Expected workspace to parse');

		expect(result.workspace).toEqual(workspace);
		expect(result.warnings).toEqual([]);
		expect(result.migratedFrom).toBeUndefined();
	});

	it('rejects invalid JSON and non-object payloads', () => {
		const invalidJson = parseStoredWorkspace('{', { now: NOW });
		const notObject = parseStoredWorkspace('[]', { now: NOW });
		const empty = parseStoredWorkspace('', { now: NOW });

		expect(invalidJson.ok).toBe(false);
		expect(invalidJson.warnings[0]).toContain('JSON');
		expect(notObject.ok).toBe(false);
		expect(notObject.warnings[0]).toContain('JSON object');
		expect(empty.ok).toBe(false);
	});

	it('rejects a newer schema version instead of guessing', () => {
		const result = parseStoredWorkspace(
			JSON.stringify({ schemaVersion: WORKSPACE_SCHEMA_VERSION + 1 }),
			{ now: NOW }
		);

		expect(result.ok).toBe(false);
		expect(result.warnings[0]).toContain('newer than this app supports');
	});

	it('migrates unversioned data and keeps legacy manual records', () => {
		const legacy = {
			id: 'legacy-workspace',
			name: 'Legacy',
			preferences: [
				{
					playerId: 'player-1',
					position: 1,
					heroId: 10,
					excluded: true,
					note: 'Old exclusion'
				}
			],
			counterRules: [{ plannedHeroId: 10, enemyHeroId: 20, note: 'Old counter' }]
		};

		const result = parseStoredWorkspace(JSON.stringify(legacy), { now: NOW });

		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error('Expected legacy workspace to parse');

		expect(result.migratedFrom).toBe(0);
		expect(result.warnings).toContain('Migrated an unversioned workspace to schema version 1.');
		expect(result.workspace.schemaVersion).toBe(WORKSPACE_SCHEMA_VERSION);
		expect(result.workspace.createdAt).toBe(NOW);
		expect(result.workspace.players).toEqual([]);
		expect(result.workspace.counterOverrides).toEqual([]);
		expect(result.workspace.contexts[0]?.source).toBe('manual');
		expect(result.workspace.preferences[0]).toMatchObject({
			id: 'preference-0',
			playerId: 'player-1',
			position: 1,
			heroId: 10,
			order: 0,
			source: 'manual',
			excluded: true,
			note: 'Old exclusion'
		});
		expect(result.workspace.counterRules[0]).toMatchObject({
			id: 'counter-rule-0',
			plannedHeroId: 10,
			enemyHeroId: 20,
			order: 0,
			note: 'Old counter'
		});
	});

	it('migrates Task 04 sequential hero ids before moving to schema 3', () => {
		const raw = {
			schemaVersion: 1,
			id: 'task-04-workspace',
			name: 'Old manual plan',
			createdAt: NOW,
			updatedAt: NOW,
			players: [
				{ id: 'us-1', name: 'Alpha', side: 'us', position: 1 },
				{ id: 'opp-1', name: 'Bravo', side: 'opponent', position: 2 }
			],
			preferences: [
				{
					id: 'pref-1',
					playerId: 'us-1',
					position: 1,
					heroId: 121,
					heroName: 'Mars',
					order: 0,
					source: 'manual'
				},
				{
					id: 'pref-2',
					playerId: 'opp-1',
					position: 2,
					heroId: 127,
					heroName: 'Kez',
					order: 0,
					source: 'manual'
				}
			],
			counterRules: [
				{
					id: 'counter-1',
					plannedHeroId: 121,
					enemyHeroId: 127,
					order: 0
				}
			],
			counterOverrides: [{ id: 'override-1', plannedHeroId: 127, enemyHeroId: 121 }]
		};

		const result = parseStoredWorkspace(JSON.stringify(raw), { now: NOW });

		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error('Expected Task 04 workspace to parse');

		expect(result.workspace.players).toEqual([
			{ id: 'us-1', name: 'Alpha' },
			{ id: 'opp-1', name: 'Bravo' }
		]);
		expect(result.workspace.memberships).toEqual([
			expect.objectContaining({
				playerId: 'us-1',
				teamId: 'team-our',
				position: 1,
				source: 'manual'
			}),
			expect.objectContaining({
				playerId: 'opp-1',
				teamId: 'team-opponent',
				position: 2,
				source: 'manual'
			})
		]);
		expect(result.workspace.preferences.map((preference) => preference.heroId)).toEqual([129, 145]);
		expect(result.workspace.counterRules[0]?.plannedHeroId).toBe(129);
		expect(result.workspace.counterRules[0]?.enemyHeroId).toBe(145);
		expect(result.workspace.counterOverrides[0]?.plannedHeroId).toBe(145);
		expect(result.workspace.counterOverrides[0]?.enemyHeroId).toBe(129);
	});

	it('migrates schema 2 into global players and context memberships without losing manual work', () => {
		const raw = {
			schemaVersion: 2,
			id: 'schema-2-workspace',
			name: 'Season plan',
			createdAt: NOW,
			updatedAt: NOW,
			ourTeam: {
				id: 'gg-team-1',
				name: 'Our Team',
				url: 'https://us.ggd2l.com/teams/gg-team-1'
			},
			opponentTeam: { name: 'Opponent Team' },
			nextSeries: { id: 'series-1', label: 'Week 5', status: 'upcoming' },
			players: [
				{
					id: 'us-1',
					name: 'Alpha',
					side: 'us',
					position: 1,
					ggd2lPlayerId: 'gg-player-1',
					openDotaAccountId: 123456789,
					note: 'Captain'
				},
				{ id: 'opp-1', name: 'Bravo', side: 'opponent', position: 3 }
			],
			preferences: [
				{
					id: 'pref-1',
					playerId: 'us-1',
					position: 1,
					heroId: 10,
					order: 0,
					source: 'manual',
					note: 'Comfort pick'
				}
			],
			counterRules: [
				{
					id: 'counter-1',
					plannedHeroId: 10,
					enemyHeroId: 20,
					order: 0,
					note: 'Manual counter'
				}
			],
			counterOverrides: [{ id: 'override-1', plannedHeroId: 10, enemyHeroId: 21, note: 'Ignore' }]
		};

		const result = parseStoredWorkspace(JSON.stringify(raw), { now: NOW });

		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error('Expected schema 2 workspace to parse');

		expect(result.warnings).toContain(
			'Migrated schema 2 players into global identities and competition-specific team memberships.'
		);
		expect(result.workspace.players).toEqual([
			{
				id: 'us-1',
				name: 'Alpha',
				ggd2lPlayerId: 'gg-player-1',
				openDotaAccountId: 123456789,
				note: 'Captain'
			},
			{ id: 'opp-1', name: 'Bravo' }
		]);
		expect(result.workspace.teams).toEqual([
			{
				id: 'team-our',
				sourceId: 'gg-team-1',
				name: 'Our Team',
				url: 'https://us.ggd2l.com/teams/gg-team-1'
			},
			{ id: 'team-opponent', name: 'Opponent Team' }
		]);
		expect(result.workspace.memberships).toEqual([
			{
				id: 'membership-us-1',
				playerId: 'us-1',
				teamId: 'team-our',
				contextId: 'context-manual',
				position: 1,
				source: 'manual'
			},
			{
				id: 'membership-opp-1',
				playerId: 'opp-1',
				teamId: 'team-opponent',
				contextId: 'context-manual',
				position: 3,
				source: 'manual'
			}
		]);
		expect(result.workspace.matchups[0]).toMatchObject({
			contextId: 'context-manual',
			ourTeamId: 'team-our',
			opponentTeamId: 'team-opponent',
			nextSeries: { id: 'series-1', label: 'Week 5', status: 'upcoming' }
		});
		expect(result.workspace.activeMatchupId).toBe('matchup-manual');
		expect(result.workspace.preferences).toEqual(raw.preferences);
		expect(result.workspace.counterRules).toEqual(raw.counterRules);
		expect(result.workspace.counterOverrides).toEqual(raw.counterOverrides);
	});

	it('normalizes invalid schema-3 fields without dropping valid manual work', () => {
		const raw = {
			...populatedWorkspace(),
			teams: 'not-an-array',
			memberships: [
				...populatedWorkspace().memberships,
				{ id: 'bad-membership', playerId: 'missing', teamId: 'team-us', contextId: 'context-ggd2l' }
			],
			matchups: [{ id: 'matchup-manual', contextId: 'context-manual' }],
			preferences: [
				...populatedWorkspace().preferences,
				{
					id: 'bad-pref',
					playerId: 'player-1',
					position: 9,
					heroId: 10,
					order: 0,
					source: 'manual'
				}
			]
		};

		const result = parseStoredWorkspace(JSON.stringify(raw), { now: NOW });

		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error('Expected workspace to parse');

		expect(result.workspace.teams).toEqual([]);
		expect(result.workspace.memberships).toEqual([]);
		expect(result.warnings).toContain('teams was not an array; using an empty list.');
		expect(result.warnings.some((warning) => warning.includes('Dropped a membership'))).toBe(true);
		expect(result.warnings.some((warning) => warning.includes('preferences[3] is missing'))).toBe(
			true
		);
		expect(result.workspace.preferences).toHaveLength(3);
	});
});
