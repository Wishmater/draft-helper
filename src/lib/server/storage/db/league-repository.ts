/**
 * Idempotent writes for durable league history.
 *
 * Every write targets a stable provider identity instead of using an
 * auto-increment row id as the source identity. Re-importing a series or match
 * therefore updates its existing rows, while the same source id under another
 * competition context remains a separate record.
 */

import { and, eq, notInArray } from 'drizzle-orm';
import type { ProviderDatabase } from './cache-store';
import {
	leagueContexts,
	leagueDraftActions,
	leagueMatchPlayers,
	leagueMatches,
	leaguePlayers,
	leagueSeries,
	leagueSeriesTeams,
	leagueTeams,
	type LeagueContextRow,
	type LeagueMatchRow,
	type LeaguePlayerRow,
	type LeagueSeriesRow,
	type LeagueTeamRow
} from './schema';

export interface LeagueContextInput {
	source: string;
	sourceId: string;
	name?: string;
	url?: string;
}

export interface LeagueTeamInput {
	contextId: number;
	source: string;
	sourceId: string;
	name?: string;
	url?: string;
}

export interface LeagueSeriesInput {
	contextId: number;
	source: string;
	sourceId: string;
	url?: string;
	label?: string;
	status?: string;
	scheduledAt?: Date;
	warnings: string[];
}

export interface LeagueMatchPlayerInput {
	accountId?: number;
	name?: string;
	playerSlot: number;
	teamId?: number;
	side: 'radiant' | 'dire';
	heroId: number;
	laneRole?: number;
	position?: number;
	isWin: boolean;
}

export interface LeagueDraftActionInput {
	order: number;
	isPick: boolean;
	heroId: number;
	side: 'radiant' | 'dire';
	teamId?: number;
}

export interface LeagueMatchInput {
	contextId: number;
	seriesId?: number;
	source: string;
	sourceId: string;
	url?: string;
	startTime?: Date;
	durationSeconds?: number;
	radiantWin: boolean;
	radiantScore?: number;
	direScore?: number;
	radiantTeamId?: number;
	direTeamId?: number;
	openDotaRadiantTeamId?: number;
	openDotaDireTeamId?: number;
	radiantTeamName?: string;
	direTeamName?: string;
	leagueId?: number;
	warnings: string[];
	players: LeagueMatchPlayerInput[];
	actions: LeagueDraftActionInput[];
}

export interface LeagueSavedRow<T> {
	row: T;
	created: boolean;
}

export interface LeagueMatchSaveResult {
	matchId: number;
	created: boolean;
}

