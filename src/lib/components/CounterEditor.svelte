<script lang="ts">
	import type { ManualReport } from '../recommendations/report';
	import { findHero, heroDisplayName } from '../domain/heroes';
	import type { WorkspaceStore } from '../state/workspace.svelte';
	import HeroSelect from './HeroSelect.svelte';
	import {
		badgeDangerClass,
		badgeInfoClass,
		badgeManualClass,
		buttonPrimaryClass,
		buttonSecondaryClass,
		cardClass,
		iconButtonClass,
		inputClass,
		labelClass
	} from './styles';

	let {
		store,
		report
	}: {
		store: WorkspaceStore;
		report: ManualReport;
	} = $props();

	const plannedOptions = $derived.by(() => {
		const seen: number[] = [];
		const options: { id: number; name: string }[] = [];

		for (const pool of report.plannedPicks) {
			for (const hero of pool.heroes) {
				if (seen.includes(hero.heroId)) continue;
				seen.push(hero.heroId);
				options.push({ id: hero.heroId, name: heroDisplayName(hero.heroId, hero.heroName) });
			}
		}

		return options;
	});

	const plannedHeroIds = $derived(plannedOptions.map((hero) => hero.id));
	const dangerHeroIds = $derived(report.dangerBans.map((ban) => ban.heroId));
	const manualCounterCount = $derived(
		report.protectGroups.reduce(
			(total, group) =>
				total + group.counters.filter((counter) => counter.source === 'manual').length,
			0
		)
	);
	const dataCounterCount = $derived(
		report.protectGroups.reduce(
			(total, group) =>
				total + group.counters.filter((counter) => counter.source === 'matchup').length,
			0
		)
	);

	let plannedHeroId = $state<number | ''>('');
	let enemyHeroId = $state<number | ''>('');
	let overridePlannedHeroId = $state<number | ''>('');
	let overrideEnemyHeroId = $state<number | ''>('');

	const duplicateCounter = $derived(
		plannedHeroId !== '' &&
			enemyHeroId !== '' &&
			report.protectGroups.some(
				(group) =>
					group.plannedHeroId === plannedHeroId &&
					group.counters.some((counter) => counter.enemyHeroId === enemyHeroId)
			)
	);

	const duplicateOverride = $derived(
		overridePlannedHeroId !== '' &&
			overrideEnemyHeroId !== '' &&
			report.overrides.some(
				(override) =>
					override.plannedHeroId === overridePlannedHeroId &&
					override.enemyHeroId === overrideEnemyHeroId
			)
	);

	function addCounter(): void {
		if (plannedHeroId === '' || enemyHeroId === '' || duplicateCounter) return;
		const planned = plannedOptions.find((hero) => hero.id === plannedHeroId);
		const enemy = findHero(enemyHeroId);
		store.addCounterRule(
			{ id: plannedHeroId, name: planned?.name },
			{ id: enemyHeroId, name: enemy?.name }
		);
		enemyHeroId = '';
	}

	function addOverride(): void {
		if (overridePlannedHeroId === '' || overrideEnemyHeroId === '' || duplicateOverride) return;
		const planned = plannedOptions.find((hero) => hero.id === overridePlannedHeroId);
		store.addCounterOverride(
			{ id: overridePlannedHeroId, name: planned?.name },
			{ id: overrideEnemyHeroId }
		);
		overrideEnemyHeroId = '';
	}
</script>

