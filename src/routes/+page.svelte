<script lang="ts">
	import { onMount } from 'svelte';
	import { appDescription, appName, planUrl } from '#lib';
	import type { DraftPosition } from '../lib/domain/workspace';
	import type { EvidenceRequest, ReportEvidence } from '../lib/recommendations/evidence';
	import { buildManualReport } from '../lib/recommendations/report';
	import { WorkspaceStore } from '../lib/state/workspace.svelte';
	import { activeMatchup, rosterForSide, teamById } from '../lib/workspace/view';
	import CounterEditor from '../lib/components/CounterEditor.svelte';
	import DangerBanRow from '../lib/components/DangerBanRow.svelte';
	import Ggd2lImport from '../lib/components/Ggd2lImport.svelte';
	import PlayerPoolEditor from '../lib/components/PlayerPoolEditor.svelte';
	import RosterEditor from '../lib/components/RosterEditor.svelte';
	import {
		badgeDangerClass,
		badgeGoldClass,
		badgeManualClass,
		badgeSuccessClass,
		buttonPrimaryClass,
		buttonSecondaryClass,
		cardClass,
		headingInputClass,
		inputClass,
		labelClass,
		sectionHeadingClass
	} from '../lib/components/styles';

	const store = new WorkspaceStore();
	onMount(() => store.initialize());

	let evidence = $state<ReportEvidence>();
	let evidenceState = $state<'idle' | 'loading' | 'ready' | 'error'>('idle');
	let evidenceError = $state('');
	let lastRequestedKey = '';
	let evidenceRequestId = 0;

	const report = $derived(buildManualReport(store.workspace, evidence));
	const plannedHeroCount = $derived(
		report.plannedPicks.reduce((total, pool) => total + pool.heroes.length, 0)
	);
	const protectCount = $derived(
		report.protectGroups.reduce((total, group) => total + group.counters.length, 0)
	);
	const protectEnemyIds = $derived(
		report.protectGroups.flatMap((group) => group.counters.map((counter) => counter.enemyHeroId))
	);
	const dangerManualCount = $derived(
		report.dangerBans.filter((ban) => ban.source === 'manual').length
	);
	const dangerDataCount = $derived(report.dangerBans.filter((ban) => ban.source === 'data').length);
	const ourTeamName = $derived(store.ourTeam?.name || 'Our team');
	const opponentTeamName = $derived(store.opponentTeam?.name || 'Opponent');
	const activeSeries = $derived(store.activeMatchup?.nextSeries);
	const contextLabel = $derived(store.activeContext?.name || 'Manual');
	const updatedLabel = $derived(formatTimestamp(store.workspace.updatedAt));

	$effect(() => {
		if (!store.ready) return;

		const request = buildEvidenceRequest();
		if (!request) {
			// Invalidate any request that is still in flight so a late response
			// cannot repopulate evidence for a matchup that is no longer active.
			evidenceRequestId += 1;
			if (evidence) {
				evidence = undefined;
				evidenceState = 'idle';
				evidenceError = '';
			}
			lastRequestedKey = '';
			return;
		}

		const key = JSON.stringify(request);
		if (key === lastRequestedKey) return;
		lastRequestedKey = key;
		void refreshEvidence(request);
	});

	function buildEvidenceRequest(): EvidenceRequest | undefined {
		const matchup = activeMatchup(store.workspace);
		const context = store.activeContext;
		const own = store.ourTeam;
		const opponent = store.opponentTeam;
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
			for (const { player, membership } of rosterForSide(store.workspace, side)) {
				if (!player.openDotaAccountId) continue;
				const teamSourceId = teamById(store.workspace, membership.teamId)?.sourceId;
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

		const manualReport = buildManualReport(store.workspace);
		const plannedHeroIds = [
			...new Set(
				manualReport.plannedPicks.flatMap((pool) => pool.heroes.map((hero) => hero.heroId))
			)
		].sort((a, b) => a - b);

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

	async function refreshEvidence(request = buildEvidenceRequest()): Promise<void> {
		if (!request) return;
		const requestId = ++evidenceRequestId;
		lastRequestedKey = JSON.stringify(request);
		evidenceState = 'loading';
		evidenceError = '';

		try {
			const response = await fetch('/api/report/evidence', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(request)
			});
			const payload: unknown = await response.json();
			if (requestId !== evidenceRequestId) return;
			if (!response.ok) {
				const message =
					typeof payload === 'object' && payload !== null && 'error' in payload
						? String(payload.error)
						: 'League and pub evidence could not be loaded.';
				throw new Error(message);
			}

			evidence = payload as ReportEvidence;
			evidenceState = 'ready';
		} catch (caught) {
			if (requestId !== evidenceRequestId) return;
			evidenceError =
				caught instanceof Error ? caught.message : 'League and pub evidence could not be loaded.';
			evidenceState = 'error';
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

	function commitWorkspaceName(event: Event): void {
		const input = event.currentTarget as HTMLInputElement;
		const name = input.value.trim();
		if (!name) {
			input.value = store.workspace.name;
			return;
		}
		store.setWorkspaceName(name);
	}

	function commitTeamName(side: 'us' | 'opponent', event: Event): void {
		store.setTeamName(side, (event.currentTarget as HTMLInputElement).value);
	}

	function commitSeriesLabel(event: Event): void {
		store.setSeriesLabel((event.currentTarget as HTMLInputElement).value);
	}
</script>

<svelte:head>
	<title>{appName} — Dota 2 draft scouting</title>
	<meta name="description" content={appDescription} />
</svelte:head>

{#if !store.ready}
	<section
		class="mx-auto max-w-6xl px-4 py-16 sm:px-6"
		aria-busy="true"
		aria-labelledby="loading-heading"
	>
		<div class="mx-auto max-w-xl rounded-2xl border border-line bg-surface/70 p-6">
			<p class="font-display text-xs tracking-[0.22em] text-gold uppercase">Local workspace</p>
			<h1 id="loading-heading" class="mt-2 font-display text-2xl tracking-wide text-ink uppercase">
				Loading your plan
			</h1>
			<p class="mt-2 text-sm text-muted" role="status">
				Reading the workspace saved in this browser…
			</p>
			<div class="mt-5 space-y-2" aria-hidden="true">
				<div class="h-9 w-full animate-pulse rounded-md bg-surface-raised"></div>
				<div class="h-9 w-4/5 animate-pulse rounded-md bg-surface-raised"></div>
				<div class="h-9 w-3/5 animate-pulse rounded-md bg-surface-raised"></div>
			</div>
		</div>
	</section>
{:else}
	<div class="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
		<section
			class="rounded-2xl border border-line bg-surface/70 p-4 shadow-xl shadow-black/20 sm:p-5"
			aria-labelledby="workspace-heading"
		>
			<div class="flex flex-wrap items-center gap-2">
				<span class={badgeGoldClass}>{contextLabel}</span>
				<span class={badgeManualClass}>Manual + GGD2L</span>
				<span
					class={store.saveState === 'saved' ? badgeSuccessClass : badgeDangerClass}
					role="status"
					aria-live="polite"
				>
					{store.saveState === 'saved'
						? 'Saved locally'
						: store.saveState === 'error'
							? 'Could not save'
							: 'Not saved'}
				</span>
				<span class={badgeManualClass}>No login</span>
				<span class="ml-auto text-xs text-muted">Updated {updatedLabel}</span>
			</div>

			<div class="mt-3">
				<label class="sr-only" for="workspace-name">Workspace name</label>
				<input
					id="workspace-name"
					class={headingInputClass}
					value={store.workspace.name}
					autocomplete="off"
					onchange={commitWorkspaceName}
				/>
				<p class="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
					A no-login scouting report. Manual edits stay in this browser; only an explicit GGD2L
					import calls the server for cached public pages.
				</p>
			</div>

			<div class="mt-4 border-t border-line-subtle pt-4">
				<h2 class="sr-only" id="workspace-heading">Matchup header</h2>
				<div class="flex flex-col gap-3 sm:flex-row sm:items-end">
					<label class="block min-w-0 flex-1">
						<span class={labelClass}>Our team</span>
						<input
							class={`${inputClass} mt-1 font-display tracking-wide uppercase`}
							value={store.ourTeam?.name ?? ''}
							placeholder="Our team name"
							autocomplete="off"
							onchange={(event) => commitTeamName('us', event)}
						/>
					</label>
					<span
						class="hidden pb-2 font-display text-xs tracking-[0.2em] text-muted uppercase sm:block"
						aria-hidden="true"
					>
						vs
					</span>
					<label class="block min-w-0 flex-1">
						<span class={labelClass}>Opponent</span>
						<input
							class={`${inputClass} mt-1 font-display tracking-wide uppercase`}
							value={store.opponentTeam?.name ?? ''}
							placeholder="Opponent team name"
							autocomplete="off"
							onchange={(event) => commitTeamName('opponent', event)}
						/>
					</label>
				</div>

				<div class="mt-3 grid gap-3 sm:grid-cols-2">
					<label class="block">
						<span class={labelClass}>Series / week</span>
						<input
							class={`${inputClass} mt-1`}
							value={activeSeries?.label ?? ''}
							placeholder="e.g. Week 5, bo3"
							autocomplete="off"
							onchange={commitSeriesLabel}
						/>
					</label>
					<div class="flex items-end">
						<p class="text-xs leading-relaxed text-muted">
							<span class="text-ink">Manual values win.</span> Imported roster data fills gaps; per-position
							hero pools follow the player across teams.
						</p>
					</div>
				</div>
			</div>

			<nav aria-label="Report sections" class="mt-4 flex flex-wrap gap-2">
				<a class={buttonSecondaryClass} href="#setup">Roster setup</a>
				<a class={buttonSecondaryClass} href="#planned-picks">Planned picks</a>
				<a class={buttonSecondaryClass} href="#opponent-scout">Opponent scout</a>
				<a class={buttonSecondaryClass} href="#danger-bans">Danger bans</a>
				<a class={buttonSecondaryClass} href="#protect-bans">Protect bans</a>
			</nav>
		</section>

		{#if store.warnings.length > 0}
			<div class="mt-3 rounded-xl border border-gold/30 bg-gold/5 p-3" role="status">
				<div class="flex flex-wrap items-start justify-between gap-2">
					<p class="text-xs font-medium text-gold">Local storage note</p>
					{#if !store.saveBlocked}
						<button
							type="button"
							class="text-xs text-muted underline-offset-2 hover:text-ink hover:underline"
							onclick={() => store.clearWarnings()}
						>
							Dismiss
						</button>
					{/if}
				</div>
				<ul class="mt-1 space-y-1 text-xs leading-relaxed text-muted">
					{#each store.warnings as warning (warning)}
						<li>{warning}</li>
					{/each}
				</ul>
				{#if store.saveBlocked}
					<button
						type="button"
						class={`${buttonPrimaryClass} mt-2`}
						onclick={() => store.startFresh()}
					>
						Start a new workspace
					</button>
				{/if}
			</div>
		{/if}

		{#if store.saveState === 'error'}
			<p
				class="mt-3 rounded-xl border border-danger/30 bg-danger/5 p-3 text-xs text-danger"
				role="alert"
			>
				Changes could not be saved to this browser. Keep this tab open and copy anything you need
				before leaving.
			</p>
		{/if}

		<section id="setup" class="mt-8 scroll-mt-24" aria-labelledby="setup-heading">
			<div class="flex flex-wrap items-end justify-between gap-3">
				<div>
					<p class="font-display text-[0.68rem] tracking-[0.22em] text-gold uppercase">1 · Setup</p>
					<h2 id="setup-heading" class={`mt-1 ${sectionHeadingClass}`}>Roster and IDs</h2>
					<p class="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
						Import both current rosters from one GGD2L profile, or complete any missing player,
						position, or OpenDota ID by hand. Positions belong to this team; hero pools belong to
						the global player and position.
					</p>
				</div>
				<span class={badgeManualClass}>Manual completion</span>
			</div>

			<Ggd2lImport {store} />

			<div class="mt-3 grid gap-4 lg:grid-cols-2">
				<RosterEditor
					{store}
					side="us"
					title="Our team"
					description="The five players and positions you are planning around."
				/>
				<RosterEditor
					{store}
					side="opponent"
					title="Opponent"
					description="The five opponents you expect to face, with their positions and comfort heroes."
				/>
			</div>
		</section>

		<section id="report" class="mt-8 scroll-mt-24" aria-labelledby="report-heading">
			<div class={`${cardClass} p-4 sm:p-5`}>
				<div class="flex flex-wrap items-end justify-between gap-4">
					<div class="min-w-0">
						<p class="font-display text-[0.68rem] tracking-[0.22em] text-gold uppercase">
							2 · Matchup report
						</p>
						<h2 id="report-heading" class={`mt-1 ${sectionHeadingClass}`}>
							{ourTeamName} <span class="text-muted">vs</span>
							{opponentTeamName}
						</h2>
						<p class="mt-1 text-sm text-muted">
							{activeSeries?.label || 'Next series'}
							<span class="mx-1.5 text-line" aria-hidden="true">·</span>
							Manual rules authoritative
						</p>
					</div>

					<dl class="grid grid-cols-3 gap-2 text-center">
						<div class="rounded-lg border border-line-subtle bg-surface-raised/50 px-3 py-1.5">
							<dt class="font-display text-[0.6rem] tracking-wider text-muted uppercase">Picks</dt>
							<dd class="font-display text-lg text-ink">{plannedHeroCount}</dd>
						</div>
						<div class="rounded-lg border border-danger/20 bg-danger/5 px-3 py-1.5">
							<dt class="font-display text-[0.6rem] tracking-wider text-muted uppercase">Danger</dt>
							<dd class="font-display text-lg text-danger">{report.dangerBans.length}</dd>
						</div>
						<div class="rounded-lg border border-info/20 bg-info/5 px-3 py-1.5">
							<dt class="font-display text-[0.6rem] tracking-wider text-muted uppercase">
								Protect
							</dt>
							<dd class="font-display text-lg text-info">{protectCount}</dd>
						</div>
					</dl>
				</div>
			</div>

			<div
				class={`${cardClass} mt-3 p-3`}
				aria-labelledby="evidence-heading"
				aria-busy={evidenceState === 'loading'}
			>
				<div class="flex flex-wrap items-center gap-2">
					<div class="min-w-0 flex-1">
						<h3 id="evidence-heading" class="font-display text-sm tracking-wide text-ink uppercase">
							League &amp; pub evidence
						</h3>
						<p class="mt-0.5 text-xs leading-relaxed text-muted">
							Evidence only fills gaps below manual rules. Missing or private history never removes
							the manual report.
						</p>
					</div>
					<span aria-live="polite" role="status">
						{#if evidenceState === 'loading'}
							<span class={badgeGoldClass}>Loading evidence…</span>
						{:else if evidenceState === 'ready'}
							<span class={badgeSuccessClass}>Evidence loaded</span>
						{:else if evidenceState === 'error'}
							<span class={badgeDangerClass}>Evidence unavailable</span>
						{:else}
							<span class={badgeManualClass}>Manual only</span>
						{/if}
					</span>
					<button
						type="button"
						class={buttonSecondaryClass}
						disabled={evidenceState === 'loading'}
						aria-busy={evidenceState === 'loading'}
						onclick={() => void refreshEvidence()}
					>
						Refresh evidence
					</button>
				</div>

				{#if evidenceState === 'error'}
					<p
						class="mt-2 rounded border border-danger/30 bg-danger/5 p-2 text-xs text-danger"
						role="alert"
					>
						{evidenceError}
						<span class="block text-muted">
							The manual report is unchanged{evidence
								? '; the last loaded evidence is still shown.'
								: '.'}
						</span>
					</p>
				{:else if evidence}
					<div class="mt-2 flex flex-wrap gap-1.5 text-[0.68rem]">
						<span class={badgeManualClass}>Fetched {formatTimestamp(evidence.fetchedAt)}</span>
						{#if evidence.stale}
							<span class={badgeGoldClass}>Stale pub cache</span>
						{/if}
						<span class={badgeManualClass}>{evidence.players.length} player(s)</span>
						<span class={badgeManualClass}>{evidence.team.length} team hero(s)</span>
						{#if evidence.matchups}
							<span class={badgeManualClass}>
								{evidence.matchups.rows.length} matchup row(s)
							</span>
						{/if}
					</div>
					{#if evidence.warnings.length > 0 || evidence.players.some((player) => player.warnings.length > 0)}
						<ul class="mt-2 space-y-1 text-xs leading-relaxed text-gold">
							{#each evidence.warnings as warning (warning)}
								<li>{warning}</li>
							{/each}
							{#each evidence.players as player (player.playerId)}
								{#each player.warnings as warning (`${player.playerId}-${warning}`)}
									<li>{player.name}: {warning}</li>
								{/each}
							{/each}
						</ul>
					{/if}
				{/if}
			</div>
		</section>

		<section id="planned-picks" class="mt-8 scroll-mt-24" aria-labelledby="planned-heading">
			<div class="flex flex-wrap items-end justify-between gap-3">
				<div>
					<p class="font-display text-[0.68rem] tracking-[0.22em] text-gold uppercase">
						3 · Planned picks
					</p>
					<h2 id="planned-heading" class={`mt-1 ${sectionHeadingClass}`}>Our hero pools</h2>
					<p class="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
						Order is authoritative. Use the arrows to reorder, the ⊘ button to exclude a hero, and
						the note field for context. Source labels stay visible.
					</p>
				</div>
				<span class={badgeManualClass}>Manual order wins</span>
			</div>

			{#if report.plannedPicks.length === 0}
				<div class={`${cardClass} mt-3 border-dashed p-5 text-center`}>
					<p class="text-sm text-muted">Add your teammates in setup to build their hero pools.</p>
					<button
						type="button"
						class={`${buttonPrimaryClass} mt-3`}
						onclick={() => store.addPlayer('us')}
					>
						+ Add first teammate
					</button>
				</div>
			{:else}
				<div class="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
					{#each report.plannedPicks as pool (pool.player.id)}
						<PlayerPoolEditor {store} {pool} mode="plan" />
					{/each}
				</div>
			{/if}
		</section>

		<section id="opponent-scout" class="mt-8 scroll-mt-24" aria-labelledby="scout-heading">
			<div class="flex flex-wrap items-end justify-between gap-3">
				<div>
					<p class="font-display text-[0.68rem] tracking-[0.22em] text-info uppercase">
						4 · Opponent scout
					</p>
					<h2 id="scout-heading" class={`mt-1 ${sectionHeadingClass}`}>Their likely picks</h2>
					<p class="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
						Manual scout entries stay first. When league/pub evidence is loaded, labelled history
						candidates appear below each manual pool for the same player and position.
					</p>
				</div>
				<span class={badgeManualClass}>Manual scout first</span>
			</div>

			{#if report.opponentScout.length === 0}
				<div class={`${cardClass} mt-3 border-dashed p-5 text-center`}>
					<p class="text-sm text-muted">Add the opposing players in setup to scout their pools.</p>
					<button
						type="button"
						class={`${buttonPrimaryClass} mt-3`}
						onclick={() => store.addPlayer('opponent')}
					>
						+ Add first opponent
					</button>
				</div>
			{:else}
				<div class="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
					{#each report.opponentScout as pool (pool.player.id)}
						<PlayerPoolEditor {store} {pool} mode="scout" />
					{/each}
				</div>
			{/if}
		</section>

		<section id="danger-bans" class="mt-8 scroll-mt-24" aria-labelledby="danger-heading">
			<div class="flex flex-wrap items-end justify-between gap-3">
				<div>
					<p class="font-display text-[0.68rem] tracking-[0.22em] text-danger uppercase">
						5 · Danger bans
					</p>
					<h2 id="danger-heading" class={`mt-1 ${sectionHeadingClass}`}>Threats to ban first</h2>
					<p class="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
						Manual scouting stays first. Loaded league/pub evidence adds ranked threats below it,
						with player/team explanations and league/pub figures kept separate. Scores are ranking
						heuristics, not predicted win rates.
					</p>
				</div>
				<div class="flex flex-wrap gap-1.5">
					<span class={badgeManualClass}>{dangerManualCount} manual</span>
					<span class={badgeDangerClass}>{dangerDataCount} data-derived</span>
				</div>
			</div>

			{#if report.dangerBans.length === 0}
				<div class={`${cardClass} mt-3 border-dashed p-5 text-center`}>
					<p class="text-sm text-muted">
						Add opponent heroes in the scout above, or load league/pub evidence, to build the
						danger-ban list.
					</p>
					<a class={`${buttonSecondaryClass} mt-3`} href="#opponent-scout">Go to opponent scout</a>
				</div>
			{:else}
				<ol class={`${cardClass} mt-3 divide-y divide-line-subtle`}>
					{#each report.dangerBans as ban, index (`${ban.source}-${ban.playerId}-${ban.heroId}`)}
						<DangerBanRow {ban} {index} alsoProtect={protectEnemyIds.includes(ban.heroId)} />
					{/each}
				</ol>
			{/if}
		</section>

		<section id="protect-bans" class="mt-8 scroll-mt-24" aria-labelledby="protect-heading">
			<div class="flex flex-wrap items-end justify-between gap-3">
				<div>
					<p class="font-display text-[0.68rem] tracking-[0.22em] text-info uppercase">
						6 · Protect bans
					</p>
					<h2 id="protect-heading" class={`mt-1 ${sectionHeadingClass}`}>Counters to our plan</h2>
					<p class="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
						Manual counter rules are authoritative and keep their order. Loaded matchup data adds
						clearly labelled counters below them, adjusted against both heroes' general strength and
						weighted by the opponent's pick likelihood. Overrides hide false data counters without
						touching manual rules.
					</p>
				</div>
				<span class={badgeManualClass}>Rules before data</span>
			</div>

			<div class="mt-3">
				<CounterEditor {store} {report} />
			</div>
		</section>

		<section class="mt-10 border-t border-line-subtle pt-5" aria-labelledby="about-heading">
			<div class="flex flex-wrap items-start justify-between gap-4">
				<div class="max-w-2xl">
					<h2 id="about-heading" class="font-display text-sm tracking-wide text-ink uppercase">
						About this build
					</h2>
					<p class="mt-1 text-xs leading-relaxed text-muted">
						This build is a complete pre-match scouting report. Players are global identities,
						positions belong to team memberships, and manual per-position hero pools, counters,
						overrides, and notes always win. Current-team league actions outrank older league and
						pub samples; wins are supporting evidence, not proof that a draft caused a result.
						Danger and protect scores are ranking heuristics, not win probabilities. Accounts and
						live drafting are not part of this build. Source links for GGD2L and OpenDota are in the
						footer.
					</p>
				</div>
				<a
					class="text-xs text-info hover:text-ink"
					href={planUrl}
					target="_blank"
					rel="external noreferrer"
				>
					Read the implementation plan ↗
				</a>
			</div>
		</section>
	</div>
{/if}