export function createLeagueRepository(db: ProviderDatabase) {
	return {
		findContext(source: string, sourceId: string): Promise<LeagueContextRow | null> {
			return firstOrNull(
				db
					.select()
					.from(leagueContexts)
					.where(and(eq(leagueContexts.source, source), eq(leagueContexts.sourceId, sourceId)))
					.limit(1)
			);
		},

		async upsertContext(
			input: LeagueContextInput,
			now = new Date()
		): Promise<LeagueSavedRow<LeagueContextRow>> {
			const existing = await this.findContext(input.source, input.sourceId);
			const [row] = await db
				.insert(leagueContexts)
				.values({
					source: input.source,
					sourceId: input.sourceId,
					name: input.name,
					url: input.url,
					importedAt: now,
					updatedAt: now
				})
				.onConflictDoUpdate({
					target: [leagueContexts.source, leagueContexts.sourceId],
					set: {
						...(input.name !== undefined ? { name: input.name } : {}),
						...(input.url !== undefined ? { url: input.url } : {}),
						importedAt: now,
						updatedAt: now
					}
				})
				.returning();

			if (!row) throw new Error('League context upsert returned no row.');
			return { row, created: !existing };
		},

		async findTeam(
			contextId: number,
			source: string,
			sourceId: string
		): Promise<LeagueTeamRow | null> {
			return firstOrNull(
				db
					.select()
					.from(leagueTeams)
					.where(
						and(
							eq(leagueTeams.contextId, contextId),
							eq(leagueTeams.source, source),
							eq(leagueTeams.sourceId, sourceId)
						)
					)
					.limit(1)
			);
		},

		async upsertTeam(
			input: LeagueTeamInput,
			now = new Date()
		): Promise<LeagueSavedRow<LeagueTeamRow>> {
			const existing = await this.findTeam(input.contextId, input.source, input.sourceId);
			const [row] = await db
				.insert(leagueTeams)
				.values({
					contextId: input.contextId,
					source: input.source,
					sourceId: input.sourceId,
					name: input.name,
					url: input.url,
					importedAt: now,
					updatedAt: now
				})
				.onConflictDoUpdate({
					target: [leagueTeams.contextId, leagueTeams.source, leagueTeams.sourceId],
					set: {
						...(input.name !== undefined ? { name: input.name } : {}),
						...(input.url !== undefined ? { url: input.url } : {}),
						importedAt: now,
						updatedAt: now
					}
				})
				.returning();

			if (!row) throw new Error('League team upsert returned no row.');
			return { row, created: !existing };
		},

		findSeries(
			contextId: number,
			source: string,
			sourceId: string
		): Promise<LeagueSeriesRow | null> {
			return firstOrNull(
				db
					.select()
					.from(leagueSeries)
					.where(
						and(
							eq(leagueSeries.contextId, contextId),
							eq(leagueSeries.source, source),
							eq(leagueSeries.sourceId, sourceId)
						)
					)
					.limit(1)
			);
		},

		async upsertSeries(
			input: LeagueSeriesInput,
			now = new Date()
		): Promise<LeagueSavedRow<LeagueSeriesRow>> {
			const existing = await this.findSeries(input.contextId, input.source, input.sourceId);
			const [row] = await db
				.insert(leagueSeries)
				.values({
					contextId: input.contextId,
					source: input.source,
					sourceId: input.sourceId,
					url: input.url,
					label: input.label,
					status: input.status,
					scheduledAt: input.scheduledAt,
					warnings: input.warnings,
					importedAt: now,
					updatedAt: now
				})
				.onConflictDoUpdate({
					target: [leagueSeries.contextId, leagueSeries.source, leagueSeries.sourceId],
					set: {
						...(input.url !== undefined ? { url: input.url } : {}),
						...(input.label !== undefined ? { label: input.label } : {}),
						...(input.status !== undefined ? { status: input.status } : {}),
						...(input.scheduledAt !== undefined ? { scheduledAt: input.scheduledAt } : {}),
						warnings: input.warnings,
						importedAt: now,
						updatedAt: now
					}
				})
				.returning();

			if (!row) throw new Error('League series upsert returned no row.');
			return { row, created: !existing };
		},

		async linkSeriesTeam(seriesId: number, teamId: number): Promise<void> {
			await db
				.insert(leagueSeriesTeams)
				.values({ seriesId, teamId })
				.onConflictDoNothing({
					target: [leagueSeriesTeams.seriesId, leagueSeriesTeams.teamId]
				});
		},

		async findMatch(
			contextId: number,
			source: string,
			sourceId: string
		): Promise<LeagueMatchRow | null> {
			return firstOrNull(
				db
					.select()
					.from(leagueMatches)
					.where(
						and(
							eq(leagueMatches.contextId, contextId),
							eq(leagueMatches.source, source),
							eq(leagueMatches.sourceId, sourceId)
						)
					)
					.limit(1)
			);
		},

		async countDraftActions(matchId: number): Promise<number> {
			const rows = await db
				.select({ id: leagueDraftActions.id })
				.from(leagueDraftActions)
				.where(eq(leagueDraftActions.matchId, matchId));
			return rows.length;
		},

		async countMatchPlayers(matchId: number): Promise<number> {
			const rows = await db
				.select({ id: leagueMatchPlayers.id })
				.from(leagueMatchPlayers)
				.where(eq(leagueMatchPlayers.matchId, matchId));
			return rows.length;
		},

		/**
		 * PGlite and the Neon HTTP driver do not share a usable interactive
		 * transaction API, so this writes the parent first with
		 * `childrenComplete = false`, reconciles all child rows, and only then
		 * flips the marker. A failure or an empty participants/actions response
		 * leaves an explicitly incomplete match that the next sync re-fetches
		 * instead of treating it as a complete sample.
		 */
		async saveMatch(input: LeagueMatchInput, now = new Date()): Promise<LeagueMatchSaveResult> {
			const existing = await this.findMatch(input.contextId, input.source, input.sourceId);
			const [match] = await db
				.insert(leagueMatches)
				.values({
					contextId: input.contextId,
					seriesId: input.seriesId,
					source: input.source,
					sourceId: input.sourceId,
					url: input.url,
					startTime: input.startTime,
					durationSeconds: input.durationSeconds,
					radiantWin: input.radiantWin,
					radiantScore: input.radiantScore,
					direScore: input.direScore,
					radiantTeamId: input.radiantTeamId,
					direTeamId: input.direTeamId,
					openDotaRadiantTeamId: input.openDotaRadiantTeamId,
					openDotaDireTeamId: input.openDotaDireTeamId,
					radiantTeamName: input.radiantTeamName,
					direTeamName: input.direTeamName,
					leagueId: input.leagueId,
					warnings: input.warnings,
					childrenComplete: false,
					importedAt: now,
					updatedAt: now
				})
				.onConflictDoUpdate({
					target: [leagueMatches.contextId, leagueMatches.source, leagueMatches.sourceId],
					set: {
						...(input.seriesId !== undefined ? { seriesId: input.seriesId } : {}),
						...(input.url !== undefined ? { url: input.url } : {}),
						...(input.startTime !== undefined ? { startTime: input.startTime } : {}),
						...(input.durationSeconds !== undefined
							? { durationSeconds: input.durationSeconds }
							: {}),
						radiantWin: input.radiantWin,
						...(input.radiantScore !== undefined ? { radiantScore: input.radiantScore } : {}),
						...(input.direScore !== undefined ? { direScore: input.direScore } : {}),
						...(input.radiantTeamId !== undefined ? { radiantTeamId: input.radiantTeamId } : {}),
						...(input.direTeamId !== undefined ? { direTeamId: input.direTeamId } : {}),
						...(input.openDotaRadiantTeamId !== undefined
							? { openDotaRadiantTeamId: input.openDotaRadiantTeamId }
							: {}),
						...(input.openDotaDireTeamId !== undefined
							? { openDotaDireTeamId: input.openDotaDireTeamId }
							: {}),
						...(input.radiantTeamName !== undefined
							? { radiantTeamName: input.radiantTeamName }
							: {}),
						...(input.direTeamName !== undefined ? { direTeamName: input.direTeamName } : {}),
						...(input.leagueId !== undefined ? { leagueId: input.leagueId } : {}),
						warnings: input.warnings,
						childrenComplete: false,
						importedAt: now,
						updatedAt: now
					}
				})
				.returning();

			if (!match) throw new Error('League match upsert returned no row.');

			for (const player of input.players) {
				const globalPlayer = player.accountId
					? await this.upsertPlayerByAccount(player.accountId, player.name, now)
					: undefined;

				await db
					.insert(leagueMatchPlayers)
					.values({
						matchId: match.id,
						playerId: globalPlayer?.id,
						openDotaAccountId: player.accountId,
						playerName: player.name,
						playerSlot: player.playerSlot,
						teamId: player.teamId,
						side: player.side,
						heroId: player.heroId,
						laneRole: player.laneRole,
						position: player.position,
						isWin: player.isWin,
						importedAt: now,
						updatedAt: now
					})
					.onConflictDoUpdate({
						target: [leagueMatchPlayers.matchId, leagueMatchPlayers.playerSlot],
						set: {
							playerId: globalPlayer?.id,
							openDotaAccountId: player.accountId,
							playerName: player.name,
							teamId: player.teamId,
							side: player.side,
							heroId: player.heroId,
							laneRole: player.laneRole,
							position: player.position,
							isWin: player.isWin,
							importedAt: now,
							updatedAt: now
						}
					});
			}

			// A corrected re-import replaces the participant set. An empty set is
			// treated as upstream partial data, so known children are preserved
			// until a later complete sync can reconcile them.
			if (input.players.length > 0) {
				const playerSlots = [...new Set(input.players.map((player) => player.playerSlot))];
				await db
					.delete(leagueMatchPlayers)
					.where(
						and(
							eq(leagueMatchPlayers.matchId, match.id),
							notInArray(leagueMatchPlayers.playerSlot, playerSlots)
						)
					);
			}

			for (const action of input.actions) {
				await db
					.insert(leagueDraftActions)
					.values({
						matchId: match.id,
						actionOrder: action.order,
						isPick: action.isPick,
						heroId: action.heroId,
						side: action.side,
						teamId: action.teamId,
						importedAt: now,
						updatedAt: now
					})
					.onConflictDoUpdate({
						target: [leagueDraftActions.matchId, leagueDraftActions.actionOrder],
						set: {
							isPick: action.isPick,
							heroId: action.heroId,
							side: action.side,
							teamId: action.teamId,
							importedAt: now,
							updatedAt: now
						}
					});
			}

			// Same rule for draft actions: preserve a known set when a partial
			// upstream response omits picks_bans, but mark the match incomplete.
			if (input.actions.length > 0) {
				const actionOrders = [...new Set(input.actions.map((action) => action.order))];
				await db
					.delete(leagueDraftActions)
					.where(
						and(
							eq(leagueDraftActions.matchId, match.id),
							notInArray(leagueDraftActions.actionOrder, actionOrders)
						)
					);
			}

			await db
				.update(leagueMatches)
				.set({
					childrenComplete: input.players.length > 0 && input.actions.length > 0,
					updatedAt: now
				})
				.where(eq(leagueMatches.id, match.id))
				.returning();

			return { matchId: match.id, created: !existing };
		},

		async upsertPlayerByAccount(
			accountId: number,
			displayName?: string,
			now = new Date()
		): Promise<LeaguePlayerRow> {
			const [row] = await db
				.insert(leaguePlayers)
				.values({
					openDotaAccountId: accountId,
					displayName,
					importedAt: now,
					updatedAt: now
				})
				.onConflictDoUpdate({
					target: leaguePlayers.openDotaAccountId,
					set: {
						...(displayName !== undefined ? { displayName } : {}),
						updatedAt: now
					}
				})
				.returning();

			if (!row) throw new Error('League player upsert returned no row.');
			return row;
		}
	};
}

export type LeagueRepository = ReturnType<typeof createLeagueRepository>;

async function firstOrNull<T>(query: PromiseLike<T[]>): Promise<T | null> {
	const rows = await query;
	return rows[0] ?? null;
}
