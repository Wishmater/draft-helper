/**
 * Explicit provider-cache backend selection.
 *
 * Local development defaults to a persistent PGlite database, while Vercel
 * defaults to the Neon HTTP driver. `PROVIDER_CACHE_BACKEND` overrides the
 * default; invalid combinations fail loudly instead of silently falling back to
 * a cache that would disappear or be shared unexpectedly.
 */

export type ProviderCacheBackend = 'neon' | 'pglite' | 'memory';

export type ProviderCacheConfig =
	| { backend: 'neon'; databaseUrl: string }
	| { backend: 'pglite'; dataDir: string }
	| { backend: 'memory' };

export const PROVIDER_CACHE_BACKEND_ENV = 'PROVIDER_CACHE_BACKEND';
export const PGLITE_DATA_DIR_ENV = 'PGLITE_DATA_DIR';
export const DATABASE_URL_ENV = 'DATABASE_URL';
export const DEFAULT_PGLITE_DATA_DIR = '.cache/draft-helper/pglite';

export const PROVIDER_CACHE_BACKENDS: readonly ProviderCacheBackend[] = [
	'pglite',
	'neon',
	'memory'
];

export class ProviderStorageConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ProviderStorageConfigError';
	}
}

export function resolveProviderCacheConfig(
	env: NodeJS.ProcessEnv = process.env
): ProviderCacheConfig {
	const requested = parseBackend(env[PROVIDER_CACHE_BACKEND_ENV]);
	const onVercel = Boolean(env.VERCEL);
	const backend = requested ?? (onVercel ? 'neon' : 'pglite');

	if (backend === 'neon') {
		const databaseUrl = env[DATABASE_URL_ENV]?.trim();
		if (!databaseUrl) {
			throw new ProviderStorageConfigError(
				`The Neon provider cache backend requires ${DATABASE_URL_ENV} to be set to a pooled Postgres connection string.`
			);
		}

		return { backend, databaseUrl };
	}

	if (backend === 'pglite') {
		if (onVercel) {
			throw new ProviderStorageConfigError(
				`The PGlite provider cache backend cannot run on Vercel because its local filesystem is not persistent. Set ${PROVIDER_CACHE_BACKEND_ENV}=neon and ${DATABASE_URL_ENV} for deployed environments.`
			);
		}

		return {
			backend,
			dataDir: env[PGLITE_DATA_DIR_ENV]?.trim() || DEFAULT_PGLITE_DATA_DIR
		};
	}

	return { backend: 'memory' };
}

function parseBackend(value: string | undefined): ProviderCacheBackend | undefined {
	if (value === undefined || value.trim() === '') return undefined;

	const normalized = value.trim().toLowerCase();
	if (!PROVIDER_CACHE_BACKENDS.some((backend) => backend === normalized)) {
		throw new ProviderStorageConfigError(
			`${PROVIDER_CACHE_BACKEND_ENV} must be one of: ${PROVIDER_CACHE_BACKENDS.join(', ')}.`
		);
	}

	return normalized as ProviderCacheBackend;
}
