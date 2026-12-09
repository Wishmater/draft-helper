<script lang="ts">
	import { appName } from '#lib';
	import Ggd2lImport from '../../../lib/components/Ggd2lImport.svelte';
	import RosterEditor from '../../../lib/components/RosterEditor.svelte';
	import {
		badgeManualClass,
		cardClass,
		headingInputClass,
		inputClass,
		labelClass,
		sectionHeadingClass
	} from '../../../lib/components/styles';
	import { getReportState } from '../../../lib/state/report.svelte';

	const state = getReportState();
	const store = state.store;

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
	<title>Roster setup — {appName}</title>
</svelte:head>

<section aria-labelledby="setup-heading">
	<div class="flex flex-wrap items-end justify-between gap-3">
		<div>
			<h1 id="setup-heading" data-report-heading tabindex="-1" class={sectionHeadingClass}>
				Roster and IDs
			</h1>
			<p class="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
				Import both current rosters from one GGD2L profile, or complete any missing player,
				position, or OpenDota ID by hand. Positions belong to this team; hero pools belong to the
				global player and position.
			</p>
		</div>
		<span class={badgeManualClass}>Manual completion</span>
	</div>

	<div class={`${cardClass} mt-3 p-4 sm:p-5`}>
		<label class="sr-only" for="workspace-name">Workspace name</label>
		<input
			id="workspace-name"
			class={headingInputClass}
			value={store.workspace.name}
			autocomplete="off"
			onchange={commitWorkspaceName}
		/>
		<p class="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
			A no-login scouting report. Manual edits stay in this browser; only an explicit GGD2L import
			calls the server for cached public pages.
		</p>

		<div class="mt-4 border-t border-line-subtle pt-4">
			<h2 class="sr-only">Matchup header</h2>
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
						value={store.activeMatchup?.nextSeries?.label ?? ''}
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
