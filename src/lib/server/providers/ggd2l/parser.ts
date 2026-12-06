import * as cheerio from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type {
	CompetitionRef,
	DraftPosition,
	Match,
	Player,
	ProviderResult,
	ProviderWarning,
	ProviderWarningCode,
	SeriesRef,
	SeriesStatus,
	Team
} from '../../../domain/types';

export const GGD2L_ORIGIN = 'https://us.ggd2l.com';

type EntityKind = 'players' | 'teams' | 'matches' | 'seasons';

const ENTITY_PATHS: Record<EntityKind, RegExp> = {
	players: /^\/players\/([^/]+)\/?$/,
	teams: /^\/teams\/([^/]+)\/?$/,
	matches: /^\/matches\/([^/]+)\/?$/,
	seasons: /^\/seasons\/([^/]+)\/?$/
};

/** Routes under /players that are not player profiles. */
const RESERVED_ENTITY_IDS = new Set(['compare']);

const SERIES_LABEL = /(week\s*\d+|round\s*\d+|quarterfinal|semifinal|grand\s*final|\bfinal\b)/i;

interface EntityLink {
	id: string;
	name?: string;
	url: string;
	position?: DraftPosition;
}

interface NextSeriesLink {
	id: string;
	text: string;
	url: string;
}

type CheerioSelection = ReturnType<CheerioAPI>;

function cleanText(value: string): string {
	return value.replace(/\s+/g, ' ').trim();
}

/**
 * Reads a selection's text with spaces between child nodes. GGD2L often splits
 * a label such as "Next series" and its value into adjacent elements, so plain
 * .text() would produce "Next seriesWeek 5" without a word boundary.
 */
function readableText($: CheerioAPI, selection: CheerioSelection): string {
	return cleanText(
		selection
			.contents()
			.toArray()
			.map((node) => $(node).text())
			.join(' ')
	);
}

function toUrl(href: string | undefined): URL | undefined {
	if (!href) return undefined;

	try {
		return new URL(href, GGD2L_ORIGIN);
	} catch {
		return undefined;
	}
}

function entityId(href: string | undefined, kind: EntityKind): string | undefined {
	const url = toUrl(href);
	if (!url || url.origin !== GGD2L_ORIGIN) return undefined;

	const id = ENTITY_PATHS[kind].exec(url.pathname)?.[1];
	if (!id || RESERVED_ENTITY_IDS.has(id)) return undefined;

	return id;
}

function entityUrl(kind: EntityKind, id: string): string {
	return new URL(`/${kind}/${id}`, GGD2L_ORIGIN).toString();
}

function warning(code: ProviderWarningCode, message: string): ProviderWarning {
	return { code, message };
}

function collectEntities($: CheerioAPI, kind: EntityKind): EntityLink[] {
	const found = new Map<string, EntityLink>();

	$('a[href]').each((_, element) => {
		const id = entityId($(element).attr('href'), kind);
		if (!id || found.has(id)) return;

		found.set(id, {
			id,
			name: readableText($, $(element)) || undefined,
			url: entityUrl(kind, id),
			...(kind === 'players' ? { position: findPlayerPosition($, $(element)) } : {})
		});
	});

	return [...found.values()];
}

/**
 * GGD2L team cards mark roles with `title="Pos 1 · Carry"`. Walk up from a
 * player link until an ancestor contains exactly one player link so a shared
 * page container cannot assign another player's role to this player.
 */
function findPlayerPosition($: CheerioAPI, selection: CheerioSelection): DraftPosition | undefined {
	let node = selection.parent();

	for (let depth = 0; depth < 6 && node.length > 0; depth += 1) {
		const positions = node
			.find('[title]')
			.toArray()
			.map((candidate) => /^Pos\s*([1-5])\b/i.exec($(candidate).attr('title') ?? '')?.[1])
			.filter((value): value is string => value !== undefined);
		const playerIds = new Set(
			node
				.find('a[href]')
				.toArray()
				.map((candidate) => entityId($(candidate).attr('href'), 'players'))
				.filter((value): value is string => value !== undefined)
		);

		if (positions.length === 1 && playerIds.size === 1) {
			return Number(positions[0]) as DraftPosition;
		}

		node = node.parent();
	}

	return undefined;
}

