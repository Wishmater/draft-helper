import { describe, expect, it, vi } from 'vitest';
import { createMemoryCacheStore } from '../../storage/db/cache-store';
import { Ggd2lError } from './client';
import { DefaultGgd2lProvider } from './provider';
import { importGgd2lProfile, parseGgd2lProfileInput } from './import';

const T0 = new Date('2026-12-06T12:00:00.000Z');
const T1 = new Date('2026-12-06T12:10:00.000Z');

const PLAYER = (id: string, name: string, teamId: string, openDota?: number, withNext = true) => `
<html><head><title>${name} · Player · GGD2L</title></head><body>
<main>
	<h1>${name}</h1>
	<a href="/seasons/season-2">Season 2</a>
	<a href="/teams/${teamId}">${teamId}</a>
	${withNext ? '<a href="/matches/match-1">Team · Next series Week 5</a>' : ''}
	${openDota ? `<a href="https://www.opendota.com/players/${openDota}">OpenDota ↗</a>` : ''}
	<a href="/matches/old-1">W vs Old Team Won 2–0 · Week 4</a>
</main></body></html>`;

const TEAM = (
	id: string,
	name: string,
	roster: Array<[string, string, number]>,
	withNext = true
) => `
<html><head><title>${name} · GGD2L</title></head><body>
<main>
	<h1>${name}</h1>
	<a href="/seasons/season-2">Season 2</a>
	${withNext ? '<a href="/matches/match-1">Next series Week 5</a>' : ''}
	<ul>
		${roster
			.map(
				([playerId, playerName, position]) =>
					`<li><a href="/players/${playerId}">${playerName}</a><span title="Pos ${position} · Role">${position}</span></li>`
			)
			.join('')}
	</ul>
	<a href="/matches/old-2">W vs Rival Won 2–0 · Week 3</a>
</main></body></html>`;

const MATCH = `
<html><head><title>Week 5 · Our Team vs Their Team · GGD2L</title></head><body>
<main>
	<header>
		<h1>Our Team vs Their Team</h1>
		<span>Week 5</span><span>Upcoming</span>
		<a href="/teams/team-1">Our Team</a>
		<a href="/teams/team-2">Their Team</a>
		<time datetime="2026-12-12T22:00:00.000Z">Sat, Dec 12</time>
	</header>
</main></body></html>`;

function pages(): Map<string, string> {
	return new Map([
		['players/profile-1', PLAYER('profile-1', 'Alpha', 'team-1', 111)],
		['players/player-2', PLAYER('player-2', 'Bravo', 'team-1', 222)],
		['players/player-3', PLAYER('player-3', 'Charlie', 'team-2', 333)],
		[
			'teams/team-1',
			TEAM('team-1', 'Our Team', [
				['profile-1', 'Alpha', 1],
				['player-2', 'Bravo', 2]
			])
		],
		['teams/team-2', TEAM('team-2', 'Their Team', [['player-3', 'Charlie', 1]])],
		['matches/match-1', MATCH]
	]);
}

function providerFor(map: Map<string, string>) {
	const getPage = vi.fn((kind: string, id: string) => {
		const page = map.get(`${kind}/${id}`);
		if (!page) return Promise.reject(new Error(`missing page ${kind}/${id}`));
		return Promise.resolve(page);
	});

	return {
		getPage,
		provider: new DefaultGgd2lProvider({
			client: { getPage },
			cache: createMemoryCacheStore(),
			now: () => T0
		})
	};
}

describe('parseGgd2lProfileInput', () => {
	it('accepts a bare id and a public profile URL', () => {
		expect(parseGgd2lProfileInput('cmruovo9n001s11892ihla88v')).toEqual({
			playerId: 'cmruovo9n001s11892ihla88v',
			profileUrl: 'https://us.ggd2l.com/players/cmruovo9n001s11892ihla88v'
		});
		expect(
			parseGgd2lProfileInput('https://us.ggd2l.com/players/cmruovo9n001s11892ihla88v?tab=matches')
				.playerId
		).toBe('cmruovo9n001s11892ihla88v');
	});

	it('rejects arbitrary hosts, /api paths, and malformed ids', () => {
		expect(() => parseGgd2lProfileInput('https://example.com/players/abc')).toThrow(
			'public GGD2L host'
		);
		expect(() => parseGgd2lProfileInput('https://us.ggd2l.com/api/players/abc')).toThrow(
			'player profile'
		);
		expect(() => parseGgd2lProfileInput('not a profile!')).toThrow('supported GGD2L');
	});
});

