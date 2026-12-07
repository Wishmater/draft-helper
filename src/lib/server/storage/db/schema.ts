/**
 * Shared server-side provider cache and durable league history.
 *
 * Public player, match, and hero-constant payloads are shared by every user, so
 * they live in one Neon Postgres table instead of per-browser storage. The
 * payload is always the last validated upstream shape for the cache key; stale
 * rows are kept after `expiresAt` so a rate-limited or unavailable provider can
 * still serve them with an explicit timestamp.
 *
 * League history is application data, not a cache. Contexts and source
 * identities are unique so re-importing a match, series, team, or player is
 * idempotent and one competition cannot overwrite another.
 */

import {
	boolean,
	index,
	integer,
	jsonb,
	pgTable,
	serial,
	text,
	timestamp,
	uniqueIndex
} from 'drizzle-orm/pg-core';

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

const timestampColumn = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/**
 * Shared per-client allowance for the report-evidence endpoint.
 *
 * Only a salted/hashed client key is stored, never a raw IP. The rolling window
 * tracks request count and distinct OpenDota account ids so repeating the same
 * report is cheap while discovering many new accounts is bounded across
 * serverless instances. Rows are ordinary PostgreSQL data, not provider cache.
 */
export const reportEvidenceUsage = pgTable(
	'report_evidence_usage',
	{
		clientKey: text('client_key').primaryKey(),
		windowStart: timestampColumn('window_start').notNull(),
		requestCount: integer('request_count').notNull(),
		accountIds: jsonb('account_ids').$type<number[]>().notNull(),
		updatedAt: timestampColumn('updated_at').notNull()
	},
	(table) => [index('report_evidence_usage_window_idx').on(table.windowStart)]
);

export type ReportEvidenceUsageRow = typeof reportEvidenceUsage.$inferSelect;

/** One provider league/season identity. GGD2L exposes a season id today. */
export const leagueContexts = pgTable(
	'league_contexts',
	{
		id: serial('id').primaryKey(),
		source: text('source').notNull(),
		sourceId: text('source_id').notNull(),
		name: text('name'),
		url: text('url'),
		importedAt: timestampColumn('imported_at').notNull(),
		updatedAt: timestampColumn('updated_at').notNull()
	},
	(table) => [uniqueIndex('league_contexts_source_idx').on(table.source, table.sourceId)]
);

/** A team identity within one competition context. */
export const leagueTeams = pgTable(
	'league_teams',
	{
		id: serial('id').primaryKey(),
		contextId: integer('context_id')
			.notNull()
			.references(() => leagueContexts.id, { onDelete: 'cascade' }),
		source: text('source').notNull(),
		sourceId: text('source_id').notNull(),
		name: text('name'),
		url: text('url'),
		importedAt: timestampColumn('imported_at').notNull(),
		updatedAt: timestampColumn('updated_at').notNull()
	},
	(table) => [
		uniqueIndex('league_teams_source_idx').on(table.contextId, table.source, table.sourceId),
		index('league_teams_context_idx').on(table.contextId)
	]
);

/** One global player identity, normally anchored by a public OpenDota id. */
export const leaguePlayers = pgTable(
	'league_players',
	{
		id: serial('id').primaryKey(),
		ggd2lPlayerId: text('ggd2l_player_id'),
		openDotaAccountId: integer('open_dota_account_id'),
		displayName: text('display_name'),
		importedAt: timestampColumn('imported_at').notNull(),
		updatedAt: timestampColumn('updated_at').notNull()
	},
	(table) => [
		uniqueIndex('league_players_ggd2l_idx').on(table.ggd2lPlayerId),
		uniqueIndex('league_players_open_dota_idx').on(table.openDotaAccountId)
	]
);

/** One public GGD2L series page. Games are league_matches rows. */
export const leagueSeries = pgTable(
	'league_series',
	{
		id: serial('id').primaryKey(),
		contextId: integer('context_id')
			.notNull()
			.references(() => leagueContexts.id, { onDelete: 'cascade' }),
		source: text('source').notNull(),
		sourceId: text('source_id').notNull(),
		url: text('url'),
		label: text('label'),
		status: text('status'),
		scheduledAt: timestampColumn('scheduled_at'),
		warnings: jsonb('warnings').$type<string[]>().notNull(),
		importedAt: timestampColumn('imported_at').notNull(),
		updatedAt: timestampColumn('updated_at').notNull()
	},
	(table) => [
		uniqueIndex('league_series_source_idx').on(table.contextId, table.source, table.sourceId),
		index('league_series_context_idx').on(table.contextId),
		index('league_series_scheduled_idx').on(table.scheduledAt)
	]
);

/** Series/team association, independent of any single game's side. */
export const leagueSeriesTeams = pgTable(
	'league_series_teams',
	{
		id: serial('id').primaryKey(),
		seriesId: integer('series_id')
			.notNull()
			.references(() => leagueSeries.id, { onDelete: 'cascade' }),
		teamId: integer('team_id')
			.notNull()
			.references(() => leagueTeams.id, { onDelete: 'cascade' })
	},
	(table) => [
		uniqueIndex('league_series_teams_pair_idx').on(table.seriesId, table.teamId),
		index('league_series_teams_series_idx').on(table.seriesId)
	]
);

