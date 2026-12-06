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
		ourTeam: { id: 'team-us', name: 'Our Team', url: 'https://us.ggd2l.com/teams/team-us' },
		opponentTeam: { name: 'Opponent Team' },
		nextSeries: {
			id: 'series-1',
			url: 'https://us.ggd2l.com/matches/series-1',
			label: 'Week 5',
			scheduledAt: '2026-12-12T22:00:00.000Z',
			status: 'upcoming'
		},
		players: [
			{
				id: 'player-1',
				name: 'Alpha',
				side: 'us',
				position: 1,
				ggd2lPlayerId: 'gg-player-1',
				openDotaAccountId: 123456789,
				note: 'Captain'
			},
			{ id: 'player-2', name: 'Bravo', side: 'opponent', position: 2 }
		],
		preferences: [
			{
				id: 'pref-1',
				playerId: 'player-1',
				position: 1,
				heroId: 10,
				heroName: 'Terrorblade',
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
				position: 1,
				heroId: 12,
				order: 2,
				source: 'league'
			}
		],
		counterRules: [
			{
				id: 'counter-1',
				plannedHeroId: 10,
				plannedHeroName: 'Terrorblade',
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
	it('creates a versioned workspace with empty collections', () => {
		const workspace = createEmptyWorkspace({ id: 'workspace-1', now: NOW });

		expect(workspace.schemaVersion).toBe(WORKSPACE_SCHEMA_VERSION);
		expect(workspace.id).toBe('workspace-1');
		expect(workspace.createdAt).toBe(NOW);
		expect(workspace.updatedAt).toBe(NOW);
		expect(workspace.players).toEqual([]);
		expect(workspace.preferences).toEqual([]);
		expect(workspace.counterRules).toEqual([]);
		expect(workspace.counterOverrides).toEqual([]);
	});
});

