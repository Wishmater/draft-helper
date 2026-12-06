import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMatchPage, parsePlayerPage, parseTeamPage } from './parser';

function fixture(name: string): string {
	return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}

describe('parsePlayerPage', () => {
	it('extracts the current team, next series, match history, and OpenDota id', () => {
		const result = parsePlayerPage(fixture('player-page.html'), 'player_current');

		expect(result.warnings).toEqual([]);
		expect(result.data.name).toBe('Test Player');
		expect(result.data.team).toEqual({
			id: 'team_current',
			name: 'Test Team',
			url: 'https://us.ggd2l.com/teams/team_current'
		});
		expect(result.data.nextSeries).toEqual({
			id: 'series_next',
			url: 'https://us.ggd2l.com/matches/series_next',
			label: 'Week 5',
			status: 'upcoming'
		});
		expect(result.data.matchHistory.map((series) => series.id)).toEqual([
			'series_won',
			'series_draw',
			'series_old'
		]);
		expect(result.data.matchHistory[0]?.status).toBe('completed');
		expect(result.data.openDotaAccountId).toBe(123456789);
		expect(result.data.openDotaUrl).toBe('https://www.opendota.com/players/123456789');
	});

	it('returns partial data and warnings when optional links are missing', () => {
		const result = parsePlayerPage(fixture('player-page-partial.html'), 'player_partial');

		expect(result.data.name).toBe('Partial Player');
		expect(result.data.team).toBeUndefined();
		expect(result.data.nextSeries).toBeUndefined();
		expect(result.data.openDotaAccountId).toBeUndefined();
		expect(result.warnings.map((item) => item.code)).toEqual([
			'missing-team',
			'missing-next-series',
			'missing-match-history',
			'missing-open-dota-id'
		]);
	});

	it('does not throw on empty HTML', () => {
		const result = parsePlayerPage('', 'player_empty');

		expect(result.data.id).toBe('player_empty');
		expect(result.data.matchHistory).toEqual([]);
		expect(result.warnings.map((item) => item.code)).toContain('missing-name');
	});
});

describe('parseTeamPage', () => {
	it('extracts the roster, next series, and match history', () => {
		const result = parseTeamPage(fixture('team-page.html'), 'team_current');

		expect(result.warnings).toEqual([]);
		expect(result.data.name).toBe('Test Team');
		expect(result.data.roster.map((player) => player.id)).toEqual([
			'player_1',
			'player_2',
			'player_3',
			'player_4',
			'player_5'
		]);
		expect(result.data.roster[0]?.name).toBe('Alpha');
		expect(result.data.nextSeries?.id).toBe('series_next');
		expect(result.data.matchHistory.map((series) => series.id)).toEqual([
			'series_won',
			'series_lost'
		]);
	});

	it('returns partial data and warnings for an empty page', () => {
		const result = parseTeamPage('', 'team_empty');

		expect(result.data.roster).toEqual([]);
		expect(result.warnings.map((item) => item.code)).toEqual([
			'missing-name',
			'missing-roster',
			'missing-next-series',
			'missing-match-history'
		]);
	});
});

describe('parseMatchPage', () => {
	it('extracts both teams, schedule, and upcoming status', () => {
		const result = parseMatchPage(fixture('match-page.html'), 'series_next');

		expect(result.warnings).toEqual([]);
		expect(result.data.teams.map((team) => team.id)).toEqual(['team_current', 'team_opponent']);
		expect(result.data.teams.map((team) => team.name)).toEqual(['Test Team', 'Opponent Team']);
		expect(result.data.label).toBe('Week 5');
		expect(result.data.scheduledAt).toBe('2026-12-12T22:00:00.000Z');
		expect(result.data.status).toBe('upcoming');
	});

	it('warns when the match teams cannot be found', () => {
		const result = parseMatchPage('<html><body><h1>Broken</h1></body></html>', 'series_broken');

		expect(result.data.teams).toEqual([]);
		expect(result.warnings.map((item) => item.code)).toContain('missing-match-teams');
	});
});
