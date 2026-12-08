import { describe, expect, it } from 'vitest';
import type { Ggd2lImportResult } from '../domain/import';
import { buildLeagueSyncRequest } from './import-sync';

function imported(overrides: Partial<Ggd2lImportResult> = {}): Ggd2lImportResult {
	return {
		input: 'player-1',
		playerId: 'player-1',
		profileUrl: 'https://us.ggd2l.com/players/player-1',
		player: { sourceId: 'player-1', history: [] },
		context: {
			sourceId: 'season-2',
			name: 'Season 2',
			url: 'https://us.ggd2l.com/seasons/season-2'
		},
		ourTeam: {
			id: 'team-1',
			name: 'Our Team',
			url: 'https://us.ggd2l.com/teams/team-1'
		},
		ourRoster: {
			team: {
				id: 'team-1',
				name: 'Our Team',
				url: 'https://us.ggd2l.com/teams/team-1'
			},
			history: [
				{
					id: 'series-1',
					url: 'https://us.ggd2l.com/matches/series-1',
					label: 'Week 4',
					status: 'completed'
				}
			],
			players: [{ sourceId: 'player-1', history: [] }]
		},
		warnings: [],
		stages: [],
		fetchedAt: '2026-12-06T12:00:00.000Z',
		stale: false,
		requests: 6,
		cacheHits: 0,
		staleHits: 0,
		requestLimit: 14,
		...overrides
	};
}

describe('buildLeagueSyncRequest', () => {
	it('sends the stable context, team, completed series, and player fallback', () => {
		expect(buildLeagueSyncRequest(imported())).toEqual({
			playerId: 'player-1',
			context: { sourceId: 'season-2', name: 'Season 2' },
			team: { sourceId: 'team-1', name: 'Our Team' },
			series: [{ id: 'series-1', label: 'Week 4', status: 'completed' }],
			maxSeries: 10
		});
	});

	it('omits an unstable fallback context but keeps server-side discovery', () => {
		const request = buildLeagueSyncRequest(
			imported({
				context: { sourceId: 'unknown:player-1:2026-12-06:abc' },
				ourTeam: undefined,
				ourRoster: undefined
			})
		);

		expect(request).toEqual({ playerId: 'player-1', maxSeries: 10 });
	});
});