function findSeasonLink($: CheerioAPI): CompetitionRef | undefined {
	let unnamed: CompetitionRef | undefined;

	for (const element of $('a[href]').toArray()) {
		const id = entityId($(element).attr('href'), 'seasons');
		if (!id) continue;

		const candidate: CompetitionRef = {
			id,
			name: seasonLabel(readableText($, $(element))),
			url: entityUrl('seasons', id)
		};
		// The first season card is the player's current season. Its text can
		// include standings details, so keep only the season label.
		if (candidate.name) return candidate;
		unnamed ??= candidate;
	}

	return unnamed;
}

function seasonLabel(text: string): string | undefined {
	if (!text) return undefined;
	return /^Season\s+\d+/i.exec(text)?.[0] ?? text;
}

function findNextSeriesLink($: CheerioAPI): NextSeriesLink | undefined {
	for (const element of $('a[href]').toArray()) {
		const text = readableText($, $(element));
		if (!/next series/i.test(text)) continue;

		const id = entityId($(element).attr('href'), 'matches');
		if (!id) continue;

		return { id, text, url: entityUrl('matches', id) };
	}

	return undefined;
}

function labelFromText(text: string): string | undefined {
	return SERIES_LABEL.exec(text)?.[1];
}

function detectSeriesStatus(text: string): SeriesStatus {
	if (/next series|upcoming|scheduled/i.test(text)) return 'upcoming';
	if (/\b(live|in progress)\b/i.test(text)) return 'live';
	if (/won|lost|drew|draw|forfeit/i.test(text)) return 'completed';

	return 'unknown';
}

function collectMatchHistory($: CheerioAPI, excludedId?: string): SeriesRef[] {
	const found = new Map<string, SeriesRef>();

	$('a[href]').each((_, element) => {
		const id = entityId($(element).attr('href'), 'matches');
		if (!id || id === excludedId || found.has(id)) return;

		const text = readableText($, $(element));
		found.set(id, {
			id,
			url: entityUrl('matches', id),
			label: labelFromText(text),
			status: detectSeriesStatus(text)
		});
	});

	return [...found.values()];
}

function findProfileLink(
	$: CheerioAPI,
	hostname: string
): { url: string; accountId?: number } | undefined {
	for (const element of $('a[href]').toArray()) {
		const url = toUrl($(element).attr('href'));
		if (!url || (url.hostname !== hostname && !url.hostname.endsWith(`.${hostname}`))) continue;

		const accountId = /^\/players\/(\d+)\/?$/.exec(url.pathname)?.[1];

		return {
			url: url.toString(),
			accountId: accountId ? Number(accountId) : undefined
		};
	}

	return undefined;
}

/**
 * Parses a public /players/:id page.
 *
 * The first /teams/:id link is the current-season team; later ones are past
 * teams in season history. A next-series link is identified by the literal
 * "Next series" label. Match history links are every other /matches/:id link,
 * de-duplicated because the same match can appear again as a standout game.
 */
export function parsePlayerPage(html: string, playerId: string): ProviderResult<Player> {
	const $ = cheerio.load(html);
	const warnings: ProviderWarning[] = [];

	const name = cleanText($('h1').first().text()) || undefined;
	if (!name) {
		warnings.push(warning('missing-name', 'Player name was not found in the page.'));
	}

	const [team] = collectEntities($, 'teams');
	if (!team) {
		warnings.push(warning('missing-team', 'No current team link was found on the player page.'));
	}

	const season = findSeasonLink($);
	if (!season) {
		warnings.push(
			warning('missing-season', 'No season/competition link was found on the player page.')
		);
	}

	const nextSeries = findNextSeriesLink($);
	if (!nextSeries) {
		warnings.push(
			warning('missing-next-series', 'No "Next series" link was found on the player page.')
		);
	}

	const matchHistory = collectMatchHistory($, nextSeries?.id);
	if (matchHistory.length === 0) {
		warnings.push(
			warning('missing-match-history', 'No match-history links were found on the player page.')
		);
	}

	const openDota = findProfileLink($, 'opendota.com');
	if (!openDota?.accountId) {
		warnings.push(
			warning(
				'missing-open-dota-id',
				'No numeric OpenDota profile link was found on the player page.'
			)
		);
	}

	const dotabuff = findProfileLink($, 'dotabuff.com');

	const data: Player = {
		id: playerId,
		url: entityUrl('players', playerId),
		name,
		team,
		season,
		nextSeries: nextSeries
			? {
					id: nextSeries.id,
					url: nextSeries.url,
					label: labelFromText(nextSeries.text),
					status: detectSeriesStatus(nextSeries.text)
				}
			: undefined,
		matchHistory,
		openDotaAccountId: openDota?.accountId,
		openDotaUrl: openDota?.accountId ? openDota.url : undefined,
		dotabuffUrl: dotabuff?.url
	};

	return { data, warnings, sourceUrl: data.url };
}

