import { describe, expect, it } from 'vitest';
import type {
	EvidenceHeroSample,
	EvidencePlayer,
	EvidenceTeamHero,
	ReportEvidence
} from './evidence';
import {
	buildDangerRecommendations,
	buildPreferenceSupplements,
	recencyWeight,
	shrinkWinRate
} from './history';

const NOW = '2026-12-06T12:00:00.000Z';
const RECENT = '2026-12-05T12:00:00.000Z';

function league(
	heroId: number,
	games: number,
	wins: number,
	teamRelation: EvidenceHeroSample['teamRelation'] = 'earlier',
	overrides: Partial<EvidenceHeroSample> = {}
): EvidenceHeroSample {
	return {
		heroId,
		scope: 'league',
		teamRelation,
		games,
		wins,
		positionGames: games,
		lastPlayedAt: RECENT,
		...overrides
	};
}

function pub(
	heroId: number,
	games: number,
	wins: number,
	overrides: Partial<EvidenceHeroSample> = {}
): EvidenceHeroSample {
	return {
		heroId,
		scope: 'pub',
		teamRelation: 'pub',
		games,
		wins,
		positionGames: 0,
		lastPlayedAt: RECENT,
		...overrides
	};
}

function player(id: string, overrides: Partial<EvidencePlayer> = {}): EvidencePlayer {
	return {
		playerId: id,
		side: 'opponent',
		name: id,
		position: 1,
		teamName: 'Opponent',
		league: [],
		pub: [],
		warnings: [],
		...overrides
	};
}

function teamHero(heroId: number, overrides: Partial<EvidenceTeamHero> = {}): EvidenceTeamHero {
	return {
		heroId,
		games: 3,
		picks: 0,
		bans: 0,
		headToHeadGames: 0,
		headToHeadPicks: 0,
		headToHeadBans: 0,
		lastPickAt: RECENT,
		lastBanAt: RECENT,
		...overrides
	};
}

function evidence(overrides: Partial<ReportEvidence> = {}): ReportEvidence {
	return {
		contextSourceId: 'season-a',
		contextName: 'Season A',
		opponentTeamSourceId: 'opp-team',
		opponentTeamName: 'Opponent',
		team: [],
		players: [],
		fetchedAt: NOW,
		stale: false,
		warnings: [],
		...overrides
	};
}

describe('danger score statistics', () => {
	it('shrinks a single win towards 50% instead of treating it as a proven hero', () => {
		expect(shrinkWinRate(1, 1)).toBeCloseTo(0.5833, 3);
		expect(shrinkWinRate(10, 10)).toBeCloseTo(0.8333, 3);
		expect(shrinkWinRate(0, 0)).toBe(0.5);
	});

	it('damps old evidence without erasing it', () => {
		const recent = recencyWeight('2026-12-05T00:00:00.000Z', NOW);
		const old = recencyWeight('2025-12-05T00:00:00.000Z', NOW);
		const missing = recencyWeight(undefined, NOW);

		expect(recent).toBeGreaterThan(old);
		expect(old).toBeGreaterThanOrEqual(0.4);
		expect(missing).toBe(0.55);
	});
});

