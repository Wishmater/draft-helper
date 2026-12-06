/** Typed failures from the OpenDota client or provider. */

export type OpenDotaErrorCode =
	| 'invalid-input'
	| 'timeout'
	| 'rate-limited'
	| 'not-found'
	| 'upstream-error'
	| 'invalid-response'
	| 'network';

export interface OpenDotaErrorDetails {
	retryAfterSeconds?: number;
	status?: number;
}

export class OpenDotaError extends Error {
	readonly code: OpenDotaErrorCode;
	readonly retryAfterSeconds?: number;
	readonly status?: number;

	constructor(code: OpenDotaErrorCode, message: string, details: OpenDotaErrorDetails = {}) {
		super(message);
		this.name = 'OpenDotaError';
		this.code = code;
		this.retryAfterSeconds = details.retryAfterSeconds;
		this.status = details.status;
	}
}

export function isOpenDotaError(error: unknown): error is OpenDotaError {
	return error instanceof OpenDotaError;
}
