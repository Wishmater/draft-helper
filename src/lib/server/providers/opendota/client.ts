/**
 * Small typed OpenDota HTTP client.
 *
 * It intentionally supports only the two endpoints Task 05 needs. Every call
 * has a timeout, shares a small concurrency limit, validates the payload, and
 * turns 429 responses into a typed rate-limit error so the provider can serve a
 * stale cache row instead of hammering the API.
 */

import { OpenDotaError } from './errors';
import type {
	ParsedHeroConstants,
	ParsedHeroMatchups,
	ParsedHeroStats,
	ParsedMatchDetails,
	ParsedMatches
} from './types';
import {
	parseHeroConstants,
	parseHeroMatchups,
	parseHeroStats,
	parseMatchDetails,
	parseMatches
} from './validation';

export const OPENDOTA_BASE_URL = 'https://api.opendota.com/api';
export const DEFAULT_MATCH_LIMIT = 100;
export const MAX_MATCH_LIMIT = 100;

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface OpenDotaClientOptions {
	fetch?: FetchLike;
	baseUrl?: string;
	timeoutMs?: number;
	maxConcurrent?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_CONCURRENT = 4;
const USER_AGENT = 'draft-helper/0.1 (+https://github.com/Wishmater/draft-helper)';

export class OpenDotaClient {
	private readonly fetchImpl: FetchLike;
	private readonly baseUrl: string;
	private readonly timeoutMs: number;
	private readonly semaphore: Semaphore;

	constructor(options: OpenDotaClientOptions = {}) {
		this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
		this.baseUrl = (options.baseUrl ?? OPENDOTA_BASE_URL).replace(/\/+$/, '');
		this.timeoutMs = positiveInteger(options.timeoutMs) ?? DEFAULT_TIMEOUT_MS;
		this.semaphore = new Semaphore(
			positiveInteger(options.maxConcurrent) ?? DEFAULT_MAX_CONCURRENT
		);
	}

	async getPlayerMatches(
		accountId: number,
		limit: number = DEFAULT_MATCH_LIMIT
	): Promise<ParsedMatches> {
		assertAccountId(accountId);
		assertLimit(limit);

		const payload = await this.request(`/players/${accountId}/matches?limit=${limit}`);
		return parseMatches(payload);
	}

	async getMatchDetails(matchId: number): Promise<ParsedMatchDetails> {
		assertMatchId(matchId);
		return parseMatchDetails(await this.request(`/matches/${matchId}`));
	}

	async getHeroConstants(): Promise<ParsedHeroConstants> {
		return parseHeroConstants(await this.request('/constants/heroes'));
	}

	async getHeroMatchups(heroId: number): Promise<ParsedHeroMatchups> {
		assertHeroId(heroId);
		return parseHeroMatchups(await this.request(`/heroes/${heroId}/matchups`), heroId);
	}

	async getHeroStats(): Promise<ParsedHeroStats> {
		return parseHeroStats(await this.request('/heroStats'));
	}

	private async request(path: string): Promise<unknown> {
		const release = await this.semaphore.acquire();
		const controller = new AbortController();
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			controller.abort();
		}, this.timeoutMs);

		try {
			let response: Response;
			let body: string;

			try {
				response = await this.fetchImpl(`${this.baseUrl}${path}`, {
					headers: { accept: 'application/json', 'user-agent': USER_AGENT },
					signal: controller.signal
				});
				body = await response.text();
			} catch {
				if (timedOut) {
					throw new OpenDotaError(
						'timeout',
						`OpenDota request timed out after ${this.timeoutMs}ms.`
					);
				}

				throw new OpenDotaError('network', 'OpenDota request failed before a response.', {
					status: undefined
				});
			}

			if (!response.ok) throw httpError(response, body);
			return parseJson(body);
		} finally {
			clearTimeout(timer);
			release();
		}
	}
}

function httpError(response: Response, body: string): OpenDotaError {
	const status = response.status;

	if (status === 429) {
		return new OpenDotaError('rate-limited', 'OpenDota rate limit was reached.', {
			status,
			retryAfterSeconds: parseRetryAfter(response.headers.get('retry-after'))
		});
	}

	if (status === 404) {
		return new OpenDotaError('not-found', 'OpenDota resource was not found.', { status });
	}

	const detail = body.trim().slice(0, 160);
	return new OpenDotaError(
		'upstream-error',
		`OpenDota responded with HTTP ${status}${detail ? `: ${detail}` : '.'}`,
		{ status }
	);
}

function parseJson(body: string): unknown {
	const text = body.trim();
	if (!text) {
		throw new OpenDotaError('invalid-response', 'OpenDota returned an empty response.');
	}

	if (/rate limit|too many requests/i.test(text) && text.length < 500) {
		throw new OpenDotaError('rate-limited', 'OpenDota rate limit was reached.');
	}

	let payload: unknown;
	try {
		payload = JSON.parse(text);
	} catch {
		throw new OpenDotaError('invalid-response', 'OpenDota returned invalid JSON.');
	}

	if (isRecord(payload) && typeof payload.error === 'string') {
		if (/rate limit|too many/i.test(payload.error)) {
			throw new OpenDotaError('rate-limited', 'OpenDota rate limit was reached.');
		}

		throw new OpenDotaError('upstream-error', `OpenDota returned an error: ${payload.error}`);
	}

	return payload;
}

function parseRetryAfter(value: string | null): number | undefined {
	if (!value) return undefined;

	const seconds = Number(value);
	if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds);

	const date = Date.parse(value);
	if (Number.isNaN(date)) return undefined;

	return Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

function assertAccountId(accountId: number): void {
	if (!Number.isSafeInteger(accountId) || accountId <= 0) {
		throw new OpenDotaError('invalid-input', 'OpenDota account id must be a positive integer.');
	}
}

function assertMatchId(matchId: number): void {
	if (!Number.isSafeInteger(matchId) || matchId <= 0) {
		throw new OpenDotaError('invalid-input', 'OpenDota match id must be a positive integer.');
	}
}

function assertHeroId(heroId: number): void {
	if (!Number.isSafeInteger(heroId) || heroId <= 0) {
		throw new OpenDotaError('invalid-input', 'OpenDota hero id must be a positive integer.');
	}
}

function assertLimit(limit: number): void {
	if (!Number.isInteger(limit) || limit < 1 || limit > MAX_MATCH_LIMIT) {
		throw new OpenDotaError(
			'invalid-input',
			`OpenDota match limit must be an integer from 1 to ${MAX_MATCH_LIMIT}.`
		);
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function positiveInteger(value: unknown): number | undefined {
	return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

class Semaphore {
	private active = 0;
	private readonly waiting: Array<() => void> = [];

	constructor(private readonly limit: number) {}

	async acquire(): Promise<() => void> {
		if (this.active < this.limit) {
			this.active += 1;
			return this.release;
		}

		await new Promise<void>((resolve) => this.waiting.push(resolve));
		this.active += 1;
		return this.release;
	}

	private readonly release = (): void => {
		this.active -= 1;
		const next = this.waiting.shift();
		if (next) next();
	};
}
