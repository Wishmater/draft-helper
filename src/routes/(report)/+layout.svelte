<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { appDescription, appName } from '#lib';
	import { ReportState, setReportState } from '../../lib/state/report.svelte';
	import type { LayoutProps } from './$types';
	import {
		badgeDangerClass,
		badgeGoldClass,
		badgeInfoClass,
		badgeManualClass,
		badgeSuccessClass,
		buttonPrimaryClass,
		buttonSecondaryClass
	} from '../../lib/components/styles';

	const COLLAPSED_KEY = 'draft-helper:report-header-collapsed';
	const tabs = [
		{ href: resolve('/(report)/setup'), path: '/setup', label: 'Roster setup' },
		{ href: resolve('/(report)/plan'), path: '/plan', label: 'Planned picks' },
		{ href: resolve('/(report)/scout'), path: '/scout', label: 'Opponent scout' },
		{ href: resolve('/(report)/danger'), path: '/danger', label: 'Danger bans' },
		{ href: resolve('/(report)/protect'), path: '/protect', label: 'Protect bans' }
	] as const;
	const tabBase =
		'inline-flex min-h-9 shrink-0 items-center rounded-md border px-3 py-1.5 text-xs font-medium transition-colors';
	const tabIdle = `${tabBase} border-line bg-surface text-muted hover:border-muted/60 hover:text-ink`;
	const tabActive = `${tabBase} border-gold/50 bg-gold/10 text-gold`;

	let { children }: LayoutProps = $props();

	const report = new ReportState();
	setReportState(report);

	let collapsed = $state(false);
	let lastPath = '';
	const currentPath = $derived(page.url.pathname.replace(/\/+$/, '') || '/');

	onMount(() => {
		try {
			collapsed = sessionStorage.getItem(COLLAPSED_KEY) === '1';
		} catch {
			collapsed = false;
		}
		report.store.initialize();
	});

	$effect(() => {
		report.syncEvidence();
	});

	$effect(() => {
		const pathname = page.url.pathname;
		const first = lastPath === '';
		lastPath = pathname;
		void tick().then(() => {
			const nav = document.querySelector<HTMLElement>('nav[aria-label="Report sections"]');
			const active = nav?.querySelector<HTMLElement>('a[aria-current="page"]');
			if (nav && active) {
				nav.scrollLeft = Math.max(
					0,
					active.offsetLeft - (nav.clientWidth - active.clientWidth) / 2
				);
			}
			if (first) return;

			const heading = document.querySelector<HTMLElement>('[data-report-heading]');
			heading?.focus();
		});
	});

	function toggleCollapsed(): void {
		collapsed = !collapsed;
		try {
			sessionStorage.setItem(COLLAPSED_KEY, collapsed ? '1' : '0');
		} catch {
			// Session storage is optional; the header still works without it.
		}
	}
</script>

<svelte:head>
	<title>{appName} — Dota 2 draft scouting</title>
	<meta name="description" content={appDescription} />
</svelte:head>

