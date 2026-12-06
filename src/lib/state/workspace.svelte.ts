/**
 * Browser workspace state for the manual workflow.
 *
 * The store owns the reactive workspace, loads it once on the client, and saves
 * every accepted edit through the Task 03 localStorage adapter. Provider calls
 * happen only through the explicit GGD2L import endpoint; a provider failure
 * never touches the local workspace.
 */

import type {
	DraftPosition,
	TeamMembership,
	Workspace,
	WorkspaceSide,
	WorkspaceTeam
} from '../domain/workspace';
import { createEmptyWorkspace } from '../storage/local/workspace';
import { clearWorkspace, loadWorkspace, saveWorkspace } from '../storage/local/storage';
import {
	addCounterOverride,
	addCounterRule,
	addPlayer,
	addPreference,
	currentTimestamp,
	moveCounterRule,
	movePreference,
	removeCounterOverride,
	removeCounterRule,
	removeMembership,
	removePreference,
	selectMatchup,
	setMembershipPosition,
	setPreferenceExcluded,
	setSeriesLabel,
	setTeamName,
	setWorkspaceName,
	updateCounterOverrideNote,
	updateCounterRuleNote,
	updatePlayer,
	updatePreferenceNote,
	type HeroChoice,
	type MoveDirection,
	type PlayerPatch
} from '../workspace/manual-mutations';
import {
	activeMatchup,
	contextForMatchup,
	opponentTeam,
	ourTeam,
	rosterForSide,
	type RosterEntry
} from '../workspace/view';

export type SaveState = 'saved' | 'error' | 'blocked';

export class WorkspaceStore {
	workspace = $state<Workspace>(createEmptyWorkspace());
	ready = $state(false);
	saveState = $state<SaveState>('saved');
	warnings = $state<string[]>([]);
	saveBlocked = $state(false);

	get ourTeam(): WorkspaceTeam | undefined {
		return ourTeam(this.workspace);
	}

	get opponentTeam(): WorkspaceTeam | undefined {
		return opponentTeam(this.workspace);
	}

	get activeMatchup() {
		return activeMatchup(this.workspace);
	}

	get activeContext() {
		return contextForMatchup(this.workspace, this.activeMatchup);
	}

	get ourRoster(): RosterEntry[] {
		return rosterForSide(this.workspace, 'us');
	}

	get opponentRoster(): RosterEntry[] {
		return rosterForSide(this.workspace, 'opponent');
	}

	initialize(): void {
		if (this.ready) return;

		const loaded = loadWorkspace();
		this.warnings = loaded.warnings;

		if (loaded.workspace) {
			this.workspace = loaded.workspace;
			if (loaded.migratedFrom !== undefined) {
				this.saveState = saveWorkspace(this.workspace) ? 'saved' : 'error';
			}
		} else if (loaded.warnings.length > 0) {
			this.saveBlocked = true;
			this.saveState = 'blocked';
			this.warnings = [
				...loaded.warnings,
				'Editing is still available, but changes will not be saved until you start a new workspace.'
			];
		}

		this.ready = true;
	}

	startFresh(): void {
		clearWorkspace();
		this.workspace = createEmptyWorkspace({ name: 'My draft plan' });
		this.warnings = [];
		this.saveBlocked = false;
		this.persist();
	}

	clearWarnings(): void {
		this.warnings = [];
	}

	rosterFor(side: WorkspaceSide): RosterEntry[] {
		return side === 'us' ? this.ourRoster : this.opponentRoster;
	}

	addPlayer(side: WorkspaceSide): void {
		this.apply((workspace) => addPlayer(workspace, side));
	}

	updatePlayer(playerId: string, patch: PlayerPatch): void {
		this.apply((workspace) => updatePlayer(workspace, playerId, patch));
	}

	removeMembership(membershipId: string): void {
		this.apply((workspace) => removeMembership(workspace, membershipId));
	}

	setMembershipPosition(membershipId: string, position: DraftPosition): void {
		this.apply((workspace) => setMembershipPosition(workspace, membershipId, position));
	}

	addPreference(playerId: string, position: DraftPosition, hero: HeroChoice): void {
		this.apply((workspace) => addPreference(workspace, playerId, position, hero));
	}

	setPreferenceExcluded(preferenceId: string, excluded: boolean): void {
		this.apply((workspace) => setPreferenceExcluded(workspace, preferenceId, excluded));
	}

	movePreference(preferenceId: string, direction: MoveDirection): void {
		this.apply((workspace) => movePreference(workspace, preferenceId, direction));
	}

	removePreference(preferenceId: string): void {
		this.apply((workspace) => removePreference(workspace, preferenceId));
	}

	updatePreferenceNote(preferenceId: string, note: string): void {
		this.apply((workspace) => updatePreferenceNote(workspace, preferenceId, note));
	}

	addCounterRule(plannedHero: HeroChoice, enemyHero: HeroChoice): void {
		this.apply((workspace) => addCounterRule(workspace, plannedHero, enemyHero));
	}

	moveCounterRule(ruleId: string, direction: MoveDirection): void {
		this.apply((workspace) => moveCounterRule(workspace, ruleId, direction));
	}

	removeCounterRule(ruleId: string): void {
		this.apply((workspace) => removeCounterRule(workspace, ruleId));
	}

	updateCounterRuleNote(ruleId: string, note: string): void {
		this.apply((workspace) => updateCounterRuleNote(workspace, ruleId, note));
	}

	addCounterOverride(plannedHero: HeroChoice, enemyHero: HeroChoice): void {
		this.apply((workspace) => addCounterOverride(workspace, plannedHero, enemyHero));
	}

	removeCounterOverride(overrideId: string): void {
		this.apply((workspace) => removeCounterOverride(workspace, overrideId));
	}

	updateCounterOverrideNote(overrideId: string, note: string): void {
		this.apply((workspace) => updateCounterOverrideNote(workspace, overrideId, note));
	}

	setWorkspaceName(name: string): void {
		this.apply((workspace) => setWorkspaceName(workspace, name));
	}

	setTeamName(side: WorkspaceSide, name: string): void {
		this.apply((workspace) => setTeamName(workspace, side, name));
	}

	setSeriesLabel(label: string): void {
		this.apply((workspace) => setSeriesLabel(workspace, label));
	}

	selectMatchup(matchupId: string): void {
		this.apply((workspace) => selectMatchup(workspace, matchupId));
	}

	applyImport(next: Workspace): void {
		if (!this.ready || this.saveBlocked) {
			this.workspace = { ...next, updatedAt: currentTimestamp() };
			return;
		}

		this.workspace = { ...next, updatedAt: currentTimestamp() };
		this.persist();
	}

	private apply(mutation: (workspace: Workspace) => Workspace): void {
		const next = mutation(this.workspace);
		if (next === this.workspace) return;

		this.workspace = { ...next, updatedAt: currentTimestamp() };
		this.persist();
	}

	private persist(): void {
		if (!this.ready || this.saveBlocked) return;
		this.saveState = saveWorkspace(this.workspace) ? 'saved' : 'error';
	}
}

export type { TeamMembership };