/** One completed public OpenDota game inside a GGD2L series. */
export const leagueMatches = pgTable(
	'league_matches',
	{
		id: serial('id').primaryKey(),
		contextId: integer('context_id')
			.notNull()
			.references(() => leagueContexts.id, { onDelete: 'cascade' }),
		seriesId: integer('series_id').references(() => leagueSeries.id, { onDelete: 'set null' }),
		source: text('source').notNull(),
		sourceId: text('source_id').notNull(),
		url: text('url'),
		startTime: timestampColumn('start_time'),
		durationSeconds: integer('duration_seconds'),
		radiantWin: boolean('radiant_win').notNull(),
		radiantScore: integer('radiant_score'),
		direScore: integer('dire_score'),
		radiantTeamId: integer('radiant_team_id').references(() => leagueTeams.id, {
			onDelete: 'set null'
		}),
		direTeamId: integer('dire_team_id').references(() => leagueTeams.id, { onDelete: 'set null' }),
		openDotaRadiantTeamId: integer('open_dota_radiant_team_id'),
		openDotaDireTeamId: integer('open_dota_dire_team_id'),
		radiantTeamName: text('radiant_team_name'),
		direTeamName: text('dire_team_name'),
		leagueId: integer('league_id'),
		warnings: jsonb('warnings').$type<string[]>().notNull(),
		/**
		 * False while a save is in progress or after a child write failure.
		 * Queries expose this so an interrupted match is never treated as a
		 * complete sample, and the next sync re-fetches it.
		 */
		childrenComplete: boolean('children_complete').notNull().default(false),
		importedAt: timestampColumn('imported_at').notNull(),
		updatedAt: timestampColumn('updated_at').notNull()
	},
	(table) => [
		uniqueIndex('league_matches_source_idx').on(table.contextId, table.source, table.sourceId),
		index('league_matches_context_start_idx').on(table.contextId, table.startTime),
		index('league_matches_series_idx').on(table.seriesId),
		index('league_matches_radiant_team_idx').on(table.radiantTeamId),
		index('league_matches_dire_team_idx').on(table.direTeamId)
	]
);

/** One participant and hero in a league game. */
export const leagueMatchPlayers = pgTable(
	'league_match_players',
	{
		id: serial('id').primaryKey(),
		matchId: integer('match_id')
			.notNull()
			.references(() => leagueMatches.id, { onDelete: 'cascade' }),
		playerId: integer('player_id').references(() => leaguePlayers.id, {
			onDelete: 'set null'
		}),
		openDotaAccountId: integer('open_dota_account_id'),
		playerName: text('player_name'),
		playerSlot: integer('player_slot').notNull(),
		teamId: integer('team_id').references(() => leagueTeams.id, { onDelete: 'set null' }),
		side: text('side').$type<'radiant' | 'dire'>().notNull(),
		heroId: integer('hero_id').notNull(),
		laneRole: integer('lane_role'),
		position: integer('position'),
		isWin: boolean('is_win').notNull(),
		importedAt: timestampColumn('imported_at').notNull(),
		updatedAt: timestampColumn('updated_at').notNull()
	},
	(table) => [
		uniqueIndex('league_match_players_slot_idx').on(table.matchId, table.playerSlot),
		index('league_match_players_player_idx').on(table.playerId),
		index('league_match_players_account_idx').on(table.openDotaAccountId),
		index('league_match_players_match_idx').on(table.matchId)
	]
);

/** One ordered pick/ban action in a league game. */
export const leagueDraftActions = pgTable(
	'league_draft_actions',
	{
		id: serial('id').primaryKey(),
		matchId: integer('match_id')
			.notNull()
			.references(() => leagueMatches.id, { onDelete: 'cascade' }),
		actionOrder: integer('action_order').notNull(),
		isPick: boolean('is_pick').notNull(),
		heroId: integer('hero_id').notNull(),
		side: text('side').$type<'radiant' | 'dire'>().notNull(),
		teamId: integer('team_id').references(() => leagueTeams.id, { onDelete: 'set null' }),
		importedAt: timestampColumn('imported_at').notNull(),
		updatedAt: timestampColumn('updated_at').notNull()
	},
	(table) => [
		uniqueIndex('league_draft_actions_order_idx').on(table.matchId, table.actionOrder),
		index('league_draft_actions_match_idx').on(table.matchId)
	]
);

export type LeagueContextRow = typeof leagueContexts.$inferSelect;
export type LeagueTeamRow = typeof leagueTeams.$inferSelect;
export type LeaguePlayerRow = typeof leaguePlayers.$inferSelect;
export type LeagueSeriesRow = typeof leagueSeries.$inferSelect;
export type LeagueMatchRow = typeof leagueMatches.$inferSelect;
export type LeagueMatchPlayerRow = typeof leagueMatchPlayers.$inferSelect;
export type LeagueDraftActionRow = typeof leagueDraftActions.$inferSelect;
