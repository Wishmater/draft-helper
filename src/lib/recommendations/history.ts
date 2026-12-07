/**
 * Deterministic preference supplements and opponent-danger scoring.
 *
 * This module is pure: it consumes normalized evidence records and never
 * touches storage, providers, or the UI. Manual rules are applied by the report
 * builder afterwards, so evidence can only add labelled candidates below the
 * manual pool and can never reorder or replace a manual choice.
 *
 * Scores are ranking heuristics, not predicted win probabilities. Win rates are
 * shrunk towards 50% and every scope is damped by its sample size. Current-team
 * evidence in the current competition carries the greatest weight, followed by
 * recent same-team history, the player's earlier leagues, and recent pubs.
 */

import { findHero } from '../domain/heroes';
import type { DraftPosition } from '../domain/workspace';
import type {
	EvidenceHeroSample,
	EvidencePlayer,
	EvidenceTeamHero,
	ReportEvidence
} from './evidence';
import type { PickPreferenceSupplement } from './manual';

/** Prior games for the Bayesian win-rate estimate: 5 games at 50%. */
export const WIN_RATE_PRIOR_GAMES = 5;
/** Prior games that damp a small action/comfort sample. */
export const SAMPLE_PRIOR_GAMES = 2;
/** Recency half-life for league/pub evidence. */
export const RECENCY_HALF_LIFE_DAYS = 90;
/** Minimum total games before a history hero is offered as a supplement. */
export const SUPPLEMENT_MIN_GAMES = 2;
/** Cap on supplements below one player+position pool. */
export const MAX_SUPPLEMENTS_PER_POOL = 4;

export const DANGER_WEIGHTS = {
	/** Player-history weights by team relationship. */
	currentTeam: 1,
	sameTeam: 0.7,
	earlierLeague: 0.35,
	pub: 0.2,
	/** A ban is draft attention, not evidence that the team intends to pick it. */
	ban: 0.3,
	/** Head-to-head actions add to the current-competition team sample. */
	headToHeadPick: 0.8,
	headToHeadBan: 0.2,
	/** Blend of opponent-team draft behaviour and player-specific comfort. */
	teamShare: 0.55,
	playerShare: 0.45,
	/** Multiple opponent players covering the same hero is supporting evidence. */
	coverageBonus: 0.05,
	maxCoverageBonus: 0.15
} as const;

export type DangerConfidence = 'low' | 'medium' | 'high';
export type DangerSource = 'team' | 'league' | 'pub' | 'mixed';

export interface PreferenceSupplement extends PickPreferenceSupplement {
	score: number;
	games: number;
	wins: number;
	lastPlayedAt?: string;
	teamLabel?: string;
	contextLabel?: string;
	warnings: string[];
}

export interface DangerFigures {
	games: number;
	wins: number;
	lastPlayedAt?: string;
}

export interface DangerPlayerContribution {
	playerId: string;
	playerName: string;
	position?: DraftPosition;
	teamName?: string;
	score: number;
	leagueGames: number;
	leagueWins: number;
	currentTeamLeagueGames: number;
	currentTeamLeagueWins: number;
	pubGames: number;
	pubWins: number;
	lastLeagueAt?: string;
	lastPubAt?: string;
	roleGames: number;
	roleRatio?: number;
	warnings: string[];
}

export interface DangerTeamContribution {
	games: number;
	picks: number;
	bans: number;
	headToHeadGames: number;
	headToHeadPicks: number;
	headToHeadBans: number;
	lastPickAt?: string;
	lastBanAt?: string;
	score: number;
}

export interface DangerRecommendation {
	heroId: number;
	heroName: string;
	score: number;
	order: number;
	confidence: DangerConfidence;
	source: DangerSource;
	team?: DangerTeamContribution;
	players: DangerPlayerContribution[];
	league: DangerFigures;
	pub: DangerFigures;
	sample: {
		games: number;
		wins: number;
		players: number;
		teams: number;
	};
	warnings: string[];
	explanation: string;
}

