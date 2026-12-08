<script lang="ts">
	import type { Ggd2lImportResult, Ggd2lImportStageStatus } from '../domain/import';
	import type { LeagueSyncResult } from '../domain/league';
	import type { WorkspaceStore } from '../state/workspace.svelte';
	import { applyGgd2lImport, type Ggd2lMergeSummary } from '../workspace/import-merge';
	import { buildLeagueSyncRequest } from '../workspace/import-sync';
	import { matchupLabel } from '../workspace/view';
	import {
		badgeDangerClass,
		badgeGoldClass,
		badgeManualClass,
		badgeSuccessClass,
		buttonPrimaryClass,
		buttonSecondaryClass,
		cardClass,
		inputClass,
		labelClass
	} from './styles';

	let { store }: { store: WorkspaceStore } = $props();

	let input = $state('');
	let status = $state<'idle' | 'loading' | 'done' | 'error'>('idle');
	let result = $state<Ggd2lImportResult>();
	let summary = $state<Ggd2lMergeSummary>();
	let error = $state('');
	let selectedMatchupId = $state('');
	let syncStatus = $state<'idle' | 'loading' | 'done' | 'error'>('idle');
	let syncResult = $state<LeagueSyncResult>();
	let syncError = $state('');

	const loadingStages = [
		'Player profile',
		'Current team and season',
		'Next series and opponent',
		'Both rosters',
		'OpenDota source ids',
		'League history links'
	];

	async function runImport(): Promise<void> {
		if (status === 'loading' || input.trim() === '') return;

		status = 'loading';
		error = '';
		result = undefined;
		summary = undefined;
		syncStatus = 'idle';
		syncResult = undefined;
		syncError = '';

		try {
			const response = await fetch('/api/ggd2l/import', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ input })
			});
			const payload: unknown = await response.json();

			if (!response.ok) {
				const message =
					typeof payload === 'object' && payload !== null && 'error' in payload
						? String(payload.error)
						: 'The GGD2L import failed.';
				throw new Error(message);
			}

			const imported = payload as Ggd2lImportResult;
			const merged = applyGgd2lImport(store.workspace, imported);
			store.applyImport(merged.workspace);
			result = imported;
			summary = merged.summary;
			selectedMatchupId = merged.summary.matchupId;
			status = 'done';
		} catch (caught) {
			error = caught instanceof Error ? caught.message : 'The GGD2L import failed.';
			status = 'error';
		}
	}

	function stageClass(stage: Ggd2lImportStageStatus): string {
		if (stage === 'ok') return badgeSuccessClass;
		if (stage === 'partial') return badgeGoldClass;
		return badgeDangerClass;
	}

	function selectMatchup(event: Event): void {
		const id = (event.currentTarget as HTMLSelectElement).value;
		selectedMatchupId = id;
		if (id) store.selectMatchup(id);
	}

	async function syncLeagueHistory(): Promise<void> {
		if (!result || syncStatus === 'loading') return;

		syncStatus = 'loading';
		syncError = '';
		syncResult = undefined;

		try {
			const response = await fetch('/api/league/sync', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(buildLeagueSyncRequest(result))
			});
			const payload: unknown = await response.json();
			if (!response.ok) {
				const message =
					typeof payload === 'object' && payload !== null && 'error' in payload
						? String(payload.error)
						: 'League history could not be synced.';
				throw new Error(message);
			}

			syncResult = payload as LeagueSyncResult;
			syncStatus = 'done';
		} catch (caught) {
			syncError = caught instanceof Error ? caught.message : 'League history could not be synced.';
			syncStatus = 'error';
		}
	}

	const syncStored = $derived(
		syncResult?.series.reduce((total, series) => total + series.storedMatches.length, 0) ?? 0
	);
	const syncSkipped = $derived(
		syncResult?.series.reduce((total, series) => total + series.skippedMatches.length, 0) ?? 0
	);
</script>

