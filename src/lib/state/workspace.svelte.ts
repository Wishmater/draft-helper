/**
 * Browser workspace state for the manual workflow.
 *
 * The store owns the reactive workspace, loads it once on the client, and saves
 * every accepted edit through the Task 03 localStorage adapter. It never calls
 * a provider: the report is entirely manual until the import tasks land.
 */

import type { Workspace, WorkspaceSide } from '../domain/workspace';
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
	removePlayer,
	removePreference,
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

export type SaveState = 'saved' | 'error' | 'blocked';

export class WorkspaceStore {
	workspace = $state<Workspace>(createEmptyWorkspace());
	ready = $state(false);
	saveState = $state<SaveState>('saved');
	warnings = $state<string[]>([]);
	saveBlocked = $state(false);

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

	addPlayer(side: WorkspaceSide): void {
		this.apply((workspace) => addPlayer(workspace, side));
	}

	updatePlayer(playerId: string, patch: PlayerPatch): void {
		this.apply((workspace) => updatePlayer(workspace, playerId, patch));
	}

	removePlayer(playerId: string): void {
		this.apply((workspace) => removePlayer(workspace, playerId));
	}

	addPreference(playerId: string, hero: HeroChoice): void {
		this.apply((workspace) => addPreference(workspace, playerId, hero));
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