/**
 * Shrinks a win rate towards 50% so a single 1/1 game cannot look like a
 * proven hero pool. Exposes the result as supporting evidence, not causation.
 */
export function shrinkWinRate(
	wins: number,
	games: number,
	priorGames = WIN_RATE_PRIOR_GAMES
): number {
	const safeGames = Math.max(0, Math.floor(games));
	const safeWins = Math.min(safeGames, Math.max(0, Math.floor(wins)));
	const prior = Math.max(0, priorGames);
	return (safeWins + prior * 0.5) / (safeGames + prior);
}

/** 0 for no games, rising towards 1 as a sample grows. */
export function sampleConfidence(games: number, priorGames = SAMPLE_PRIOR_GAMES): number {
	const safeGames = Math.max(0, Math.floor(games));
	const prior = Math.max(0, priorGames);
	return safeGames / (safeGames + prior);
}

/** Recency damping with a floor so old-but-real evidence still counts a little. */
export function recencyWeight(
	lastPlayedAt: string | undefined,
	now: string,
	halfLifeDays = RECENCY_HALF_LIFE_DAYS
): number {
	if (!lastPlayedAt) return 0.55;
	const played = Date.parse(lastPlayedAt);
	const current = Date.parse(now);
	if (Number.isNaN(played) || Number.isNaN(current)) return 0.55;

	const days = Math.max(0, (current - played) / 86_400_000);
	return 0.4 + 0.6 * Math.exp(-days / Math.max(1, halfLifeDays));
}

function performanceWeight(wins: number, games: number): number {
	return 0.75 + 0.5 * shrinkWinRate(wins, games);
}

function scopeWeight(sample: EvidenceHeroSample): number {
	if (sample.scope === 'pub') return DANGER_WEIGHTS.pub;
	if (sample.teamRelation === 'current') return DANGER_WEIGHTS.currentTeam;
	if (sample.teamRelation === 'same-team') return DANGER_WEIGHTS.sameTeam;
	return DANGER_WEIGHTS.earlierLeague;
}

function roleWeight(
	sample: EvidenceHeroSample,
	position: DraftPosition | undefined,
	fallbackRoleRatio: number | undefined
): number {
	if (position === undefined) return 0.8;

	if (sample.scope === 'league' && sample.games > 0) {
		const ratio = Math.min(1, Math.max(0, sample.positionGames / sample.games));
		return 0.5 + 0.5 * ratio;
	}

	if (sample.scope === 'pub' && fallbackRoleRatio !== undefined) {
		return 0.55 + 0.45 * Math.min(1, Math.max(0, fallbackRoleRatio));
	}

	return 0.7;
}

function sampleScore(
	sample: EvidenceHeroSample,
	position: DraftPosition | undefined,
	fallbackRoleRatio: number | undefined,
	now: string
): number {
	return (
		sampleConfidence(sample.games) *
		performanceWeight(sample.wins, sample.games) *
		recencyWeight(sample.lastPlayedAt, now) *
		roleWeight(sample, position, fallbackRoleRatio) *
		scopeWeight(sample)
	);
}

interface PlayerHeroAggregate {
	score: number;
	samples: EvidenceHeroSample[];
	leagueSamples: EvidenceHeroSample[];
	pubSamples: EvidenceHeroSample[];
	leagueGames: number;
	leagueWins: number;
	currentTeamLeagueGames: number;
	currentTeamLeagueWins: number;
	pubGames: number;
	pubWins: number;
	lastLeagueAt?: string;
	lastPubAt?: string;
	roleGames: number;
	roleRatio?: number;
	bestSample?: EvidenceHeroSample;
}

