<script lang="ts">
	import { appName } from '#lib';
	import { resolve } from '$app/paths';
	import PlayerPoolEditor from '../../../lib/components/PlayerPoolEditor.svelte';
	import {
		badgeManualClass,
		buttonPrimaryClass,
		cardClass,
		sectionHeadingClass
	} from '../../../lib/components/styles';
	import { getReportState } from '../../../lib/state/report.svelte';

	const state = getReportState();
</script>

<svelte:head>
	<title>Opponent scout — {appName}</title>
</svelte:head>

<section aria-labelledby="scout-heading">
	<div class="flex flex-wrap items-end justify-between gap-3">
		<div>
			<h1 id="scout-heading" data-report-heading tabindex="-1" class={sectionHeadingClass}>
				Their likely picks
			</h1>
			<p class="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
				Manual scout entries stay first. When league/pub evidence is loaded, labelled history
				candidates appear below each manual pool for the same player and position.
			</p>
		</div>
		<span class={badgeManualClass}>Manual scout first</span>
	</div>

	{#if state.manualReport.opponentScout.length === 0}
		<div class={`${cardClass} mt-3 border-dashed p-5 text-center`}>
			<p class="text-sm text-muted">Add the opposing players in setup to scout their pools.</p>
			<a class={`${buttonPrimaryClass} mt-3`} href={resolve('/(report)/setup')}>
				Open roster setup
			</a>
		</div>
	{:else}
		<div class="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
			{#each state.manualReport.opponentScout as pool (pool.player.id)}
				<PlayerPoolEditor store={state.store} {pool} mode="scout" />
			{/each}
		</div>
	{/if}
</section>
