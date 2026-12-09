<script lang="ts">
	import { appName } from '#lib';
	import CounterEditor from '../../../lib/components/CounterEditor.svelte';
	import { badgeManualClass, sectionHeadingClass } from '../../../lib/components/styles';
	import { getReportState } from '../../../lib/state/report.svelte';

	const state = getReportState();
</script>

<svelte:head>
	<title>Protect bans — {appName}</title>
</svelte:head>

<section aria-labelledby="protect-heading">
	<div class="flex flex-wrap items-end justify-between gap-3">
		<div>
			<h1 id="protect-heading" data-report-heading tabindex="-1" class={sectionHeadingClass}>
				Counters to our plan
			</h1>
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
		<CounterEditor store={state.store} report={state.manualReport} />
	</div>
</section>