function aggregatePlayerHero(
	player: EvidencePlayer,
	heroId: number,
	now: string
): PlayerHeroAggregate | undefined {
	const leagueSamples = player.league.filter((sample) => sample.heroId === heroId);
	const pubSamples = player.pub.filter((sample) => sample.heroId === heroId);
	const samples = [...leagueSamples, ...pubSamples];
	if (samples.length === 0) return undefined;

	const leagueGames = sum(leagueSamples, (sample) => sample.games);
	const leagueWins = sum(leagueSamples, (sample) => sample.wins);
	const pubGames = sum(pubSamples, (sample) => sample.games);
	const pubWins = sum(pubSamples, (sample) => sample.wins);
	const currentLeague = leagueSamples.filter((sample) => sample.teamRelation === 'current');
	const roleGames = sum(leagueSamples, (sample) => Math.min(sample.positionGames, sample.games));
	const roleRatio = leagueGames > 0 ? roleGames / leagueGames : undefined;

	const scored = samples
		.map((sample) => ({ sample, score: sampleScore(sample, player.position, roleRatio, now) }))
		.sort(
			(a, b) =>
				b.score - a.score || b.sample.games - a.sample.games || a.sample.heroId - b.sample.heroId
		);

	const best = scored[0];
	if (!best) return undefined;
	const score = scored.reduce(
		(total, entry, index) => total + (index === 0 ? entry.score : entry.score * 0.25),
		0
	);

	return {
		score,
		samples,
		leagueSamples,
		pubSamples,
		leagueGames,
		leagueWins,
		currentTeamLeagueGames: sum(currentLeague, (sample) => sample.games),
		currentTeamLeagueWins: sum(currentLeague, (sample) => sample.wins),
		pubGames,
		pubWins,
		...(latest(leagueSamples.map((sample) => sample.lastPlayedAt))
			? { lastLeagueAt: latest(leagueSamples.map((sample) => sample.lastPlayedAt)) }
			: {}),
		...(latest(pubSamples.map((sample) => sample.lastPlayedAt))
			? { lastPubAt: latest(pubSamples.map((sample) => sample.lastPlayedAt)) }
			: {}),
		roleGames,
		...(roleRatio !== undefined ? { roleRatio } : {}),
		bestSample: best.sample
	};
}

function playerContribution(
	player: EvidencePlayer,
	heroId: number,
	now: string
): DangerPlayerContribution | undefined {
	const aggregate = aggregatePlayerHero(player, heroId, now);
	if (!aggregate) return undefined;

	const warnings: string[] = [];
	const totalGames = aggregate.leagueGames + aggregate.pubGames;
	if (totalGames > 0 && totalGames < 3) {
		warnings.push(`Only ${totalGames} game(s) of player evidence on this hero.`);
	}
	if (player.position !== undefined && aggregate.leagueGames > 0 && aggregate.roleGames === 0) {
		warnings.push(`No league games at P${player.position}; role fit is unconfirmed.`);
	}
	if (aggregate.leagueGames === 0 && aggregate.pubGames > 0) {
		warnings.push('Pub history only; role is not confirmed.');
	}

	const teamName = aggregate.samples.find((sample) => sample.teamName)?.teamName;
	return {
		playerId: player.playerId,
		playerName: player.name,
		...(player.position !== undefined ? { position: player.position } : {}),
		...(teamName ? { teamName } : {}),
		score: aggregate.score,
		leagueGames: aggregate.leagueGames,
		leagueWins: aggregate.leagueWins,
		currentTeamLeagueGames: aggregate.currentTeamLeagueGames,
		currentTeamLeagueWins: aggregate.currentTeamLeagueWins,
		pubGames: aggregate.pubGames,
		pubWins: aggregate.pubWins,
		...(aggregate.lastLeagueAt ? { lastLeagueAt: aggregate.lastLeagueAt } : {}),
		...(aggregate.lastPubAt ? { lastPubAt: aggregate.lastPubAt } : {}),
		roleGames: aggregate.roleGames,
		...(aggregate.roleRatio !== undefined ? { roleRatio: aggregate.roleRatio } : {}),
		warnings
	};
}

