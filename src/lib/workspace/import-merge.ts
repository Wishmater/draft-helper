/**
 * Non-destructive GGD2L import merge.
 *
 * Global players are matched by source identity, team memberships are upserted
 * only inside their own competition/team context, and manual data is never
 * replaced. A second import for the same context refreshes its roster
 * references without touching another context, manual names, notes,
 * preferences, counters, or overrides.
 */

import type { Ggd2lImportResult, Ggd2lImportPlayer, Ggd2lImportRoster } from '../domain/import';
import type {
	CompetitionContext,
	TeamMembership,
	Workspace,
	WorkspaceMatchup,
	WorkspacePlayer,
	WorkspaceTeam
} from '../domain/workspace';

export interface Ggd2lMergeSummary {
	contextId: string;
	matchupId: string;
	ourTeamId?: string;
	opponentTeamId?: string;
	playersAdded: number;
	playersUpdated: number;
	membershipsAdded: number;
	membershipsUpdated: number;
	warnings: string[];
}

export interface Ggd2lMergeResult {
	workspace: Workspace;
	summary: Ggd2lMergeSummary;
}

export interface Ggd2lMergeOptions {
	now?: Date | string;
}

export function applyGgd2lImport(
	workspace: Workspace,
	result: Ggd2lImportResult,
	options: Ggd2lMergeOptions = {}
): Ggd2lMergeResult {
	const now = toIsoString(options.now);
	const warnings: string[] = [];
	let context = workspace.contexts.find(
		(candidate) => candidate.source === 'ggd2l' && candidate.sourceId === result.context.sourceId
	);

	if (!context) {
		context = {
			id: createId('context'),
			source: 'ggd2l',
			sourceId: result.context.sourceId
		};
		const created = context;
		workspace = { ...workspace, contexts: [...workspace.contexts, created] };
	}

	context = updateContext(context, result, now);
	workspace = {
		...workspace,
		contexts: workspace.contexts.map((candidate) =>
			candidate.id === context.id ? context : candidate
		)
	};

	const ourTeam = result.ourTeam
		? upsertTeam(workspace, result.ourTeam.id, result.ourTeam.name, result.ourTeam.url)
		: undefined;
	workspace = ourTeam?.workspace ?? workspace;

	const opponentTeam = result.opponentTeam
		? upsertTeam(
				workspace,
				result.opponentTeam.id,
				result.opponentTeam.name,
				result.opponentTeam.url
			)
		: undefined;
	workspace = opponentTeam?.workspace ?? workspace;

	let playersAdded = 0;
	let playersUpdated = 0;
	let membershipsAdded = 0;
	let membershipsUpdated = 0;

	const rosters: Array<{ teamId?: string; roster?: Ggd2lImportRoster }> = [
		{ teamId: ourTeam?.team.id, roster: result.ourRoster },
		{ teamId: opponentTeam?.team.id, roster: result.opponentRoster }
	];

	for (const { teamId, roster } of rosters) {
		if (!teamId || !roster) continue;

		for (const imported of roster.players) {
			const player = upsertPlayer(workspace, imported);
			workspace = player.workspace;
			if (player.created) playersAdded += 1;
			else if (player.changed) playersUpdated += 1;
			if (player.warning) warnings.push(player.warning);

			const membership = upsertMembership(
				workspace,
				player.player.id,
				teamId,
				context.id,
				imported,
				now
			);
			workspace = membership.workspace;
			if (membership.created) membershipsAdded += 1;
			else if (membership.changed) membershipsUpdated += 1;
		}
	}

	const matchup = upsertMatchup(
		workspace,
		context.id,
		ourTeam?.team.id,
		opponentTeam?.team.id,
		result,
		now
	);
	workspace = {
		...matchup.workspace,
		activeMatchupId: matchup.matchup.id,
		updatedAt: now
	};

	return {
		workspace,
		summary: {
			contextId: context.id,
			matchupId: matchup.matchup.id,
			ourTeamId: ourTeam?.team.id,
			opponentTeamId: opponentTeam?.team.id,
			playersAdded,
			playersUpdated,
			membershipsAdded,
			membershipsUpdated,
			warnings
		}
	};
}

function updateContext(
	context: CompetitionContext,
	result: Ggd2lImportResult,
	now: string
): CompetitionContext {
	return {
		...context,
		sourceId: result.context.sourceId,
		...(result.context.name ? { name: result.context.name } : {}),
		...(result.context.url ? { url: result.context.url } : {}),
		importedAt: now
	};
}

function upsertTeam(
	workspace: Workspace,
	sourceId: string,
	name: string | undefined,
	url: string | undefined
): { workspace: Workspace; team: WorkspaceTeam } {
	const existing = workspace.teams.find((team) => team.sourceId === sourceId);
	if (existing) {
		const team: WorkspaceTeam = {
			...existing,
			...(name && !existing.name ? { name } : {}),
			...(url ? { url } : {})
		};
		return {
			workspace: {
				...workspace,
				teams: workspace.teams.map((candidate) => (candidate.id === existing.id ? team : candidate))
			},
			team
		};
	}

	const team: WorkspaceTeam = {
		id: createId('team'),
		sourceId,
		...(name ? { name } : {}),
		...(url ? { url } : {})
	};
	return {
		workspace: { ...workspace, teams: [...workspace.teams, team] },
		team
	};
}