<section class={`${cardClass} mt-3 p-4`} aria-labelledby="ggd2l-import-heading">
	<div class="flex flex-wrap items-start justify-between gap-3">
		<div>
			<p class="font-display text-[0.68rem] tracking-[0.22em] text-info uppercase">
				Optional import
			</p>
			<h3
				id="ggd2l-import-heading"
				class="mt-1 font-display text-lg tracking-wide text-ink uppercase"
			>
				Load a GGD2L roster
			</h3>
			<p class="mt-1 max-w-2xl text-xs leading-relaxed text-muted">
				Paste a bare GGD2L player id or a public player profile URL. The import adds global players
				and this competition's team memberships; it never replaces manual names, notes, hero pools,
				counters, overrides, or another saved context.
			</p>
		</div>
		<span class={badgeManualClass}>Manual setup always available</span>
	</div>

	<form
		class="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end"
		onsubmit={(event) => {
			event.preventDefault();
			void runImport();
		}}
	>
		<label class="block min-w-0 flex-1">
			<span class={labelClass}>GGD2L player id or profile URL</span>
			<input
				class={`${inputClass} mt-1`}
				bind:value={input}
				placeholder="e.g. cmruovo9n001s11892ihla88v or https://us.ggd2l.com/players/…"
				autocomplete="off"
				spellcheck="false"
			/>
		</label>
		<button
			type="submit"
			class={`${buttonPrimaryClass} shrink-0`}
			disabled={status === 'loading' || input.trim() === ''}
		>
			{status === 'loading' ? 'Importing…' : 'Import GGD2L'}
		</button>
	</form>

	{#if status === 'loading'}
		<div class="mt-3 rounded-lg border border-line-subtle bg-surface-raised/40 p-3" role="status">
			<p class="text-xs text-gold">Fetching targeted public pages (cached for 15 minutes)…</p>
			<ul class="mt-2 grid gap-1 text-xs text-muted sm:grid-cols-2">
				{#each loadingStages as stage (stage)}
					<li>· {stage}</li>
				{/each}
			</ul>
		</div>
	{/if}

	{#if error}
		<p
			class="mt-3 rounded-lg border border-danger/30 bg-danger/5 p-3 text-xs leading-relaxed text-danger"
			role="alert"
		>
			{error}
			<span class="block text-muted">Your existing workspace and manual work are unchanged.</span>
		</p>
	{/if}

	{#if result}
		<div class="mt-3 rounded-lg border border-line-subtle bg-surface-raised/40 p-3" role="status">
			<div class="flex flex-wrap items-center gap-2">
				<span class={badgeSuccessClass}>Import finished</span>
				<span class={badgeGoldClass}>{result.cacheHits} cache hit(s)</span>
				<span class={badgeManualClass}>{result.requests} upstream request(s)</span>
				{#if result.stale}
					<span class={badgeGoldClass}>Served stale cache</span>
				{/if}
			</div>
			<p class="mt-2 text-xs leading-relaxed text-muted">
				Context: <span class="text-ink">{result.context.name ?? 'GGD2L'}</span>
				{#if result.ourTeam}
					· Our team: <span class="text-ink">{result.ourTeam.name ?? result.ourTeam.id}</span>
				{/if}
				{#if result.opponentTeam}
					· Opponent: <span class="text-ink">
						{result.opponentTeam.name ?? result.opponentTeam.id}
					</span>
				{:else}
					· Opponent missing — enter it manually below
				{/if}
			</p>
			<p class="mt-1 text-xs leading-relaxed text-muted">
				Rosters: {result.ourRoster?.players.length ?? 0}/5 ours,
				{result.opponentRoster?.players.length ?? 0}/5 opponent. League links: {result.ourRoster
					?.history.length ?? 0} ours,
				{result.opponentRoster?.history.length ?? 0} opponent. League match history is stored separately
				in PGlite/Neon by the league sync API; this import updates only roster/context references.
			</p>
			<div class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
				<a
					class="text-info hover:text-ink"
					href={result.profileUrl}
					target="_blank"
					rel="external noreferrer"
				>
					GGD2L player ↗
				</a>
				{#if result.context.url}
					<a
						class="text-info hover:text-ink"
						href={result.context.url}
						target="_blank"
						rel="external noreferrer"
					>
						GGD2L season ↗
					</a>
				{/if}
				{#if result.ourTeam?.url}
					<a
						class="text-info hover:text-ink"
						href={result.ourTeam.url}
						target="_blank"
						rel="external noreferrer"
					>
						Our team on GGD2L ↗
					</a>
				{/if}
				{#if result.opponentTeam?.url}
					<a
						class="text-info hover:text-ink"
						href={result.opponentTeam.url}
						target="_blank"
						rel="external noreferrer"
					>
						Opponent on GGD2L ↗
					</a>
				{/if}
				{#if result.nextSeries?.url}
					<a
						class="text-info hover:text-ink"
						href={result.nextSeries.url}
						target="_blank"
						rel="external noreferrer"
					>
						Next series on GGD2L ↗
					</a>
				{/if}
			</div>
			{#if summary}
				<p class="mt-1 text-xs text-muted">
					Merged {summary.playersAdded} new global player(s), {summary.membershipsAdded} new membership(s);
					refreshed {summary.membershipsUpdated} existing membership(s). Other contexts were untouched.
				</p>
				{#if summary.warnings.length > 0}
					<ul class="mt-1 space-y-1 text-xs text-gold">
						{#each summary.warnings as warning (warning)}
							<li>{warning}</li>
						{/each}
					</ul>
				{/if}
			{/if}
			<ol class="mt-2 flex flex-wrap gap-1.5">
				{#each result.stages as item, index (item.stage + item.message + index)}
					<li class="rounded-full border border-line px-2 py-0.5 text-[0.65rem] text-muted">
						<span class={stageClass(item.status)}>{item.stage}</span>
						{item.message}
					</li>
				{/each}
			</ol>
			{#if result.warnings.length > 0}
				<details class="mt-2">
					<summary class="cursor-pointer text-xs text-gold hover:text-ink">
						Partial import warnings ({result.warnings.length})
					</summary>
					<ul class="mt-1 space-y-1 text-xs leading-relaxed text-muted">
						{#each result.warnings as warning (warning.stage + warning.code + warning.message)}
							<li><span class="text-gold">{warning.stage}:</span> {warning.message}</li>
						{/each}
					</ul>
				</details>
			{/if}

			<div class="mt-3 border-t border-line-subtle pt-3">
				<div class="flex flex-wrap items-center justify-between gap-2">
					<div class="min-w-0 flex-1">
						<p class="text-xs font-medium text-ink">Durable league history</p>
						<p class="mt-0.5 text-[0.68rem] leading-relaxed text-muted">
							Store completed matches, players, results, and ordered draft actions in PGlite/Neon.
							This is an explicit bounded sync, not part of the roster import.
						</p>
					</div>
					<button
						type="button"
						class={buttonSecondaryClass}
						disabled={syncStatus === 'loading'}
						aria-busy={syncStatus === 'loading'}
						onclick={() => void syncLeagueHistory()}
					>
						{syncStatus === 'loading' ? 'Syncing…' : 'Sync league history'}
					</button>
				</div>

				<div aria-live="polite">
					{#if syncStatus === 'loading'}
						<p class="mt-2 text-xs text-gold" role="status">
							Reading public series pages and linked OpenDota matches. Existing manual work is
							unchanged.
						</p>
					{:else if syncError}
						<p
							class="mt-2 rounded border border-danger/30 bg-danger/5 p-2 text-xs text-danger"
							role="alert"
						>
							{syncError}
							<span class="block text-muted">
								The roster import, manual report, and any previously stored league matches are
								unchanged.
							</span>
						</p>
					{:else if syncResult}
						<div class="mt-2 flex flex-wrap gap-1.5 text-[0.68rem]">
							<span class={badgeSuccessClass}>{syncStored} match(es) stored</span>
							<span class={badgeManualClass}>{syncSkipped} already stored</span>
							<span class={badgeManualClass}>
								{syncResult.requests.openDota.upstream} OpenDota request(s)
							</span>
							<span class={badgeManualClass}>
								{syncResult.requests.ggd2l.upstream} GGD2L request(s)
							</span>
							{#if syncResult.warnings.length > 0 || syncResult.series.some((item) => item.warnings.length > 0)}
								<span class={badgeGoldClass}>Partial sync warnings</span>
							{/if}
						</div>
						{#if syncResult.warnings.length > 0}
							<ul class="mt-1 space-y-1 text-xs leading-relaxed text-gold">
								{#each syncResult.warnings as warning (warning)}
									<li>{warning}</li>
								{/each}
							</ul>
						{/if}
						{#each syncResult.series as item (item.sourceId)}
							{#if item.warnings.length > 0}
								<details class="mt-1">
									<summary class="cursor-pointer text-xs text-gold hover:text-ink">
										Series {item.label ?? item.sourceId} warnings ({item.warnings.length})
									</summary>
									<ul class="mt-1 space-y-1 text-xs leading-relaxed text-muted">
										{#each item.warnings as warning (warning)}
											<li>{warning}</li>
										{/each}
									</ul>
								</details>
							{/if}
						{/each}
					{/if}
				</div>
			</div>
		</div>
	{/if}

	{#if store.workspace.matchups.length > 1}
		<label class="mt-3 block max-w-md">
			<span class={labelClass}>Saved matchup context</span>
			<select
				class={`${inputClass} mt-1`}
				value={selectedMatchupId || store.workspace.activeMatchupId}
				onchange={selectMatchup}
			>
				{#each store.workspace.matchups as matchup (matchup.id)}
					<option value={matchup.id}>{matchupLabel(store.workspace, matchup)}</option>
				{/each}
			</select>
		</label>
	{/if}
</section>
