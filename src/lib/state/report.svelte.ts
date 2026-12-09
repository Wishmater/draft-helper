/**
 * Shared report state for the tabbed section pages.
 *
 * The layout owns one workspace store and one evidence snapshot so navigating
 * between tabs cannot reload the workspace or spend provider quota again for an
 * unchanged request. Manual edits stay in the browser store; evidence remains a
 * disposable supplement.
 */

import { getContext, setContext } from 'svelte';
import type { DraftPosition } from '../domain/workspace';
import type { EvidenceRequest, ReportEvidence } from '../recommendations/evidence';
import { buildManualReport } from '../recommendations/report';
import { activeMatchup, rosterForSide, teamById } from '../workspace/view';
import { WorkspaceStore } from './workspace.svelte';

export type EvidenceState = 'idle' | 'loading' | 'ready' | 'error';

export class ReportState {
	readonly store = new WorkspaceStore();

	evidence = $state<ReportEvidence>();
	evidenceState = $state<EvidenceState>('idle');
	evidenceError = $state('');
	lastRequestedKey = '';
	requestId = 0;

	manualReport = $derived(buildManualReport(this.store.workspace, this.evidence));
	plannedHeroCount = $derived(
		this.manualReport.plannedPicks.reduce((total, pool) => total + pool.heroes.length, 0)
	);
	protectCount = $derived(
		this.manualReport.protectGroups.reduce((total, group) => total + group.counters.length, 0)
	);
	protectEnemyIds = $derived(
		this.manualReport.protectGroups.flatMap((group) =>
			group.counters.map((counter) => counter.enemyHeroId)
		)
	);
	dangerManualCount = $derived(
		this.manualReport.dangerBans.filter((ban) => ban.source === 'manual').length
	);
	dangerDataCount = $derived(
		this.manualReport.dangerBans.filter((ban) => ban.source === 'data').length
	);
	ourTeamName = $derived(this.store.ourTeam?.name || 'Our team');
	opponentTeamName = $derived(this.store.opponentTeam?.name || 'Opponent');
	activeSeries = $derived(this.store.activeMatchup?.nextSeries);
	contextLabel = $derived(this.store.activeContext?.name || 'Manual');
	updatedLabel = $derived(formatTimestamp(this.store.workspace.updatedAt));

	/** Called from the layout effect; refetches only when the request key changes. */
	syncEvidence(): void {
		if (!this.store.ready) return;

		const request = this.buildEvidenceRequest();
		if (!request) {
			// Invalidate any request that is still in flight so a late response
			// cannot repopulate evidence for a matchup that is no longer active.
			this.requestId += 1;
			if (this.evidence) {
				this.evidence = undefined;
				this.evidenceState = 'idle';
				this.evidenceError = '';
			}
			this.lastRequestedKey = '';
			return;
		}

		const key = JSON.stringify(request);
		if (key === this.lastRequestedKey) return;
		this.lastRequestedKey = key;
		void this.refreshEvidence(request);
	}

	buildEvidenceRequest(): EvidenceRequest | undefined {
		const matchup = activeMatchup(this.store.workspace);
		const context = this.store.activeContext;
		const own = this.store.ourTeam;
		const opponent = this.store.opponentTeam;
		if (!matchup || !context?.sourceId || !opponent?.sourceId) return undefined;

		const entries: Array<{
			playerId: string;
			side: 'us' | 'opponent';
			name: string;
			position?: DraftPosition;
			teamSourceId?: string;
			openDotaAccountId: number;
		}> = [];

		for (const side of ['us', 'opponent'] as const) {
			for (const { player, membership } of rosterForSide(this.store.workspace, side)) {
				if (!player.openDotaAccountId) continue;
				const teamSourceId = teamById(this.store.workspace, membership.teamId)?.sourceId;
				entries.push({
					playerId: player.id,
					side,
					name: player.name,
					...(membership.position !== undefined ? { position: membership.position } : {}),
					...(teamSourceId ? { teamSourceId } : {}),
					openDotaAccountId: player.openDotaAccountId
				});
			}
		}

		if (entries.length === 0) return undefined;

		const manualReport = buildManualReport(this.store.workspace);
		const plannedHeroIds = manualReport.plannedPicks
			.flatMap((pool) => pool.heroes.map((hero) => hero.heroId))
			.filter((heroId, index, all) => all.indexOf(heroId) === index)
			.sort((a, b) => a - b);

		return {
			contextSourceId: context.sourceId,
			...(context.name ? { contextName: context.name } : {}),
			...(own?.sourceId ? { ownTeamSourceId: own.sourceId } : {}),
			opponentTeamSourceId: opponent.sourceId,
			...(opponent.name ? { opponentTeamName: opponent.name } : {}),
			...(plannedHeroIds.length > 0 ? { plannedHeroIds } : {}),
			players: entries
		};
	}

	async refreshEvidence(request = this.buildEvidenceRequest()): Promise<void> {
		if (!request) return;
		const requestId = ++this.requestId;
		this.lastRequestedKey = JSON.stringify(request);
		this.evidenceState = 'loading';
		this.evidenceError = '';

		try {
			const response = await fetch('/api/report/evidence', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(request)
			});
			const payload: unknown = await response.json();
			if (requestId !== this.requestId) return;
			if (!response.ok) {
				const message =
					typeof payload === 'object' && payload !== null && 'error' in payload
						? String(payload.error)
						: 'League and pub evidence could not be loaded.';
				throw new Error(message);
			}

			this.evidence = payload as ReportEvidence;
			this.evidenceState = 'ready';
		} catch (caught) {
			if (requestId !== this.requestId) return;
			this.evidenceError =
				caught instanceof Error ? caught.message : 'League and pub evidence could not be loaded.';
			this.evidenceState = 'error';
		}
	}

	formatTimestamp(value: string): string {
		return formatTimestamp(value);
	}
}

function formatTimestamp(value: string): string {
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return 'just now';
	return new Intl.DateTimeFormat(undefined, {
		dateStyle: 'medium',
		timeStyle: 'short'
	}).format(date);
}

const REPORT_STATE_KEY = Symbol('report-state');

export function setReportState(state: ReportState): void {
	setContext(REPORT_STATE_KEY, state);
}

export function getReportState(): ReportState {
	const state = getContext<ReportState | undefined>(REPORT_STATE_KEY);
	if (!state) {
		throw new Error('Report state is unavailable outside the report layout.');
	}
	return state;
}
