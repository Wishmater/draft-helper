/**
 * Small public-page client for GGD2L.
 *
 * Only the three public entity paths used by the parser are addressable. The
 * disallowed `/api` namespace cannot be requested through this client, and
 * callers must supply a validated entity id rather than an arbitrary URL.
 */

export const GGD2L_ORIGIN = 'https://us.ggd2l.com';
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_CONCURRENT = 4;
const MAX_HTML_BYTES = 3 * 1024 * 1024;
const USER_AGENT = 'draft-helper/0.1 (+https://github.com/Wishmater/draft-helper)';

export type Ggd2lEntityKind = 'players' | 'teams' | 'matches';

export type Ggd2lErrorCode =
	'invalid-input' | 'not-found' | 'timeout' | 'network' | 'upstream-error' | 'invalid-response';

export class Ggd2lError extends Error {
	readonly code: Ggd2lErrorCode;
	readonly status?: number;

	constructor(code: Ggd2lErrorCode, message: string, options: { status?: number } = {}) {
		super(message);
		this.name = 'Ggd2lError';
		this.code = code;
		this.status = options.status;
	}
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface Ggd2lClientOptions {
	fetch?: FetchLike;
	origin?: string;
	timeoutMs?: number;
	maxConcurrent?: number;
}

export class Ggd2lClient {
	private readonly fetchImpl: FetchLike;
	private readonly origin: string;
	private readonly timeoutMs: number;
	private readonly semaphore: Semaphore;

	constructor(options: Ggd2lClientOptions = {}) {
		this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
		this.origin = (options.origin ?? GGD2L_ORIGIN).replace(/\/+$/, '');
		this.timeoutMs = positiveInteger(options.timeoutMs) ?? DEFAULT_TIMEOUT_MS;
		this.semaphore = new Semaphore(
			positiveInteger(options.maxConcurrent) ?? DEFAULT_MAX_CONCURRENT
		);
	}

	async getPage(kind: Ggd2lEntityKind, id: string): Promise<string> {
		assertEntityId(id);
		const url = `${this.origin}/${kind}/${encodeURIComponent(id)}`;
		return this.request(url, kind, id);
	}

	private async request(url: string, kind: Ggd2lEntityKind, id: string): Promise<string> {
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
				response = await this.fetchImpl(url, {
					headers: {
						accept: 'text/html,application/xhtml+xml',
						'user-agent': USER_AGENT
					},
					redirect: 'follow',
					signal: controller.signal
				});
				body = await response.text();
			} catch {
				if (timedOut) {
					throw new Ggd2lError('timeout', `GGD2L request timed out after ${this.timeoutMs}ms.`);
				}

				throw new Ggd2lError('network', 'GGD2L request failed before a response.');
			}

			if (!response.ok) throw httpError(response);

			const finalUrl = new URL(response.url || url);
			if (
				finalUrl.origin !== this.origin ||
				!new RegExp(`^/${kind}/${escapeRegExp(id)}/?$`).test(finalUrl.pathname)
			) {
				throw new Ggd2lError(
					'invalid-response',
					'GGD2L redirected outside the requested public entity page.'
				);
			}

			const contentType = response.headers.get('content-type') ?? '';
			if (contentType && !/html/i.test(contentType)) {
				throw new Ggd2lError('invalid-response', 'GGD2L did not return an HTML page.');
			}

			if (body.length > MAX_HTML_BYTES) {
				throw new Ggd2lError('invalid-response', 'GGD2L returned an unexpectedly large page.');
			}

			if (body.trim() === '') {
				throw new Ggd2lError('invalid-response', 'GGD2L returned an empty page.');
			}

			return body;
		} finally {
			clearTimeout(timer);
			release();
		}
	}
}

function httpError(response: Response): Ggd2lError {
	if (response.status === 404) {
		return new Ggd2lError('not-found', 'GGD2L profile page was not found.', {
			status: response.status
		});
	}

	if (response.status === 429) {
		return new Ggd2lError('upstream-error', 'GGD2L rate limit was reached.', {
			status: response.status
		});
	}

	return new Ggd2lError('upstream-error', `GGD2L responded with HTTP ${response.status}.`, {
		status: response.status
	});
}

export function assertEntityId(id: string): void {
	if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
		throw new Ggd2lError('invalid-input', 'GGD2L entity id is not valid.');
	}
}

function positiveInteger(value: unknown): number | undefined {
	return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