function teamContribution(sample: EvidenceTeamHero, now: string): DangerTeamContribution {
	const pickRate = sample.games > 0 ? sample.picks / sample.games : 0;
	const banRate = sample.games > 0 ? sample.bans / sample.games : 0;
	const recency = Math.max(
		recencyWeight(sample.lastPickAt, now),
		recencyWeight(sample.lastBanAt, now)
	);
	const base =
		(pickRate + banRate * DANGER_WEIGHTS.ban) * sampleConfidence(sample.games) * recency * 1.15;

	const headToHeadPickRate =
		sample.headToHeadGames > 0 ? sample.headToHeadPicks / sample.headToHeadGames : 0;
	const headToHeadBanRate =
		sample.headToHeadGames > 0 ? sample.headToHeadBans / sample.headToHeadGames : 0;
	const headToHead =
		(headToHeadPickRate * DANGER_WEIGHTS.headToHeadPick +
			headToHeadBanRate * DANGER_WEIGHTS.headToHeadBan) *
		sampleConfidence(sample.headToHeadGames, 1);

	return {
		games: sample.games,
		picks: sample.picks,
		bans: sample.bans,
		headToHeadGames: sample.headToHeadGames,
		headToHeadPicks: sample.headToHeadPicks,
		headToHeadBans: sample.headToHeadBans,
		...(sample.lastPickAt ? { lastPickAt: sample.lastPickAt } : {}),
		...(sample.lastBanAt ? { lastBanAt: sample.lastBanAt } : {}),
		score: base + headToHead
	};
}

/**
 * Ranks opponent heroes using current-team draft actions first, then each
 * player's shrinking league/pub comfort evidence. A hero with no player sample
 * can still be listed from team draft actions, with an explicit warning.
 */
export function buildDangerRecommendations(evidence: ReportEvidence): DangerRecommendation[] {
	const opponents = evidence.players.filter((player) => player.side === 'opponent');
	const heroIds = new Set<number>();
	for (const sample of evidence.team) heroIds.add(sample.heroId);
	for (const player of opponents) {
		for (const sample of player.league) heroIds.add(sample.heroId);
		for (const sample of player.pub) heroIds.add(sample.heroId);
	}

	const recommendations: DangerRecommendation[] = [];
	const teamByHero = new Map(evidence.team.map((sample) => [sample.heroId, sample]));

	for (const heroId of heroIds) {
		const teamSample = teamByHero.get(heroId);
		const team = teamSample ? teamContribution(teamSample, evidence.fetchedAt) : undefined;
		const players = opponents
			.map((player) => playerContribution(player, heroId, evidence.fetchedAt))
			.filter((entry): entry is DangerPlayerContribution => Boolean(entry))
			.sort((a, b) => b.score - a.score || a.playerId.localeCompare(b.playerId));

		const maxPlayerScore = players.reduce((max, entry) => Math.max(max, entry.score), 0);
		const covered = players.filter((entry) => entry.score >= 0.05).length;
		const coverageBonus = Math.min(
			DANGER_WEIGHTS.maxCoverageBonus,
			Math.max(0, covered - 1) * DANGER_WEIGHTS.coverageBonus
		);
		const teamScore = team?.score ?? 0;
		const score =
			teamScore * DANGER_WEIGHTS.teamShare +
			maxPlayerScore * DANGER_WEIGHTS.playerShare +
			coverageBonus;

		if (score <= 0) continue;

		const leagueGames = sum(players, (entry) => entry.leagueGames);
		const leagueWins = sum(players, (entry) => entry.leagueWins);
		const pubGames = sum(players, (entry) => entry.pubGames);
		const pubWins = sum(players, (entry) => entry.pubWins);
		const totalGames = leagueGames + pubGames;
		const teams = new Set(
			players.map((entry) => entry.teamName).filter((name): name is string => Boolean(name))
		);

		const warnings: string[] = [];
		if (team && team.games < 3) {
			warnings.push(`Current-team sample is only ${team.games} game(s).`);
		}
		if (totalGames > 0 && totalGames < 3) {
			warnings.push(`Player sample is only ${totalGames} game(s); treat this as a weak signal.`);
		}
		if (players.length === 0) {
			warnings.push('Team draft actions only; no matching player league/pub sample.');
		}
		if (!team) {
			warnings.push('No current-competition team draft actions; older league/pub evidence only.');
		}
		if (leagueGames === 0 && pubGames > 0) {
			warnings.push('Pub-only player evidence; role is not confirmed.');
		}
		if (
			leagueGames > 0 &&
			players.every((entry) => entry.roleGames === 0) &&
			opponents.some((player) => player.position !== undefined)
		) {
			warnings.push('No league position evidence; role fit is unconfirmed.');
		}

		const confidence = dangerConfidence(team?.games ?? 0, totalGames);
		const source = dangerSource(teamScore, maxPlayerScore, leagueGames, pubGames);

		recommendations.push({
			heroId,
			heroName: findHero(heroId)?.name ?? `Hero ${heroId}`,
			score,
			order: 0,
			confidence,
			source,
			...(team ? { team } : {}),
			players,
			league: {
				games: leagueGames,
				wins: leagueWins,
				...(latest(players.map((entry) => entry.lastLeagueAt))
					? { lastPlayedAt: latest(players.map((entry) => entry.lastLeagueAt)) }
					: {})
			},
			pub: {
				games: pubGames,
				wins: pubWins,
				...(latest(players.map((entry) => entry.lastPubAt))
					? { lastPlayedAt: latest(players.map((entry) => entry.lastPubAt)) }
					: {})
			},
			sample: {
				games: totalGames,
				wins: leagueWins + pubWins,
				players: players.length,
				teams: teams.size
			},
			warnings,
			explanation: dangerExplanation(team, players, leagueGames, leagueWins, pubGames, pubWins)
		});
	}

	return recommendations
		.sort((a, b) => b.score - a.score || b.sample.games - a.sample.games || a.heroId - b.heroId)
		.map((recommendation, order) => ({ ...recommendation, order }));
}

