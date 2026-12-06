/**
 * Pure selectors for the corrected workspace model.
 *
 * The UI and report ask the same questions about the active matchup, so these
 * lookups live in one place instead of duplicating team/membership filters.
 */

import type {
	CompetitionContext,
	TeamMembership,
	Workspace,
	WorkspaceMatchup,
	WorkspacePlayer,
	WorkspaceSide,
	WorkspaceTeam
} from '../domain/workspace';

export interface RosterEntry {
	player: WorkspacePlayer;
	membership: TeamMembership;
}

export function activeMatchup(workspace: Workspace): WorkspaceMatchup | undefined {
	if (!workspace.activeMatchupId) return undefined;
	return workspace.matchups.find((matchup) => matchup.id === workspace.activeMatchupId);
}

export function matchupById(workspace: Workspace, id: string): WorkspaceMatchup | undefined {
	return workspace.matchups.find((matchup) => matchup.id === id);
}

export function contextForMatchup(
	workspace: Workspace,
	matchup: WorkspaceMatchup | undefined
): CompetitionContext | undefined {
	if (!matchup?.contextId) return undefined;
	return workspace.contexts.find((context) => context.id === matchup.contextId);
}

export function teamById(workspace: Workspace, id: string | undefined): WorkspaceTeam | undefined {
	if (!id) return undefined;
	return workspace.teams.find((team) => team.id === id);
}

export function ourTeam(workspace: Workspace): WorkspaceTeam | undefined {
	return teamById(workspace, activeMatchup(workspace)?.ourTeamId);
}

export function opponentTeam(workspace: Workspace): WorkspaceTeam | undefined {
	return teamById(workspace, activeMatchup(workspace)?.opponentTeamId);
}

export function teamIdForSide(workspace: Workspace, side: WorkspaceSide): string | undefined {
	const matchup = activeMatchup(workspace);
	return side === 'us' ? matchup?.ourTeamId : matchup?.opponentTeamId;
}

export function rosterForSide(workspace: Workspace, side: WorkspaceSide): RosterEntry[] {
	const matchup = activeMatchup(workspace);
	const teamId = teamIdForSide(workspace, side);
	if (!matchup?.contextId || !teamId) return [];

	const entries: RosterEntry[] = [];
	const seenPlayers = new Set<string>();

	for (const membership of workspace.memberships) {
		if (
			membership.contextId !== matchup.contextId ||
			membership.teamId !== teamId ||
			seenPlayers.has(membership.playerId)
		) {
			continue;
		}

		const player = workspace.players.find((candidate) => candidate.id === membership.playerId);
		if (!player) continue;

		seenPlayers.add(player.id);
		entries.push({ player, membership });
	}

	return entries
		.map((entry, index) => ({ entry, index }))
		.sort(
			(a, b) =>
				(a.entry.membership.position ?? 6) - (b.entry.membership.position ?? 6) || a.index - b.index
		)
		.map(({ entry }) => entry);
}

export function membershipForPlayerTeam(
	workspace: Workspace,
	playerId: string,
	teamId: string,
	contextId: string
): TeamMembership | undefined {
	return workspace.memberships.find(
		(membership) =>
			membership.playerId === playerId &&
			membership.teamId === teamId &&
			membership.contextId === contextId
	);
}

export function matchupLabel(workspace: Workspace, matchup: WorkspaceMatchup): string {
	const context = contextForMatchup(workspace, matchup);
	const us = teamById(workspace, matchup.ourTeamId)?.name ?? 'Our team';
	const them = teamById(workspace, matchup.opponentTeamId)?.name ?? 'Opponent';
	const contextName = context?.name ? `${context.name} · ` : '';
	const seriesName = matchup.nextSeries?.label ? `${matchup.nextSeries.label} · ` : '';
	return `${contextName}${seriesName}${us} vs ${them}`;
}
