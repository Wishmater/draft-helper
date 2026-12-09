<script lang="ts">
	import { appName } from '#lib';
	import { resolve } from '$app/paths';
	import DangerBanRow from '../../../lib/components/DangerBanRow.svelte';
	import {
		badgeDangerClass,
		badgeManualClass,
		buttonSecondaryClass,
		cardClass,
		sectionHeadingClass
	} from '../../../lib/components/styles';
	import { getReportState } from '../../../lib/state/report.svelte';

	const state = getReportState();
</script>

<svelte:head>
	<title>Danger bans — {appName}</title>
</svelte:head>

<section aria-labelledby="danger-heading">
	<div class="flex flex-wrap items-end justify-between gap-3">
		<div>
			<h1 id="danger-heading" data-report-heading tabindex="-1" class={sectionHeadingClass}>
				Threats to ban first
			</h1>
			<p class="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
				Manual scouting stays first. Loaded league/pub evidence adds ranked threats below it, with
				player/team explanations and league/pub figures kept separate. Scores are ranking
				heuristics, not predicted win rates.
			</p>
		</div>
		<div class="flex flex-wrap gap-1.5">
			<span class={badgeManualClass}>{state.dangerManualCount} manual</span>
			<span class={badgeDangerClass}>{state.dangerDataCount} data-derived</span>
		</div>
	</div>

	{#if state.manualReport.dangerBans.length === 0}
		<div class={`${cardClass} mt-3 border-dashed p-5 text-center`}>
			<p class="text-sm text-muted">
				Add opponent heroes in the scout, or load league/pub evidence, to build the danger-ban list.
			</p>
			<a class={`${buttonSecondaryClass} mt-3`} href={resolve('/(report)/scout')}>
				Go to opponent scout
			</a>
		</div>
	{:else}
		<ol class={`${cardClass} mt-3 divide-y divide-line-subtle`}>
			{#each state.manualReport.dangerBans as ban, index (`${ban.source}-${ban.playerId}-${ban.heroId}`)}
				<DangerBanRow {ban} {index} alsoProtect={state.protectEnemyIds.includes(ban.heroId)} />
			{/each}
		</ol>
	{/if}
</section>