describe('workspace serialization', () => {
	it('round-trips a populated workspace', () => {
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

	it('migrates Task 04 sequential hero ids to canonical OpenDota ids', () => {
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
					playerId: 'us-1',
					position: 1,
					heroId: 10,
					heroName: 'Morphling',
					order: 1,
					source: 'manual'
				},
				{
					id: 'pref-3',
					playerId: 'opp-1',
					position: 2,
					heroId: 127,
					heroName: 'Kez',
					order: 0,
					source: 'manual'
				},
				{
					id: 'pref-4',
					playerId: 'opp-1',
					position: 2,
					heroId: 119,
					heroName: 'Void Spirit',
					order: 1,
					source: 'manual'
				}
			],
			counterRules: [
				{
					id: 'counter-1',
					plannedHeroId: 126,
					plannedHeroName: 'Ringmaster',
					enemyHeroId: 125,
					enemyHeroName: 'Muerta',
					order: 0
				}
			],
			counterOverrides: [{ id: 'override-1', plannedHeroId: 120, enemyHeroId: 123 }]
		};

		const result = parseStoredWorkspace(JSON.stringify(raw), { now: NOW });

		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error('Expected Task 04 workspace to parse');

		expect(result.migratedFrom).toBe(1);
		expect(result.workspace.schemaVersion).toBe(WORKSPACE_SCHEMA_VERSION);
		expect(result.warnings).toContain(
			'Updated 7 Task 04 hero references to canonical OpenDota ids.'
		);

		expect(
			result.workspace.preferences.map((preference) => ({
				heroId: preference.heroId,
				heroName: preference.heroName
			}))
		).toEqual([
			{ heroId: 129, heroName: 'Mars' },
			{ heroId: 10, heroName: 'Morphling' },
			{ heroId: 145, heroName: 'Kez' },
			{ heroId: 126, heroName: 'Void Spirit' }
		]);

		expect(result.workspace.counterRules[0]).toMatchObject({
			plannedHeroId: 131,
			plannedHeroName: 'Ring Master',
			enemyHeroId: 138,
			enemyHeroName: 'Muerta'
		});
		expect(result.workspace.counterOverrides[0]).toMatchObject({
			plannedHeroId: 128,
			enemyHeroId: 136
		});
	});

	it('does not remap canonical ids in a current schema workspace', () => {
		const current: Workspace = {
			...createEmptyWorkspace({ id: 'current', name: 'Current', now: NOW }),
			players: [{ id: 'us-1', name: 'Alpha', side: 'us', position: 1 }],
			preferences: [
				{
					id: 'pref-1',
					playerId: 'us-1',
					position: 1,
					heroId: 119,
					heroName: 'Dark Willow',
					order: 0,
					source: 'manual'
				},
				{
					id: 'pref-2',
					playerId: 'us-1',
					position: 1,
					heroId: 129,
					heroName: 'Mars',
					order: 1,
					source: 'manual'
				}
			]
		};

		const result = parseStoredWorkspace(serializeWorkspace(current), { now: NOW });

		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error('Expected current workspace to parse');

		expect(result.migratedFrom).toBeUndefined();
		expect(result.workspace.preferences.map((preference) => preference.heroId)).toEqual([119, 129]);
		expect(result.warnings.some((warning) => warning.includes('Task 04'))).toBe(false);
	});

	it('drops malformed entries and keeps valid ones with warnings', () => {
		const validPreference = {
			id: 'pref-1',
			playerId: 'player-1',
			position: 1,
			heroId: 10,
			order: 0,
			source: 'manual'
		};
		const raw = {
			schemaVersion: WORKSPACE_SCHEMA_VERSION,
			id: 'workspace-1',
			name: 'Partial',
			createdAt: NOW,
			updatedAt: NOW,
			players: 'not-an-array',
			preferences: [validPreference, { id: 'broken' }],
			counterRules: [{ id: 'broken' }],
			counterOverrides: []
		};

		const result = parseStoredWorkspace(JSON.stringify(raw), { now: NOW });

		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error('Expected partial workspace to parse');

		expect(result.workspace.players).toEqual([]);
		expect(result.workspace.preferences).toHaveLength(1);
		expect(result.workspace.preferences[0]?.id).toBe('pref-1');
		expect(result.workspace.counterRules).toEqual([]);
		expect(result.warnings).toEqual(
			expect.arrayContaining([
				'players was not an array; using an empty list.',
				'preferences[1] is missing a valid id, player, position, hero, or source and was dropped.',
				'counterRules[0] is missing a valid id, planned hero, enemy hero, or order and was dropped.'
			])
		);
	});

	it('ignores invalid optional fields without losing the record', () => {
		const raw = {
			schemaVersion: WORKSPACE_SCHEMA_VERSION,
			id: 'workspace-1',
			name: 'Optional',
			createdAt: NOW,
			updatedAt: NOW,
			ourTeam: { name: 'Team' },
			nextSeries: { label: 'Week 1', status: 'not-a-status' },
			players: [
				{
					id: 'player-1',
					name: 'Alpha',
					side: 'us',
					position: 9,
					openDotaAccountId: '123'
				}
			],
			preferences: [
				{
					id: 'pref-1',
					playerId: 'player-1',
					position: 1,
					heroId: 10,
					order: 0,
					source: 'manual',
					excluded: 'yes'
				}
			],
			counterRules: [],
			counterOverrides: []
		};

		const result = parseStoredWorkspace(JSON.stringify(raw), { now: NOW });

		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error('Expected workspace to parse');

		expect(result.workspace.ourTeam).toEqual({ name: 'Team' });
		expect(result.workspace.nextSeries).toEqual({ label: 'Week 1' });
		expect(result.workspace.players[0]).toEqual({ id: 'player-1', name: 'Alpha', side: 'us' });
		expect(result.workspace.preferences[0]?.excluded).toBeUndefined();
		expect(result.warnings).toEqual(
			expect.arrayContaining([
				'players[0].position was invalid and was ignored.',
				'players[0].openDotaAccountId was invalid and was ignored.',
				'preferences[0].excluded was not a boolean and was ignored.',
				'nextSeries.status was invalid and was ignored.'
			])
		);
	});
});