{#if !report.store.ready}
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
	<header class="sticky top-16 z-10 border-b border-line-subtle bg-page/90 backdrop-blur">
		<div class="mx-auto max-w-6xl px-4 sm:px-6">
			<div class="flex flex-wrap items-center gap-x-3 gap-y-2 py-2">
				<span class={badgeGoldClass}>{report.contextLabel}</span>
				<p class="min-w-0 font-display text-sm tracking-wide text-ink uppercase">
					{report.ourTeamName}
					<span class="text-muted">vs</span>
					{report.opponentTeamName}
				</p>
				{#if report.activeSeries?.label}
					<span class="text-xs text-muted">{report.activeSeries.label}</span>
				{/if}
				<span
					class={report.store.saveState === 'saved' ? badgeSuccessClass : badgeDangerClass}
					role="status"
					aria-live="polite"
				>
					{report.store.saveState === 'saved'
						? 'Saved locally'
						: report.store.saveState === 'error'
							? 'Could not save'
							: 'Not saved'}
				</span>
				<span aria-live="polite" role="status">
					{#if report.evidenceState === 'loading'}
						<span class={badgeGoldClass}>Loading evidence…</span>
					{:else if report.evidenceState === 'ready'}
						<span class={badgeSuccessClass}>Evidence loaded</span>
					{:else if report.evidenceState === 'error'}
						<span class={badgeDangerClass}>Evidence unavailable</span>
					{:else}
						<span class={badgeManualClass}>Manual only</span>
					{/if}
				</span>

				<div class="ml-auto flex flex-wrap items-center gap-1.5">
					<button
						type="button"
						class={buttonSecondaryClass}
						disabled={report.evidenceState === 'loading'}
						aria-busy={report.evidenceState === 'loading'}
						onclick={() => void report.refreshEvidence()}
					>
						Refresh evidence
					</button>
					<button
						type="button"
						class={buttonSecondaryClass}
						aria-expanded={!collapsed}
						aria-controls="report-header-detail"
						onclick={toggleCollapsed}
					>
						{collapsed ? 'Show detail' : 'Hide detail'}
					</button>
				</div>
			</div>

			<nav
				aria-label="Report sections"
				class="relative -mx-1 flex [scrollbar-width:none] gap-1 overflow-x-auto pt-0 pb-2 [&::-webkit-scrollbar]:hidden"
			>
				{#each tabs as tab (tab.path)}
					<a
						href={tab.href}
						class={currentPath === tab.path ? tabActive : tabIdle}
						aria-current={currentPath === tab.path ? 'page' : undefined}
					>
						{tab.label}
					</a>
				{/each}
			</nav>

			<div
				id="report-header-detail"
				hidden={collapsed}
				class={collapsed
					? 'hidden'
					: 'flex flex-wrap items-center gap-1.5 border-t border-line-subtle py-2 text-[0.68rem]'}
			>
				<span class={badgeManualClass}>{report.plannedHeroCount} picks</span>
				<span class={badgeDangerClass}>{report.manualReport.dangerBans.length} danger</span>
				<span class={badgeInfoClass}>{report.protectCount} protect</span>
				{#if report.evidence}
					<span class={badgeManualClass}>
						Fetched {report.formatTimestamp(report.evidence.fetchedAt)}
					</span>
					{#if report.evidence.stale}
						<span class={badgeGoldClass}>Stale pub cache</span>
					{/if}
					<span class={badgeManualClass}>{report.evidence.players.length} player(s)</span>
					<span class={badgeManualClass}>{report.evidence.team.length} team hero(s)</span>
					{#if report.evidence.matchups}
						<span class={badgeManualClass}>
							{report.evidence.matchups.rows.length} matchup row(s)
						</span>
					{/if}
				{/if}
				<span class="ml-auto text-muted">Updated {report.updatedLabel}</span>
			</div>
		</div>
	</header>

	<div class="mx-auto max-w-6xl px-4 pt-4 pb-8 sm:px-6">
		{#if report.store.warnings.length > 0}
			<div class="mb-3 rounded-xl border border-gold/30 bg-gold/5 p-3" role="status">
				<div class="flex flex-wrap items-start justify-between gap-2">
					<p class="text-xs font-medium text-gold">Local storage note</p>
					{#if !report.store.saveBlocked}
						<button
							type="button"
							class="text-xs text-muted underline-offset-2 hover:text-ink hover:underline"
							onclick={() => report.store.clearWarnings()}
						>
							Dismiss
						</button>
					{/if}
				</div>
				<ul class="mt-1 space-y-1 text-xs leading-relaxed text-muted">
					{#each report.store.warnings as warning (warning)}
						<li>{warning}</li>
					{/each}
				</ul>
				{#if report.store.saveBlocked}
					<button
						type="button"
						class={`${buttonPrimaryClass} mt-2`}
						onclick={() => report.store.startFresh()}
					>
						Start a new workspace
					</button>
				{/if}
			</div>
		{/if}

		{#if report.store.saveState === 'error'}
			<p
				class="mb-3 rounded-xl border border-danger/30 bg-danger/5 p-3 text-xs text-danger"
				role="alert"
			>
				Changes could not be saved to this browser. Keep this tab open and copy anything you need
				before leaving.
			</p>
		{/if}

		{#if report.evidenceState === 'error'}
			<p
				class="mb-3 rounded border border-danger/30 bg-danger/5 p-2 text-xs text-danger"
				role="alert"
			>
				{report.evidenceError}
				<span class="block text-muted">
					The manual report is unchanged{report.evidence
						? '; the last loaded evidence is still shown.'
						: '.'}
				</span>
			</p>
		{/if}

		{#if report.evidence && (report.evidence.warnings.length > 0 || report.evidence.players.some((player) => player.warnings.length > 0))}
			<ul class="mb-3 space-y-1 text-xs leading-relaxed text-gold">
				{#each report.evidence.warnings as warning (warning)}
					<li>{warning}</li>
				{/each}
				{#each report.evidence.players as player (player.playerId)}
					{#each player.warnings as warning (`${player.playerId}-${warning}`)}
						<li>{player.name}: {warning}</li>
					{/each}
				{/each}
			</ul>
		{/if}

		{@render children()}
	</div>
{/if}