function dangerConfidence(teamGames: number, playerGames: number): DangerConfidence {
	if (teamGames >= 5 && playerGames >= 12) return 'high';
	if (teamGames >= 2 || playerGames >= 6) return 'medium';
	return 'low';
}

/**
 * Labels the mix that actually produced the rank. A team contribution can be
 * combined with player pub history, so it must not be reported as pub-only just
 * because the player sample happens to be pub.
 */
function dangerSource(
	teamScore: number,
	maxPlayerScore: number,
	leagueGames: number,
	pubGames: number
): DangerSource {
	const teamShare = teamScore * DANGER_WEIGHTS.teamShare;
	const playerShare = maxPlayerScore * DANGER_WEIGHTS.playerShare;

	if (teamShare > 0 && playerShare > 0) {
		return teamShare >= playerShare * 1.5 ? 'team' : 'mixed';
	}
	if (teamShare > 0) return 'team';
	if (leagueGames > 0 && pubGames > 0) return 'mixed';
	if (leagueGames > 0) return 'league';
	return 'pub';
}

function dangerExplanation(
	team: DangerTeamContribution | undefined,
	players: readonly DangerPlayerContribution[],
	leagueGames: number,
	leagueWins: number,
	pubGames: number,
	pubWins: number
): string {
	const parts: string[] = [];
	if (team) {
		const headToHead =
			team.headToHeadGames > 0 ? `, incl. ${team.headToHeadGames} head-to-head` : '';
		parts.push(
			`Current team: ${team.picks} pick(s) and ${team.bans} ban(s) in ${team.games} game(s)${headToHead}.`
		);
	}
	if (leagueGames > 0) {
		parts.push(
			`League player-games across opponents: ${leagueGames}, ${leagueWins}-${leagueGames - leagueWins}.`
		);
	}
	if (pubGames > 0) {
		parts.push(`Pub player-games across opponents: ${pubGames}, ${pubWins}-${pubGames - pubWins}.`);
	}
	if (players.length > 0) {
		const names = players
			.slice(0, 3)
			.map((entry) =>
				entry.position ? `${entry.playerName} (P${entry.position})` : entry.playerName
			);
		parts.push(
			`Player coverage: ${names.join(', ')}${players.length > names.length ? ` +${players.length - names.length}` : ''}.`
		);
	}
	return parts.join(' ');
}