/**
 * Parses a public /teams/:id page.
 *
 * Every unique /players/:id link is treated as a roster link. The site repeats
 * captains in several cards, so duplicate ids are removed. A roster size other
 * than five is reported but still returned.
 */
export function parseTeamPage(html: string, teamId: string): ProviderResult<Team> {
	const $ = cheerio.load(html);
	const warnings: ProviderWarning[] = [];

	const name = cleanText($('h1').first().text()) || undefined;
	if (!name) {
		warnings.push(warning('missing-name', 'Team name was not found in the page.'));
	}

	const roster = collectEntities($, 'players');
	if (roster.length === 0) {
		warnings.push(warning('missing-roster', 'No roster links were found on the team page.'));
	} else if (roster.length !== 5) {
		warnings.push(
			warning(
				'unexpected-roster-size',
				`Expected 5 roster players but found ${roster.length}; the roster may include stand-ins.`
			)
		);
	}

	const season = findSeasonLink($);
	if (!season) {
		warnings.push(
			warning('missing-season', 'No season/competition link was found on the team page.')
		);
	}

	const nextSeries = findNextSeriesLink($);
	if (!nextSeries) {
		warnings.push(
			warning('missing-next-series', 'No "Next series" link was found on the team page.')
		);
	}

	const matchHistory = collectMatchHistory($, nextSeries?.id);
	if (matchHistory.length === 0) {
		warnings.push(
			warning('missing-match-history', 'No match-history links were found on the team page.')
		);
	}

	const data: Team = {
		id: teamId,
		url: entityUrl('teams', teamId),
		name,
		roster,
		season,
		nextSeries: nextSeries
			? {
					id: nextSeries.id,
					url: nextSeries.url,
					label: labelFromText(nextSeries.text),
					status: detectSeriesStatus(nextSeries.text)
				}
			: undefined,
		matchHistory
	};

	return { data, warnings, sourceUrl: data.url };
}

/**
 * Parses a public /matches/:id series page.
 *
 * The header contains one link per team. Later cards repeat those links, so
 * only the first two unique team ids are kept. Status is read from the header
 * around the kickoff timestamp rather than the whole page, which also contains
 * historical scouting text.
 */
export function parseMatchPage(html: string, matchId: string): ProviderResult<Match> {
	const $ = cheerio.load(html);
	const warnings: ProviderWarning[] = [];

	const teams = collectEntities($, 'teams').slice(0, 2);
	if (teams.length < 2) {
		warnings.push(
			warning(
				'missing-match-teams',
				`Expected 2 team links on the match page but found ${teams.length}.`
			)
		);
	}

	const time = $('time[datetime]').first();
	const scheduledAt = time.attr('datetime') || undefined;

	let status: SeriesStatus | undefined;
	if (time.length > 0) {
		const headerText = cleanText(time.parent().parent().parent().text());
		const detected = detectSeriesStatus(headerText);
		if (detected !== 'unknown') status = detected;
	}

	const title = cleanText($('title').text());
	const label = labelFromText(title) ?? labelFromText(cleanText($('h1').first().text()));

	const data: Match = {
		id: matchId,
		url: entityUrl('matches', matchId),
		label,
		scheduledAt,
		status,
		teams
	};

	return { data, warnings, sourceUrl: data.url };
}
