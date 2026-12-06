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
	PickPreference,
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
			if (player.conflict) {
				warnings.push(player.conflict);
				continue;
			}
			if (!player.player) continue;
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
	player?: WorkspacePlayer;
	created: boolean;
	changed: boolean;
	warning?: string;
	conflict?: string;
} {
	const matches = workspace.players.filter(
		(player) =>
			player.ggd2lPlayerId === imported.sourceId ||
			(imported.openDotaAccountId !== undefined &&
				player.openDotaAccountId === imported.openDotaAccountId)
	);
	const byGgd2l = matches.find((player) => player.ggd2lPlayerId === imported.sourceId);
	const byOpenDota = matches.find(
		(player) =>
			imported.openDotaAccountId !== undefined &&
			player.openDotaAccountId === imported.openDotaAccountId
	);
	let existing = byGgd2l ?? byOpenDota;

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
	const duplicates = matches.filter((player) => player.id !== existing?.id);
	if (duplicates.length > 0) {
		const conflicting = duplicates.find((duplicate) => namesDiffer(existing?.name, duplicate.name));
		if (conflicting) {
			return {
				workspace,
				created: false,
				changed: false,
				conflict: `Conflicting names for the linked GGD2L/OpenDota identity: "${existing.name}" and "${conflicting.name}". That player's identity was left unchanged; rename or link it manually before re-importing.`
			};
		}

		const reconciled = reconcileDuplicatePlayers(workspace, existing, duplicates);
		workspace = reconciled.workspace;
		existing = reconciled.player;
		warning = `Merged ${duplicates.length + 1} global identities for ${reconciled.player.name} by GGD2L/OpenDota source id; manual notes, memberships, and per-position pools were combined.`;
	}

	if (
		imported.openDotaAccountId !== undefined &&
		existing.openDotaAccountId !== undefined &&
		existing.openDotaAccountId !== imported.openDotaAccountId
	) {
		warning ??= `Kept ${existing.name}'s existing OpenDota id instead of replacing it with ${imported.openDotaAccountId}.`;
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
		duplicates.length > 0 ||
		player.name !== existing.name ||
		player.ggd2lPlayerId !== existing.ggd2lPlayerId ||
		player.openDotaAccountId !== existing.openDotaAccountId;

	return {
		workspace: changed
			? {
					...workspace,
					players: workspace.players.map((candidate) =>
						candidate.id === existing?.id ? player : candidate
					)
				}
			: workspace,
		player,
		created: false,
		changed,
		...(warning ? { warning } : {})
	};
}

function namesDiffer(a: string | undefined, b: string | undefined): boolean {
	const left = a?.trim();
	const right = b?.trim();
	return Boolean(left && right && left !== right);
}

/**
 * A GGD2L id and an OpenDota id can separately match two local identities when
 * an earlier import saw only one source id. Keep the GGD2L-matched record as the
 * canonical identity, then move every membership and preference onto it without
 * dropping manual positions, notes, exclusions, or per-position pools.
 */
function reconcileDuplicatePlayers(
	workspace: Workspace,
	canonical: WorkspacePlayer,
	duplicates: readonly WorkspacePlayer[]
): { workspace: Workspace; player: WorkspacePlayer } {
	const duplicateIds = new Set(duplicates.map((player) => player.id));
	let note = canonical.note;

	for (const duplicate of duplicates) {
		if (duplicate.note && duplicate.note !== note) {
			note = note ? `${note}\n\n${duplicate.note}` : duplicate.note;
		}
	}

	const duplicateGgd2lId = duplicates.find((candidate) => candidate.ggd2lPlayerId)?.ggd2lPlayerId;
	const duplicateOpenDotaId = duplicates.find(
		(candidate) => candidate.openDotaAccountId !== undefined
	)?.openDotaAccountId;
	const player: WorkspacePlayer = {
		...canonical,
		...(canonical.ggd2lPlayerId
			? { ggd2lPlayerId: canonical.ggd2lPlayerId }
			: duplicateGgd2lId
				? { ggd2lPlayerId: duplicateGgd2lId }
				: {}),
		...(canonical.openDotaAccountId !== undefined
			? { openDotaAccountId: canonical.openDotaAccountId }
			: duplicateOpenDotaId !== undefined
				? { openDotaAccountId: duplicateOpenDotaId }
				: {}),
		...(note ? { note } : {})
	};

	const players = workspace.players
		.filter((candidate) => !duplicateIds.has(candidate.id))
		.map((candidate) => (candidate.id === canonical.id ? player : candidate));

	const memberships = workspace.memberships.filter(
		(membership) => !duplicateIds.has(membership.playerId)
	);
	for (const duplicate of duplicates) {
		for (const membership of workspace.memberships.filter(
			(candidate) => candidate.playerId === duplicate.id
		)) {
			const targetIndex = memberships.findIndex(
				(candidate) =>
					candidate.playerId === canonical.id &&
					candidate.contextId === membership.contextId &&
					candidate.teamId === membership.teamId
			);
			if (targetIndex >= 0) {
				const target = memberships[targetIndex];
				if (target) memberships[targetIndex] = mergeMembership(target, membership);
			} else {
				memberships.push({ ...membership, playerId: canonical.id });
			}
		}
	}

	const preferences = workspace.preferences.filter(
		(preference) => !duplicateIds.has(preference.playerId)
	);
	for (const duplicate of duplicates) {
		for (const preference of workspace.preferences.filter(
			(candidate) => candidate.playerId === duplicate.id
		)) {
			const targetIndex = preferences.findIndex(
				(candidate) =>
					candidate.playerId === canonical.id &&
					candidate.position === preference.position &&
					candidate.heroId === preference.heroId
			);
			if (targetIndex >= 0) {
				const target = preferences[targetIndex];
				if (target) {
					preferences[targetIndex] = mergePreference(target, preference);
				}
			} else {
				preferences.push({ ...preference, playerId: canonical.id });
			}
		}
	}

	return {
		workspace: { ...workspace, players, memberships, preferences },
		player
	};
}

function mergeMembership(a: TeamMembership, b: TeamMembership): TeamMembership {
	const preferB = a.source !== 'manual' && b.source === 'manual';
	const position = preferB ? (b.position ?? a.position) : (a.position ?? b.position);
	const membership: TeamMembership = {
		...a,
		playerId: a.playerId,
		source: a.source === 'manual' || b.source === 'manual' ? 'manual' : 'ggd2l',
		...((a.importedAt ?? b.importedAt) ? { importedAt: a.importedAt ?? b.importedAt } : {})
	};
	if (position !== undefined) membership.position = position;
	else delete membership.position;
	return membership;
}

function mergePreference(a: PickPreference, b: PickPreference): PickPreference {
	const chosen = a.source !== 'manual' && b.source === 'manual' ? b : a;
	const other = chosen === a ? b : a;
	const note = combineNotes(chosen.note, other.note);
	const preference: PickPreference = {
		...chosen,
		playerId: a.playerId,
		...(note ? { note } : {})
	};
	if (a.excluded === true || b.excluded === true) preference.excluded = true;
	else delete preference.excluded;
	return preference;
}

function combineNotes(a: string | undefined, b: string | undefined): string | undefined {
	const notes = [a?.trim(), b?.trim()].filter(
		(note, index, all): note is string => Boolean(note) && all.indexOf(note) === index
	);
	return notes.length > 0 ? notes.join(' · ') : undefined;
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
	const candidates = workspace.matchups.filter((matchup) => matchup.contextId === contextId);
	const seriesId = result.nextSeries?.id;

	let existing = seriesId
		? candidates.find(
				(matchup) =>
					matchup.nextSeries?.id === seriesId &&
					compatibleSeriesMatchup(matchup, ourTeamId, opponentTeamId, workspace)
			)
		: undefined;
	existing ??= candidates.find(
		(matchup) => !matchup.nextSeries?.id && matchup.ourTeamId === ourTeamId
	);
	if (!existing && !seriesId) {
		existing = candidates.find((matchup) => hasTeamPair(matchup, ourTeamId, opponentTeamId));
	}

	const manualOpponent =
		existing?.opponentTeamId !== undefined &&
		opponentTeamId !== undefined &&
		isManualTeam(workspace, existing.opponentTeamId);
	const nextOpponentId = manualOpponent
		? existing?.opponentTeamId
		: (opponentTeamId ?? existing?.opponentTeamId);
	const nextSeries = mergeNextSeries(existing?.nextSeries, result);

	if (existing) {
		const matchup: WorkspaceMatchup = {
			...existing,
			contextId,
			...(ourTeamId ? { ourTeamId } : {}),
			...(nextOpponentId ? { opponentTeamId: nextOpponentId } : {}),
			...(nextSeries ? { nextSeries } : {}),
			importedAt: now
		};
		return {
			workspace: {
				...workspace,
				matchups: workspace.matchups.map((candidate) =>
					candidate.id === existing?.id ? matchup : candidate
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

function compatibleSeriesMatchup(
	matchup: WorkspaceMatchup,
	ourTeamId: string | undefined,
	opponentTeamId: string | undefined,
	workspace: Workspace
): boolean {
	if (matchup.ourTeamId !== ourTeamId) return false;
	if (!opponentTeamId || !matchup.opponentTeamId) return true;
	if (matchup.opponentTeamId === opponentTeamId) return true;
	return isManualTeam(workspace, matchup.opponentTeamId);
}

function hasTeamPair(
	matchup: WorkspaceMatchup,
	ourTeamId: string | undefined,
	opponentTeamId: string | undefined
): boolean {
	if (!ourTeamId || matchup.ourTeamId !== ourTeamId) return false;
	if (opponentTeamId) return matchup.opponentTeamId === opponentTeamId;
	return matchup.opponentTeamId === undefined;
}

function isManualTeam(workspace: Workspace, teamId: string): boolean {
	const team = workspace.teams.find((candidate) => candidate.id === teamId);
	return team !== undefined && team.sourceId === undefined;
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
