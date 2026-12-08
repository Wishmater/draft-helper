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
import type { DraftPosition, RecommendationSource } from '../domain/workspace';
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
/**
 * Matchup effects are shrunk by `games / (games + 200)`, so a handful of games
 * cannot look like a strong counter relationship. The same threshold separates
 * a strong sample from a clearly labelled small one.
 */
export const MATCHUP_SHRINK_GAMES = 200;
export const MATCHUP_LOW_SAMPLE_GAMES = 25;
export const MATCHUP_HIGH_SAMPLE_GAMES = 200;
/** Manual preference importance: 1.0 for the first pick, then a small step. */
export const PROTECT_IMPORTANCE_STEP = 0.15;
export const PROTECT_MIN_IMPORTANCE = 0.4;
/**
 * Scales current-team pick/ban attention so it can approach the same 0-1 band
 * as player comfort. Shared by danger scoring and protect pick likelihood.
 */
export const TEAM_ATTENTION_MULTIPLIER = 1.15;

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

/** One active planned hero and where it sits in the user's plan. */
export interface PlannedPreferenceRef {
	heroId: number;
	playerId?: string;
	playerName?: string;
	position?: DraftPosition;
	order: number;
	source: RecommendationSource;
}

export type ProtectConfidence = 'low' | 'medium' | 'high';

export interface ProtectMatchupFigures {
	/** Games where the planned hero faced this enemy. */
	games: number;
	/** Games the planned hero won. */
	wins: number;
	observedWinShare: number;
	/** Expected from both heroes' general public win share, not a prediction. */
	baselineExpectedWinShare: number;
	/** Observed minus baseline, before sample shrinkage. */
	rawDeviation: number;
	/** `games / (games + 200)`. */
	sampleFactor: number;
	/** Shrunk deviation; negative means the planned hero underperforms. */
	adjustedDeviation: number;
	/** `max(0, -adjustedDeviation)`, the part that can justify a protect ban. */
	counterThreat: number;
	plannedBaselineGames: number;
	enemyBaselineGames: number;
}

export interface ProtectOpponentLikelihood {
	/** 0..1 heuristic blending current-team picks, player comfort, and coverage. */
	value: number;
	teamPicks: number;
	teamGames: number;
	headToHeadPicks: number;
	headToHeadGames: number;
	leagueGames: number;
	pubGames: number;
	playerNames: string[];
	/** Opponent players with meaningful evidence (score >= 0.05). */
	coveredPlayers: number;
	/** Same multi-player coverage bonus used by Task 07 danger scoring. */
	coverageBonus: number;
}

export interface ProtectPreferenceFigures {
	order: number;
	importance: number;
	playerId?: string;
	playerName?: string;
	position?: DraftPosition;
}