<section class={`${cardClass} p-4`} aria-labelledby="counter-rules-heading">
	<div class="flex flex-wrap items-start justify-between gap-3">
		<div>
			<h3 id="counter-rules-heading" class="font-display text-lg tracking-wide text-ink uppercase">
				Manual counter rules
			</h3>
			<p class="mt-1 max-w-2xl text-xs leading-relaxed text-muted">
				Manual counters are listed first, in your order, against the planned pick they threaten.
				Data-derived matchup counters follow with their games, adjusted deviation, and opponent
				likelihood. Manual rules are never removed by an override.
			</p>
		</div>
		<div class="flex flex-wrap gap-1.5">
			<span class={badgeManualClass}>{manualCounterCount} manual</span>
			<span class={badgeInfoClass}>{dataCounterCount} matchup data</span>
		</div>
	</div>

	{#if plannedOptions.length === 0}
		<p class="mt-4 rounded-lg border border-dashed border-line p-3 text-sm text-muted">
			Add at least one planned pick to create new counters. Existing protect bans and overrides stay
			listed below.
		</p>
	{:else}
		<div class="mt-4 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
			<label class="block">
				<span class={labelClass}>Planned hero</span>
				<select
					class={`${inputClass} mt-1`}
					value={plannedHeroId}
					onchange={(event) =>
						(plannedHeroId =
							event.currentTarget.value === '' ? '' : Number(event.currentTarget.value))}
				>
					<option value="">Choose a planned hero</option>
					{#each plannedOptions as hero (hero.id)}
						<option value={hero.id}>{hero.name}</option>
					{/each}
				</select>
			</label>

			<div>
				<HeroSelect
					id="protect-enemy-hero"
					label="Enemy counter"
					bind:value={enemyHeroId}
					placeholder="Choose an enemy hero"
				/>
			</div>

			<button
				type="button"
				class={buttonPrimaryClass}
				disabled={plannedHeroId === '' || enemyHeroId === '' || duplicateCounter}
				onclick={addCounter}
			>
				Add counter
			</button>
		</div>
		{#if duplicateCounter}
			<p class="mt-1 text-[0.68rem] text-muted">That counter is already in this list.</p>
		{/if}
	{/if}

	{#if report.protectGroups.length === 0}
		<p class="mt-4 rounded-lg border border-dashed border-line p-3 text-sm text-muted">
			{plannedOptions.length === 0
				? 'No protect bans are stored for this workspace.'
				: 'No protect bans yet. Add the first enemy counter above.'}
		</p>
	{:else}
		<div class="mt-4 space-y-3">
			{#each report.protectGroups as group (group.plannedHeroId)}
				<div class="rounded-lg border border-line-subtle bg-surface-raised/40 p-3">
					<div class="flex flex-wrap items-center gap-2">
						<h4 class="font-display text-base tracking-wide text-ink uppercase">
							Protect {group.plannedHeroName}
						</h4>
						<span class={badgeManualClass}>
							{group.counters.filter((counter) => counter.source === 'manual').length} manual ·
							{group.counters.filter((counter) => counter.source === 'matchup').length} data
						</span>
						{#if !plannedHeroIds.includes(group.plannedHeroId)}
							<span class="rounded-full border border-line px-2 py-0.5 text-[0.62rem] text-muted">
								Not in current picks
							</span>
						{/if}
					</div>

					<ol class="mt-2 space-y-2">
						{#each group.counters as counter, index (counter.ruleId)}
							{@const manualCount = group.counters.filter(
								(entry) => entry.source === 'manual'
							).length}
							<li class="rounded-md border border-line-subtle bg-surface/70 p-2">
								<div class="flex flex-wrap items-center gap-2">
									<span
										class="grid size-6 shrink-0 place-items-center rounded bg-info/15 font-display text-xs text-info"
										aria-hidden="true"
									>
										{index + 1}
									</span>
									<span class="min-w-0 flex-1 basis-32 text-sm font-medium break-words text-ink">
										{counter.enemyHeroName}
									</span>
									<span class={badgeManualClass}>
										{counter.source === 'manual' ? 'Manual' : 'Matchup data'}
									</span>
									{#if dangerHeroIds.includes(counter.enemyHeroId)}
										<span class={badgeDangerClass}>Also danger ban</span>
									{/if}

									{#if counter.source === 'manual'}
										<div class="flex items-center gap-1">
											<button
												type="button"
												class={iconButtonClass}
												disabled={index === 0}
												aria-label={`Move ${counter.enemyHeroName} counter up against ${group.plannedHeroName}`}
												onclick={() => store.moveCounterRule(counter.ruleId, 'up')}
											>
												<span aria-hidden="true">↑</span>
											</button>
											<button
												type="button"
												class={iconButtonClass}
												disabled={index === manualCount - 1}
												aria-label={`Move ${counter.enemyHeroName} counter down against ${group.plannedHeroName}`}
												onclick={() => store.moveCounterRule(counter.ruleId, 'down')}
											>
												<span aria-hidden="true">↓</span>
											</button>
											<button
												type="button"
												class={iconButtonClass}
												aria-label={`Remove ${counter.enemyHeroName} counter against ${group.plannedHeroName}`}
												onclick={() => store.removeCounterRule(counter.ruleId)}
											>
												<span aria-hidden="true">×</span>
											</button>
										</div>
									{:else}
										<div class="flex flex-wrap items-center gap-1.5">
											{#if counter.evidence}
												<span class={badgeManualClass}>
													{counter.evidence.confidence} sample
												</span>
											{/if}
											<button
												type="button"
												class={buttonSecondaryClass}
												aria-label={`Hide ${counter.enemyHeroName} as a data counter against ${group.plannedHeroName}`}
												onclick={() =>
													store.addCounterOverride(
														{ id: group.plannedHeroId, name: group.plannedHeroName },
														{ id: counter.enemyHeroId, name: counter.enemyHeroName }
													)}
											>
												Hide data counter
											</button>
										</div>
									{/if}
								</div>

								{#if counter.source === 'manual'}
									<label class="mt-1.5 block">
										<span class="sr-only">
											Note for {counter.enemyHeroName} countering {group.plannedHeroName}
										</span>
										<input
											class={`${inputClass} min-h-8 py-1 text-xs`}
											value={counter.note ?? ''}
											placeholder="Why it counters our pick (optional)"
											oninput={(event) =>
												store.updateCounterRuleNote(counter.ruleId, event.currentTarget.value)}
										/>
									</label>
								{:else if counter.evidence}
									<p class="mt-1.5 text-xs leading-relaxed text-muted">
										{counter.evidence.explanation}
									</p>
									{#if counter.evidence.warnings.length > 0}
										<ul class="mt-1 space-y-0.5 text-[0.68rem] leading-relaxed text-gold">
											{#each counter.evidence.warnings as warning (warning)}
												<li>{warning}</li>
											{/each}
										</ul>
									{/if}
								{:else if counter.note}
									<p class="mt-1.5 text-xs leading-relaxed text-muted">{counter.note}</p>
								{/if}
							</li>
						{/each}
					</ol>
				</div>
			{/each}
		</div>
	{/if}

	<div class="mt-5 border-t border-line-subtle pt-4">
		<div class="flex flex-wrap items-start justify-between gap-2">
			<div>
				<h4 class="font-display text-sm tracking-wide text-ink uppercase">
					Suppressed data counters
				</h4>
				<p class="mt-1 max-w-xl text-xs leading-relaxed text-muted">
					An override hides a matching data-derived counter once matchup data is available. It never
					removes a manual rule above.
				</p>
			</div>
			<span class={badgeManualClass}>Overrides</span>
		</div>

		{#if plannedOptions.length === 0}
			<p class="mt-3 rounded-lg border border-dashed border-line p-3 text-sm text-muted">
				Add a planned pick to create new overrides. Existing overrides stay listed below.
			</p>
		{:else}
			<div class="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
				<label class="block">
					<span class={labelClass}>Planned hero</span>
					<select
						class={`${inputClass} mt-1`}
						value={overridePlannedHeroId}
						onchange={(event) =>
							(overridePlannedHeroId =
								event.currentTarget.value === '' ? '' : Number(event.currentTarget.value))}
					>
						<option value="">Choose a planned hero</option>
						{#each plannedOptions as hero (hero.id)}
							<option value={hero.id}>{hero.name}</option>
						{/each}
					</select>
				</label>

				<div>
					<HeroSelect
						id="override-enemy-hero"
						label="Data counter to hide"
						bind:value={overrideEnemyHeroId}
						placeholder="Choose an enemy hero"
					/>
				</div>

				<button
					type="button"
					class={buttonSecondaryClass}
					disabled={overridePlannedHeroId === '' || overrideEnemyHeroId === '' || duplicateOverride}
					onclick={addOverride}
				>
					Add override
				</button>
			</div>

			{#if duplicateOverride}
				<p class="mt-1 text-[0.68rem] text-muted">That override already exists.</p>
			{/if}
		{/if}

		{#if report.overrides.length === 0}
			<p class="mt-3 text-xs text-muted">
				No overrides yet. Manual rules remain the only protect bans until provider data arrives.
			</p>
		{:else}
			<ul class="mt-3 space-y-2">
				{#each report.overrides as override (override.id)}
					<li class="rounded-md border border-line-subtle bg-surface/70 p-2">
						<div class="flex flex-wrap items-center gap-2">
							<span class="min-w-0 flex-1 text-xs text-muted">
								Hide <span class="text-ink">{heroDisplayName(override.enemyHeroId)}</span>
								vs {heroDisplayName(override.plannedHeroId)}
							</span>
							<span class={badgeManualClass}>Data only</span>
							<button
								type="button"
								class={`${iconButtonClass} size-7`}
								aria-label={`Remove override hiding ${heroDisplayName(override.enemyHeroId)}`}
								onclick={() => store.removeCounterOverride(override.id)}
							>
								<span aria-hidden="true">×</span>
							</button>
						</div>
						<label class="mt-1.5 block">
							<span class="sr-only">
								Note for hiding {heroDisplayName(override.enemyHeroId)} against
								{heroDisplayName(override.plannedHeroId)}
							</span>
							<input
								class={`${inputClass} min-h-8 py-1 text-xs`}
								value={override.note ?? ''}
								placeholder="Why this data counter is wrong (optional)"
								oninput={(event) =>
									store.updateCounterOverrideNote(override.id, event.currentTarget.value)}
							/>
						</label>
					</li>
				{/each}
			</ul>
		{/if}
	</div>
</section>
