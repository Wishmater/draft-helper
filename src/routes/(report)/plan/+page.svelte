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
	<title>Planned picks — {appName}</title>
</svelte:head>

<section aria-labelledby="planned-heading">
	<div class="flex flex-wrap items-end justify-between gap-3">
		<div>
			<h1 id="planned-heading" data-report-heading tabindex="-1" class={sectionHeadingClass}>
				Our hero pools
			</h1>
			<p class="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
				Order is authoritative. Use the arrows to reorder, the ⊘ button to exclude a hero, and the
				note field for context. Source labels stay visible.
			</p>
		</div>
		<span class={badgeManualClass}>Manual order wins</span>
	</div>

	{#if state.manualReport.plannedPicks.length === 0}
		<div class={`${cardClass} mt-3 border-dashed p-5 text-center`}>
			<p class="text-sm text-muted">Add your teammates in setup to build their hero pools.</p>
			<a class={`${buttonPrimaryClass} mt-3`} href={resolve('/(report)/setup')}>
				Open roster setup
			</a>
		</div>
	{:else}
		<div class="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
			{#each state.manualReport.plannedPicks as pool (pool.player.id)}
				<PlayerPoolEditor store={state.store} {pool} mode="plan" />
			{/each}
		</div>
	{/if}
</section>
