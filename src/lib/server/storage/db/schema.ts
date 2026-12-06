/**
 * Shared server-side provider cache.
 *
 * Public player, match, and hero-constant payloads are shared by every user, so
 * they live in one Neon Postgres table instead of per-browser storage. The
 * payload is always the last validated upstream shape for the cache key; stale
 * rows are kept after `expiresAt` so a rate-limited or unavailable provider can
 * still serve them with an explicit timestamp.
 */

import { index, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/** Bump when the cached payload shape changes; old rows are then ignored. */
export const PROVIDER_CACHE_SCHEMA_VERSION = 1;

export const providerCache = pgTable(
	'provider_cache',
	{
		key: text('key').primaryKey(),
		provider: text('provider').notNull(),
		resource: text('resource').notNull(),
		schemaVersion: integer('schema_version').notNull().default(PROVIDER_CACHE_SCHEMA_VERSION),
		payload: jsonb('payload').notNull(),
		fetchedAt: timestamp('fetched_at', { withTimezone: true, mode: 'date' }).notNull(),
		expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
		updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull()
	},
	(table) => [
		index('provider_cache_provider_resource_idx').on(table.provider, table.resource),
		index('provider_cache_expires_at_idx').on(table.expiresAt)
	]
);

export type ProviderCacheRow = typeof providerCache.$inferSelect;
export type NewProviderCacheRow = typeof providerCache.$inferInsert;