describe('buildDangerRecommendations', () => {
	it('ranks current-team draft evidence above much larger older cross-team and pub samples', () => {
		const recommendations = buildDangerRecommendations(
			evidence({
				team: [teamHero(10, { games: 4, picks: 3, headToHeadGames: 1, headToHeadPicks: 1 })],
				players: [
					player('opp-1', {
						league: [league(11, 30, 30, 'earlier')],
						pub: [pub(12, 30, 30)]
					})
				]
			})
		);

		expect(recommendations.map((entry) => entry.heroId)).toEqual([10, 11, 12]);
		expect(recommendations[0]?.source).toBe('team');
		expect(recommendations[0]?.score).toBeGreaterThan(
			Math.max(recommendations[1]?.score ?? 0, recommendations[2]?.score ?? 0)
		);
	});

	it('prefers current-team player evidence over an equal-volume earlier-team sample', () => {
		const recommendations = buildDangerRecommendations(
			evidence({
				players: [
					player('opp-1', {
						league: [league(20, 4, 3, 'current'), league(21, 4, 3, 'earlier')]
					})
				]
			})
		);

		expect(recommendations[0]?.heroId).toBe(20);
		const current = recommendations.find((entry) => entry.heroId === 20);
		const earlier = recommendations.find((entry) => entry.heroId === 21);
		expect(current?.score).toBeGreaterThan(earlier?.score ?? 0);
		expect(current?.players[0]?.currentTeamLeagueGames).toBe(4);
		expect(earlier?.players[0]?.currentTeamLeagueGames).toBe(0);
	});

	it('keeps a one-game pub hero below a small but real league sample and labels it low confidence', () => {
		const recommendations = buildDangerRecommendations(
			evidence({
				players: [
					player('opp-1', {
						league: [league(31, 6, 5, 'earlier')],
						pub: [pub(30, 1, 1)]
					})
				]
			})
		);

		const tiny = recommendations.find((entry) => entry.heroId === 30);
		const leagueHero = recommendations.find((entry) => entry.heroId === 31);
		expect(tiny?.confidence).toBe('low');
		expect(tiny?.warnings.some((warning) => warning.includes('weak signal'))).toBe(true);
		expect(leagueHero?.score).toBeGreaterThan(tiny?.score ?? 0);
		expect(tiny?.score).toBeLessThan(0.2);
	});

	it('uses role evidence as support without turning a missing position into a hard blacklist', () => {
		const recommendations = buildDangerRecommendations(
			evidence({
				players: [
					player('opp-1', {
						position: 2,
						league: [
							league(40, 6, 4, 'current', { positionGames: 6 }),
							league(41, 6, 4, 'current', { positionGames: 0 })
						]
					})
				]
			})
		);

		expect(recommendations[0]?.heroId).toBe(40);
		const offRole = recommendations.find((entry) => entry.heroId === 41);
		expect(offRole).toBeDefined();
		expect(offRole?.players[0]?.warnings.some((warning) => warning.includes('role fit'))).toBe(
			true
		);
	});

	it('does not label a team-plus-pub recommendation as pub-only', () => {
		const recommendations = buildDangerRecommendations(
			evidence({
				team: [teamHero(60, { games: 4, picks: 3 })],
				players: [player('opp-1', { pub: [pub(60, 20, 10)] })]
			})
		);

		const hero = recommendations.find((entry) => entry.heroId === 60);
		expect(hero?.source).toBe('team');
		expect(hero?.source).not.toBe('pub');
		expect(hero?.explanation).toContain('Current team:');
		expect(hero?.explanation).toContain('Pub player-games across opponents: 20');
	});

	it('keeps output deterministic for identical inputs', () => {
		const fixture = evidence({
			team: [teamHero(50, { games: 5, picks: 2, bans: 1 })],
			players: [
				player('opp-2', { league: [league(51, 5, 3, 'current')] }),
				player('opp-1', { pub: [pub(50, 20, 11)] })
			]
		});

		const first = buildDangerRecommendations(fixture);
		const second = buildDangerRecommendations(fixture);

		expect(second).toEqual(first);
		expect(first.map((entry) => entry.order)).toEqual(first.map((_, index) => index));
	});
});

describe('buildPreferenceSupplements', () => {
	it('offers current-team history first and labels role/sample context', () => {
		const supplements = buildPreferenceSupplements(
			evidence({
				players: [
					player('us-1', {
						side: 'us',
						position: 1,
						league: [
							league(60, 5, 4, 'current', { positionGames: 5 }),
							league(61, 15, 12, 'earlier', { positionGames: 0 })
						]
					})
				]
			})
		);

		expect(supplements.map((entry) => entry.heroId)).toEqual([60, 61]);
		expect(supplements[0]?.source).toBe('league');
		expect(supplements[0]?.note).toContain('current team');
		expect(supplements[0]?.note).toContain('5/5 at P1');
		expect(
			supplements[1]?.warnings.some((warning) => warning.includes('role is unconfirmed'))
		).toBe(true);
	});

	it('does not offer a one-game sample as a preference supplement', () => {
		const supplements = buildPreferenceSupplements(
			evidence({
				players: [
					player('us-1', {
						side: 'us',
						position: 1,
						league: [league(70, 1, 1, 'current')]
					})
				]
			})
		);

		expect(supplements).toEqual([]);
	});
});