/**
 * Offers history candidates below manual preferences for one player+position.
 * The report resolver handles manual order/exclusion and deduplication; this
 * function only decides which candidates are worth showing and why.
 */
export function buildPreferenceSupplements(
	evidence: ReportEvidence,
	options: { minGames?: number; maxPerPool?: number } = {}
): PreferenceSupplement[] {
	const minGames = options.minGames ?? SUPPLEMENT_MIN_GAMES;
	const maxPerPool = options.maxPerPool ?? MAX_SUPPLEMENTS_PER_POOL;
	const supplements: PreferenceSupplement[] = [];

	for (const player of evidence.players) {
		if (player.position === undefined) continue;

		const heroIds = new Set<number>();
		for (const sample of player.league) heroIds.add(sample.heroId);
		for (const sample of player.pub) heroIds.add(sample.heroId);

		const candidates: PreferenceSupplement[] = [];
		for (const heroId of heroIds) {
			const aggregate = aggregatePlayerHero(player, heroId, evidence.fetchedAt);
			if (!aggregate) continue;
			const games = aggregate.leagueGames + aggregate.pubGames;
			if (games < minGames) continue;

			const best = aggregate.bestSample;
			if (!best) continue;
			const warnings: string[] = [];
			if (games < 3) warnings.push(`Small sample: ${games} game(s).`);
			if (aggregate.leagueGames > 0 && aggregate.roleGames === 0) {
				warnings.push(`No league games at P${player.position}; role is unconfirmed.`);
			}
			if (aggregate.leagueGames === 0) {
				warnings.push('Pub history only; role is not confirmed.');
			}

			candidates.push({
				playerId: player.playerId,
				position: player.position,
				heroId,
				heroName: findHero(heroId)?.name,
				source: best.scope,
				note: describeSupplementSample(best, player.position, aggregate),
				score: aggregate.score,
				games: aggregate.leagueGames + aggregate.pubGames,
				wins: aggregate.leagueWins + aggregate.pubWins,
				...(latest([aggregate.lastLeagueAt, aggregate.lastPubAt])
					? { lastPlayedAt: latest([aggregate.lastLeagueAt, aggregate.lastPubAt]) }
					: {}),
				...(best.teamName ? { teamLabel: best.teamName } : {}),
				...(best.contextName ? { contextLabel: best.contextName } : {}),
				warnings
			});
		}

		candidates
			.sort((a, b) => b.score - a.score || b.games - a.games || a.heroId - b.heroId)
			.slice(0, maxPerPool)
			.forEach((candidate) => supplements.push(candidate));
	}

	return supplements;
}

function describeSupplementSample(
	sample: EvidenceHeroSample,
	position: DraftPosition,
	aggregate: PlayerHeroAggregate
): string {
	const relation =
		sample.scope === 'pub'
			? 'pub'
			: sample.teamRelation === 'current'
				? 'current team'
				: sample.teamRelation === 'same-team'
					? 'earlier with this team'
					: 'earlier team';
	const games = sample.games;
	const record = `${sample.wins}-${games - sample.wins}`;
	const role =
		sample.scope === 'league' && sample.positionGames > 0
			? `, ${sample.positionGames}/${games} at P${position}`
			: aggregate.leagueGames === 0
				? ', role unconfirmed'
				: '';
	return `${sample.scope === 'pub' ? 'Pub' : 'League'} · ${relation} · ${games} game(s) (${record})${role}`;
}

function sum<T>(values: readonly T[], select: (value: T) => number): number {
	return values.reduce((total, value) => total + select(value), 0);
}

function latest(values: ReadonlyArray<string | undefined>): string | undefined {
	let result: string | undefined;
	for (const value of values) {
		if (!value) continue;
		const parsed = Date.parse(value);
		if (Number.isNaN(parsed)) continue;
		if (!result || parsed > Date.parse(result)) result = value;
	}
	return result;
}
