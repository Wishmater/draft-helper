<script lang="ts">
	import { onMount } from 'svelte';
	import { appDescription, appName, planUrl } from '#lib';
	import { positionLabel } from '../lib/domain/positions';
	import { buildManualReport } from '../lib/recommendations/report';
	import { WorkspaceStore } from '../lib/state/workspace.svelte';
	import CounterEditor from '../lib/components/CounterEditor.svelte';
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

	const report = $derived(buildManualReport(store.workspace));
	const plannedHeroCount = $derived(
		report.plannedPicks.reduce((total, pool) => total + pool.heroes.length, 0)
	);
	const protectCount = $derived(
		report.protectGroups.reduce((total, group) => total + group.counters.length, 0)
	);
	const protectEnemyIds = $derived(
		report.protectGroups.flatMap((group) => group.counters.map((counter) => counter.enemyHeroId))
	);
	const ourTeamName = $derived(store.ourTeam?.name || 'Our team');
	const opponentTeamName = $derived(store.opponentTeam?.name || 'Opponent');
	const activeSeries = $derived(store.activeMatchup?.nextSeries);
	const contextLabel = $derived(store.activeContext?.name || 'Manual');
	const updatedLabel = $derived(formatTimestamp(store.workspace.updatedAt));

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
	<title>{appName} — manual draft workspace</title>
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
						These ordered lists feed the danger bans. No league or pub figures are shown because
						manual mode does not import history.
					</p>
				</div>
				<span class={badgeManualClass}>Manual scout only</span>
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
						Built from the opponent scout in player and pick order. Manual scouting is the only
						evidence in this build, so nothing here is a predicted win rate.
					</p>
				</div>
				<span class={badgeDangerClass}>{report.dangerBans.length} manual threats</span>
			</div>

			{#if report.dangerBans.length === 0}
				<div class={`${cardClass} mt-3 border-dashed p-5 text-center`}>
					<p class="text-sm text-muted">
						Add opponent heroes in the scout above to build the danger-ban list.
					</p>
					<a class={`${buttonSecondaryClass} mt-3`} href="#opponent-scout">Go to opponent scout</a>
				</div>
			{:else}
				<ol class={`${cardClass} mt-3 divide-y divide-line-subtle`}>
					{#each report.dangerBans as ban, index (ban.playerId + '-' + ban.heroId)}
						<li class="flex flex-wrap items-center gap-3 p-3">
							<span
								class="grid size-7 shrink-0 place-items-center rounded-full bg-danger/15 font-display text-xs text-danger"
								aria-hidden="true"
							>
								{index + 1}
							</span>
							<div class="min-w-0 flex-1">
								<p class="text-sm font-medium break-words text-ink">{ban.heroName}</p>
								<p class="text-xs text-muted">
									{ban.playerName} · {positionLabel(ban.position)}
								</p>
								{#if ban.note}
									<p class="mt-0.5 text-xs text-muted">{ban.note}</p>
								{/if}
							</div>
							<span class={badgeManualClass}>Manual scout</span>
							{#if protectEnemyIds.includes(ban.heroId)}
								<span class={badgeGoldClass}>Also protect ban</span>
							{/if}
						</li>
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
						Manual counter rules are authoritative and keep their order. Overrides are stored so
						they can hide false data counters when provider data arrives.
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
						Task 06A adds non-destructive GGD2L roster import on top of the manual workflow. Players
						are global identities, positions belong to team memberships, and manual per-position
						hero pools, counters, overrides, and notes always win. Durable league match history,
						inferred scoring, accounts, and live drafting are not part of this build.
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