describe('importGgd2lProfile', () => {
	it('imports both current rosters, source ids, context, and next series', async () => {
		const { provider } = providerFor(pages());

		const result = await importGgd2lProfile('profile-1', { provider, now: () => T0 });

		expect(result.context).toMatchObject({ sourceId: 'season-2', name: 'Season 2' });
		expect(result.ourTeam).toMatchObject({ id: 'team-1', name: 'Our Team' });
		expect(result.opponentTeam).toMatchObject({ id: 'team-2', name: 'Their Team' });
		expect(result.nextSeries?.id).toBe('match-1');
		expect(result.ourRoster?.players).toEqual([
			expect.objectContaining({ sourceId: 'profile-1', openDotaAccountId: 111, position: 1 }),
			expect.objectContaining({ sourceId: 'player-2', openDotaAccountId: 222, position: 2 })
		]);
		expect(result.opponentRoster?.players).toEqual([
			expect.objectContaining({ sourceId: 'player-3', openDotaAccountId: 333, position: 1 })
		]);
		expect(result.requests).toBe(6);
		expect(result.cacheHits).toBe(0);
		expect(result.warnings.filter((warning) => warning.code !== 'unexpected-roster-size')).toEqual(
			[]
		);
	});

	it('serves a repeated import from the 15-minute cache without upstream calls', async () => {
		const { provider, getPage } = providerFor(pages());
		await importGgd2lProfile('profile-1', { provider, now: () => T0 });
		expect(getPage).toHaveBeenCalledTimes(6);

		const repeated = await importGgd2lProfile('profile-1', { provider, now: () => T1 });

		expect(getPage).toHaveBeenCalledTimes(6);
		expect(repeated.requests).toBe(0);
		expect(repeated.cacheHits).toBe(6);
		expect(repeated.ourRoster?.players).toHaveLength(2);
	});

	it('keeps our roster when there is no next opponent', async () => {
		const map = pages();
		map.set('players/profile-1', PLAYER('profile-1', 'Alpha', 'team-1', 111, false));
		map.set('teams/team-1', TEAM('team-1', 'Our Team', [['profile-1', 'Alpha', 1]], false));
		const { provider } = providerFor(map);

		const result = await importGgd2lProfile('profile-1', { provider, now: () => T0 });

		expect(result.ourRoster?.players).toHaveLength(1);
		expect(result.opponentTeam).toBeUndefined();
		expect(result.opponentRoster).toBeUndefined();
		expect(result.warnings.map((warning) => warning.code)).toContain('missing-next-series');
		expect(result.stages.find((stage) => stage.stage === 'opponent')?.status).toBe('missing');
	});

	it('keeps successfully imported players when an OpenDota id is missing', async () => {
		const map = pages();
		map.set('players/player-2', PLAYER('player-2', 'Bravo', 'team-1'));
		const { provider } = providerFor(map);

		const result = await importGgd2lProfile('profile-1', { provider, now: () => T0 });

		expect(result.ourRoster?.players).toHaveLength(2);
		expect(result.ourRoster?.players[1]).toMatchObject({
			sourceId: 'player-2',
			name: 'Bravo'
		});
		expect(result.ourRoster?.players[1]?.openDotaAccountId).toBeUndefined();
		expect(result.warnings.map((warning) => warning.code)).toContain('missing-open-dota-id');
	});

	it('keeps player data when the team page fails', async () => {
		const map = pages();
		map.delete('teams/team-1');
		const { provider } = providerFor(map);

		const result = await importGgd2lProfile('profile-1', { provider, now: () => T0 });

		expect(result.player.name).toBe('Alpha');
		expect(result.ourTeam?.id).toBe('team-1');
		expect(result.ourRoster?.players).toHaveLength(1);
		expect(result.warnings.map((warning) => warning.code)).toContain('team-page-failed');
	});

	it('keeps a partial roster when the team page markup is malformed', async () => {
		const map = pages();
		map.set(
			'teams/team-1',
			'<html><body><main><p>This page did not render its usual content.</p></main></body></html>'
		);
		const { provider } = providerFor(map);

		const result = await importGgd2lProfile('profile-1', { provider, now: () => T0 });

		expect(result.player.name).toBe('Alpha');
		expect(result.ourTeam?.id).toBe('team-1');
		expect(result.ourRoster?.players).toHaveLength(1);
		expect(result.ourRoster?.players[0]).toMatchObject({
			sourceId: 'profile-1',
			openDotaAccountId: 111
		});
		expect(result.warnings.some((warning) => warning.stage === 'team')).toBe(true);
	});

	it('keeps the import when one roster profile is rate-limited', async () => {
		const map = pages();
		const loadPage = providerFor(map).getPage;
		const getPage = vi.fn((kind: string, id: string) => {
			if (kind === 'players' && id === 'player-2') {
				return Promise.reject(
					new Ggd2lError('upstream-error', 'GGD2L rate limit was reached.', { status: 429 })
				);
			}
			return loadPage(kind, id);
		});
		const provider = new DefaultGgd2lProvider({
			client: { getPage },
			cache: createMemoryCacheStore(),
			now: () => T0
		});

		const result = await importGgd2lProfile('profile-1', { provider, now: () => T0 });

		expect(result.ourRoster?.players).toHaveLength(2);
		expect(result.ourRoster?.players[1]).toMatchObject({ sourceId: 'player-2', name: 'Bravo' });
		expect(result.ourRoster?.players[1]?.openDotaAccountId).toBeUndefined();
		expect(result.warnings.map((warning) => warning.code)).toContain('player-page-failed');
		expect(result.stages.find((stage) => stage.stage === 'source-ids')?.status).toBe('partial');
	});

	it('does not import our own team as the opponent when the match page is partial', async () => {
		const map = pages();
		map.set(
			'matches/match-1',
			`<html><head><title>Partial series</title></head><body><main>
				<header><a href="/teams/team-1">Our Team</a><time datetime="2026-12-12T22:00:00.000Z">Sat</time></header>
			</main></body></html>`
		);
		const { provider } = providerFor(map);

		const result = await importGgd2lProfile('profile-1', { provider, now: () => T0 });

		expect(result.opponentTeam).toBeUndefined();
		expect(result.opponentRoster).toBeUndefined();
		expect(result.warnings.map((warning) => warning.code)).toContain('opponent-lookup-failed');
	});

	it('keeps two imports without any season or series identity in separate contexts', async () => {
		const map = new Map<string, string>([
			[
				'players/profile-1',
				`<html><body><main><h1>Alpha</h1><a href="/teams/team-1">Our Team</a></main></body></html>`
			],
			[
				'teams/team-1',
				`<html><body><main><h1>Our Team</h1><ul>
					<li><a href="/players/profile-1">Alpha</a><span title="Pos 1 · Carry">1</span></li>
				</ul></main></body></html>`
			]
		]);
		const { provider } = providerFor(map);

		const first = await importGgd2lProfile('profile-1', { provider, now: () => T0 });
		const second = await importGgd2lProfile('profile-1', {
			provider,
			now: () => new Date('2026-12-06T13:00:00.000Z')
		});

		expect(first.context.sourceId).toMatch(/^unknown:/);
		expect(second.context.sourceId).toMatch(/^unknown:/);
		expect(first.context.sourceId).not.toBe(second.context.sourceId);
		expect(first.warnings.map((warning) => warning.code)).toContain('manual-season-required');
		expect(second.warnings.map((warning) => warning.code)).toContain('manual-season-required');
	});

	it('uses the next series as a stable context fallback when season markup is missing', async () => {
		const map = pages();
		map.set(
			'players/profile-1',
			`<html><body><main><h1>Alpha</h1>
				<a href="/teams/team-1">Our Team</a>
				<a href="/matches/match-1">Next series Week 5</a>
				<a href="https://www.opendota.com/players/111">OpenDota ↗</a>
			</main></body></html>`
		);
		map.set(
			'teams/team-1',
			`<html><body><main><h1>Our Team</h1>
				<a href="/matches/match-1">Next series Week 5</a>
				<ul><li><a href="/players/profile-1">Alpha</a><span title="Pos 1 · Carry">1</span></li></ul>
			</main></body></html>`
		);
		const { provider } = providerFor(map);

		const first = await importGgd2lProfile('profile-1', { provider, now: () => T0 });
		const second = await importGgd2lProfile('profile-1', { provider, now: () => T1 });

		expect(first.context.sourceId).toBe('series:match-1');
		expect(second.context.sourceId).toBe('series:match-1');
		expect(first.warnings.map((warning) => warning.code)).toContain('manual-season-required');
	});

	it('returns partial data instead of throwing when markup is missing', async () => {
		const map = pages();
		map.set('players/profile-1', '<html><body><main><h1>Changed</h1></main></body></html>');
		const { provider } = providerFor(map);

		const result = await importGgd2lProfile('profile-1', { provider, now: () => T0 });

		expect(result.player.name).toBe('Changed');
		expect(result.ourTeam).toBeUndefined();
		expect(result.ourRoster).toBeUndefined();
		expect(result.warnings.map((warning) => warning.code)).toContain('missing-team');
	});
});