export interface ProtectRecommendation {
	plannedHeroId: number;
	plannedHeroName: string;
	enemyHeroId: number;
	enemyHeroName: string;
	matchup: ProtectMatchupFigures;
	opponentLikelihood: ProtectOpponentLikelihood;
	preference: ProtectPreferenceFigures;
	score: number;
	confidence: ProtectConfidence;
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

/** Shared by danger scoring and protect likelihood so coverage means the same. */
function playerCoverage(players: readonly { score: number }[]): {
	covered: number;
	bonus: number;
} {
	const covered = players.filter((entry) => entry.score >= 0.05).length;
	return {
		covered,
		bonus: Math.min(
			DANGER_WEIGHTS.maxCoverageBonus,
			Math.max(0, covered - 1) * DANGER_WEIGHTS.coverageBonus
		)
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
		(pickRate + banRate * DANGER_WEIGHTS.ban) *
		sampleConfidence(sample.games) *
		recency *
		TEAM_ATTENTION_MULTIPLIER;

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
		const coverage = playerCoverage(players);
		const teamScore = team?.score ?? 0;
		const score =
			teamScore * DANGER_WEIGHTS.teamShare +
			maxPlayerScore * DANGER_WEIGHTS.playerShare +
			coverage.bonus;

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
 * Expected win share when two heroes with the given overall win shares meet.
 *
 * This is the standard log5 baseline `p(1-q) / (p(1-q) + (1-p)q)`. It answers
 * "what would this matchup look like if only each hero's general strength
 * mattered?", which is the comparison the protect scorer needs.
 */
export function baselineExpectedWinShare(plannedWinShare: number, enemyWinShare: number): number {
	const planned = clamp(plannedWinShare, 0.01, 0.99);
	const enemy = clamp(enemyWinShare, 0.01, 0.99);
	const numerator = planned * (1 - enemy);
	const denominator = numerator + (1 - planned) * enemy;
	return denominator > 0 ? numerator / denominator : 0.5;
}

/**
 * Adjusts one matchup row against its general-strength baseline and shrinks
 * the deviation by sample size. Zero games return zero threat; a small sample
 * keeps only a small fraction of its raw deviation.
 */
export function matchupAdjustment(
	wins: number,
	games: number,
	expectedWinShare: number
): Omit<ProtectMatchupFigures, 'plannedBaselineGames' | 'enemyBaselineGames'> {
	const safeGames = Math.max(0, Math.floor(games));
	const safeWins = Math.min(safeGames, Math.max(0, Math.floor(wins)));
	const expected = clamp(expectedWinShare, 0, 1);
	const observedWinShare = safeGames > 0 ? safeWins / safeGames : 0;
	const rawDeviation = safeGames > 0 ? observedWinShare - expected : 0;
	const sampleFactor = safeGames / (safeGames + MATCHUP_SHRINK_GAMES);
	const adjustedDeviation = rawDeviation * sampleFactor;

	return {
		games: safeGames,
		wins: safeWins,
		observedWinShare,
		baselineExpectedWinShare: expected,
		rawDeviation,
		sampleFactor,
		adjustedDeviation,
		counterThreat: Math.max(0, -adjustedDeviation)
	};
}

/** The first planned preference matters most; deeper options are damped. */
export function plannedPreferenceImportance(order: number): number {
	const safeOrder = Math.max(0, Math.floor(order));
	return Math.max(PROTECT_MIN_IMPORTANCE, 1 - safeOrder * PROTECT_IMPORTANCE_STEP);
}

/** Pick-specific opponent likelihood, reusing Task 07 team/player evidence. */
function opponentPickLikelihood(
	danger: DangerRecommendation,
	now: string
): ProtectOpponentLikelihood {
	const team = danger.team;
	const teamGames = team?.games ?? 0;
	const teamPicks = team?.picks ?? 0;
	const headToHeadGames = team?.headToHeadGames ?? 0;
	const headToHeadPicks = team?.headToHeadPicks ?? 0;
	const teamPickRate = teamGames > 0 ? teamPicks / teamGames : 0;
	const headToHeadPickRate = headToHeadGames > 0 ? headToHeadPicks / headToHeadGames : 0;
	const teamValue =
		(teamPickRate * sampleConfidence(teamGames) * recencyWeight(team?.lastPickAt, now) +
			headToHeadPickRate * DANGER_WEIGHTS.headToHeadPick * sampleConfidence(headToHeadGames, 1)) *
		TEAM_ATTENTION_MULTIPLIER;
	const playerValue = Math.min(1, danger.players[0]?.score ?? 0);
	const coverage = playerCoverage(danger.players);
	const value = clamp(
		teamValue * DANGER_WEIGHTS.teamShare +
			playerValue * DANGER_WEIGHTS.playerShare +
			coverage.bonus,
		0,
		1
	);

	return {
		value,
		teamPicks,
		teamGames,
		headToHeadPicks,
		headToHeadGames,
		leagueGames: sum(danger.players, (entry) => entry.leagueGames),
		pubGames: sum(danger.players, (entry) => entry.pubGames),
		playerNames: danger.players.map((entry) => entry.playerName),
		coveredPlayers: coverage.covered,
		coverageBonus: coverage.bonus
	};
}

/**
 * Builds data-derived protect bans from adjusted matchup rows.
 *
 * Each candidate enemy must already be an opponent pick candidate in the Task
 * 07 evidence, so a matchup table alone cannot create a scouted opponent. The
 * score multiplies the shrunk negative matchup deviation, the opponent's
 * pick-specific likelihood, and the planned preference's importance. Scores
 * are ranking heuristics, not predicted win probabilities.
 */
export function buildProtectRecommendations(
	evidence: ReportEvidence,
	planned: readonly PlannedPreferenceRef[],
	dangers: readonly DangerRecommendation[] = buildDangerRecommendations(evidence)
): ProtectRecommendation[] {
	const matchups = evidence.matchups;
	if (!matchups || matchups.rows.length === 0 || matchups.baselines.length === 0) return [];

	const plannedByHero = new Map<number, PlannedPreferenceRef>();
	for (const preference of planned) {
		const existing = plannedByHero.get(preference.heroId);
		if (!existing || preference.order < existing.order) {
			plannedByHero.set(preference.heroId, preference);
		}
	}
	if (plannedByHero.size === 0) return [];

	const baselineByHero = new Map(matchups.baselines.map((baseline) => [baseline.heroId, baseline]));
	const dangerByHero = new Map(dangers.map((danger) => [danger.heroId, danger]));
	const recommendations: ProtectRecommendation[] = [];
	const seen = new Set<string>();

	for (const row of matchups.rows) {
		const preference = plannedByHero.get(row.plannedHeroId);
		if (!preference) continue;
		if (row.enemyHeroId === row.plannedHeroId) continue;

		const key = `${row.plannedHeroId}\u0000${row.enemyHeroId}`;
		if (seen.has(key)) continue;
		seen.add(key);

		const danger = dangerByHero.get(row.enemyHeroId);
		if (!danger) continue;

		const plannedBaseline = baselineByHero.get(row.plannedHeroId);
		const enemyBaseline = baselineByHero.get(row.enemyHeroId);
		if (!plannedBaseline || !enemyBaseline) continue;
		if (plannedBaseline.games < 1 || enemyBaseline.games < 1) continue;

		const expected = baselineExpectedWinShare(
			plannedBaseline.wins / plannedBaseline.games,
			enemyBaseline.wins / enemyBaseline.games
		);
		const adjustment = matchupAdjustment(row.wins, row.games, expected);
		if (adjustment.counterThreat <= 0) continue;

		const likelihood = opponentPickLikelihood(danger, evidence.fetchedAt);
		if (likelihood.value <= 0) continue;

		const importance = plannedPreferenceImportance(preference.order);
		const score = adjustment.counterThreat * likelihood.value * importance;
		if (score <= 0) continue;

		const warnings: string[] = [];
		if (adjustment.games < MATCHUP_LOW_SAMPLE_GAMES) {
			warnings.push(
				`Only ${adjustment.games} matchup game(s); the shrink factor keeps this a weak signal.`
			);
		} else if (adjustment.games < MATCHUP_HIGH_SAMPLE_GAMES) {
			warnings.push(
				`Matchup sample is ${adjustment.games} games, below the strong-sample threshold of ${MATCHUP_HIGH_SAMPLE_GAMES}.`
			);
		}

		const confidence: ProtectConfidence =
			adjustment.games >= MATCHUP_HIGH_SAMPLE_GAMES
				? 'high'
				: adjustment.games >= MATCHUP_LOW_SAMPLE_GAMES
					? 'medium'
					: 'low';
		const plannedHeroName = findHero(row.plannedHeroId)?.name ?? `Hero ${row.plannedHeroId}`;
		const enemyHeroName = findHero(row.enemyHeroId)?.name ?? `Hero ${row.enemyHeroId}`;

		recommendations.push({
			plannedHeroId: row.plannedHeroId,
			plannedHeroName,
			enemyHeroId: row.enemyHeroId,
			enemyHeroName,
			matchup: {
				...adjustment,
				plannedBaselineGames: plannedBaseline.games,
				enemyBaselineGames: enemyBaseline.games
			},
			opponentLikelihood: likelihood,
			preference: {
				order: preference.order,
				importance,
				...(preference.playerId !== undefined ? { playerId: preference.playerId } : {}),
				...(preference.playerName !== undefined ? { playerName: preference.playerName } : {}),
				...(preference.position !== undefined ? { position: preference.position } : {})
			},
			score,
			confidence,
			warnings,
			explanation: protectExplanation(
				plannedHeroName,
				enemyHeroName,
				adjustment,
				likelihood,
				preference,
				importance
			)
		});
	}

	return recommendations.sort(
		(a, b) =>
			b.score - a.score ||
			b.matchup.counterThreat - a.matchup.counterThreat ||
			b.matchup.games - a.matchup.games ||
			a.plannedHeroId - b.plannedHeroId ||
			a.enemyHeroId - b.enemyHeroId
	);
}

function protectExplanation(
	plannedHeroName: string,
	enemyHeroName: string,
	matchup: Omit<ProtectMatchupFigures, 'plannedBaselineGames' | 'enemyBaselineGames'>,
	likelihood: ProtectOpponentLikelihood,
	preference: PlannedPreferenceRef,
	importance: number
): string {
	const losses = matchup.games - matchup.wins;
	const parts = [
		`Data supplement for ${plannedHeroName} against ${enemyHeroName}: ${matchup.games} matchup game(s), ${matchup.wins}-${losses} for ${plannedHeroName}.`,
		`Observed ${formatPercent(matchup.observedWinShare)} sample win share versus ${formatPercent(matchup.baselineExpectedWinShare)} expected from both heroes' public win shares; sample factor ${matchup.sampleFactor.toFixed(3)} leaves a ${formatSignedPercent(matchup.adjustedDeviation)} adjusted deviation.`
	];

	const likelihoodParts: string[] = [];
	if (likelihood.teamGames > 0) {
		const headToHead =
			likelihood.headToHeadGames > 0
				? ` incl. ${likelihood.headToHeadPicks}/${likelihood.headToHeadGames} head-to-head`
				: '';
		likelihoodParts.push(
			`current team ${likelihood.teamPicks} pick(s) in ${likelihood.teamGames} game(s)${headToHead}`
		);
	}
	if (likelihood.playerNames.length > 0) {
		const names = likelihood.playerNames.slice(0, 3).join(', ');
		const suffix =
			likelihood.playerNames.length > 3 ? ` +${likelihood.playerNames.length - 3}` : '';
		likelihoodParts.push(
			`${names}${suffix} with ${likelihood.leagueGames} league and ${likelihood.pubGames} pub player-game(s)`
		);
	}
	if (likelihood.coveredPlayers > 1) {
		likelihoodParts.push(`${likelihood.coveredPlayers} covered opponent players`);
	}
	if (likelihoodParts.length > 0) {
		parts.push(`Opponent likelihood: ${likelihoodParts.join('; ')}.`);
	}

	const planOwner = preference.playerName ? ` for ${preference.playerName}` : '';
	parts.push(
		`Planned preference ${preference.order + 1}${planOwner}, importance weight ${importance.toFixed(2)}. This ranking score is not a win probability.`
	);

	return parts.join(' ');
}

function formatPercent(value: number): string {
	return `${(clamp(value, 0, 1) * 100).toFixed(1)}%`;
}

function formatSignedPercent(value: number): string {
	const percent = value * 100;
	return `${percent >= 0 ? '+' : ''}${percent.toFixed(1)}%`;
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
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