function upsertPlayer(
	workspace: Workspace,
	imported: Ggd2lImportPlayer
): {
	workspace: Workspace;
	player: WorkspacePlayer;
	created: boolean;
	changed: boolean;
	warning?: string;
} {
	const byGgd2l = workspace.players.find((player) => player.ggd2lPlayerId === imported.sourceId);
	const byOpenDota =
		imported.openDotaAccountId !== undefined
			? workspace.players.find((player) => player.openDotaAccountId === imported.openDotaAccountId)
			: undefined;
	const existing = byGgd2l ?? byOpenDota;

	if (!existing) {
		const player: WorkspacePlayer = {
			id: createId('player'),
			name: imported.name ?? `GGD2L player ${imported.sourceId}`,
			ggd2lPlayerId: imported.sourceId,
			...(imported.openDotaAccountId !== undefined
				? { openDotaAccountId: imported.openDotaAccountId }
				: {})
		};
		return {
			workspace: { ...workspace, players: [...workspace.players, player] },
			player,
			created: true,
			changed: false
		};
	}

	let warning: string | undefined;
	if (
		byOpenDota &&
		!byGgd2l &&
		existing.ggd2lPlayerId &&
		existing.ggd2lPlayerId !== imported.sourceId
	) {
		warning = `Kept ${existing.name}'s existing GGD2L identity because their OpenDota id matches a different profile.`;
	}
	if (
		byGgd2l &&
		imported.openDotaAccountId !== undefined &&
		existing.openDotaAccountId !== undefined &&
		existing.openDotaAccountId !== imported.openDotaAccountId
	) {
		warning = `Kept ${existing.name}'s existing OpenDota id instead of replacing it with ${imported.openDotaAccountId}.`;
	}

	const player: WorkspacePlayer = {
		...existing,
		...(imported.name && !existing.name ? { name: imported.name } : {}),
		ggd2lPlayerId: existing.ggd2lPlayerId ?? imported.sourceId,
		...(existing.openDotaAccountId === undefined && imported.openDotaAccountId !== undefined
			? { openDotaAccountId: imported.openDotaAccountId }
			: {})
	};
	const changed =
		player.name !== existing.name ||
		player.ggd2lPlayerId !== existing.ggd2lPlayerId ||
		player.openDotaAccountId !== existing.openDotaAccountId;

	return {
		workspace: changed
			? {
					...workspace,
					players: workspace.players.map((candidate) =>
						candidate.id === existing.id ? player : candidate
					)
				}
			: workspace,
		player,
		created: false,
		changed,
		...(warning ? { warning } : {})
	};
}

function upsertMembership(
	workspace: Workspace,
	playerId: string,
	teamId: string,
	contextId: string,
	imported: Ggd2lImportPlayer,
	now: string
): { workspace: Workspace; membership: TeamMembership; created: boolean; changed: boolean } {
	const existing = workspace.memberships.find(
		(membership) =>
			membership.playerId === playerId &&
			membership.teamId === teamId &&
			membership.contextId === contextId
	);

	if (existing) {
		const membership: TeamMembership = {
			...existing,
			...(existing.position === undefined && imported.position !== undefined
				? { position: imported.position }
				: {}),
			importedAt: now
		};
		const changed =
			membership.position !== existing.position || membership.importedAt !== existing.importedAt;
		return {
			workspace: changed
				? {
						...workspace,
						memberships: workspace.memberships.map((candidate) =>
							candidate.id === existing.id ? membership : candidate
						)
					}
				: workspace,
			membership,
			created: false,
			changed
		};
	}

	const membership: TeamMembership = {
		id: createId('membership'),
		playerId,
		teamId,
		contextId,
		...(imported.position !== undefined ? { position: imported.position } : {}),
		source: 'ggd2l',
		importedAt: now
	};
	return {
		workspace: { ...workspace, memberships: [...workspace.memberships, membership] },
		membership,
		created: true,
		changed: false
	};
}

function upsertMatchup(
	workspace: Workspace,
	contextId: string,
	ourTeamId: string | undefined,
	opponentTeamId: string | undefined,
	result: Ggd2lImportResult,
	now: string
): { workspace: Workspace; matchup: WorkspaceMatchup } {
	const existing = workspace.matchups.find((matchup) => matchup.contextId === contextId);
	const nextSeries = mergeNextSeries(existing?.nextSeries, result);

	if (existing) {
		const matchup: WorkspaceMatchup = {
			...existing,
			contextId,
			...(ourTeamId ? { ourTeamId } : {}),
			...(opponentTeamId ? { opponentTeamId } : {}),
			...(nextSeries ? { nextSeries } : {}),
			importedAt: now
		};
		return {
			workspace: {
				...workspace,
				matchups: workspace.matchups.map((candidate) =>
					candidate.id === existing.id ? matchup : candidate
				)
			},
			matchup
		};
	}

	const matchup: WorkspaceMatchup = {
		id: createId('matchup'),
		contextId,
		...(ourTeamId ? { ourTeamId } : {}),
		...(opponentTeamId ? { opponentTeamId } : {}),
		...(nextSeries ? { nextSeries } : {}),
		importedAt: now
	};
	return {
		workspace: { ...workspace, matchups: [...workspace.matchups, matchup] },
		matchup
	};
}

function mergeNextSeries(
	existing: WorkspaceMatchup['nextSeries'],
	result: Ggd2lImportResult
): WorkspaceMatchup['nextSeries'] {
	if (!result.nextSeries) return existing;

	const preserveLabel = existing?.label && (!existing.id || existing.id === result.nextSeries.id);

	return {
		...result.nextSeries,
		// A manually typed or edited label for the same series remains visible.
		...(preserveLabel ? { label: existing?.label } : {})
	};
}

function toIsoString(value: Date | string | undefined): string {
	if (typeof value === 'string') return value;
	return (value ?? new Date()).toISOString();
}

function createId(prefix: string): string {
	const uuid = globalThis.crypto?.randomUUID?.();
	if (uuid) return `${prefix}-${uuid}`;

	return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
