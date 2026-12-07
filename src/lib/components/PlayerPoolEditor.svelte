<script lang="ts">
	import type { ManualReportHero, ManualReportPlayer } from '../recommendations/report';
	import { findHero, heroDisplayName } from '../domain/heroes';
	import type { RecommendationSource } from '../domain/workspace';
	import { positionLabel } from '../domain/positions';
	import type { WorkspaceStore } from '../state/workspace.svelte';
	import HeroSelect from './HeroSelect.svelte';
	import {
		badgeManualClass,
		buttonPrimaryClass,
		buttonSecondaryClass,
		cardClass,
		iconButtonClass,
		inputClass
	} from './styles';

	let {
		store,
		pool,
		mode
	}: {
		store: WorkspaceStore;
		pool: ManualReportPlayer;
		mode: 'plan' | 'scout';
	} = $props();

	let heroId = $state<number | ''>('');
	const activeHeroIds = $derived(pool.heroes.map((hero) => hero.heroId));
	const duplicate = $derived(heroId !== '' && activeHeroIds.includes(heroId));

	function sourceLabel(source: RecommendationSource): string {
		switch (source) {
			case 'manual':
				return 'Manual';
			case 'league':
				return 'League history';
			case 'pub':
				return 'Pub history';
			case 'matchup':
				return 'Matchup data';
		}
	}

	function addHero(): void {
		if (heroId === '') return;
		const hero = findHero(heroId);
		if (pool.membership.position === undefined) return;
		store.addPreference(pool.player.id, pool.membership.position, {
			id: heroId,
			name: hero?.name
		});
		heroId = '';
	}

	function addSupplement(hero: ManualReportHero): void {
		if (pool.membership.position === undefined) return;
		store.addPreference(pool.player.id, pool.membership.position, {
			id: hero.heroId,
			name: hero.heroName
		});
	}

	const modeLabel = $derived(mode === 'plan' ? 'Manual plan' : 'Manual scout');
</script>

<article class={`${cardClass} p-3.5`} aria-labelledby={`${mode}-${pool.player.id}-heading`}>
	<header class="flex flex-wrap items-center justify-between gap-2">
		<div class="min-w-0">
			<p class="font-display text-[0.65rem] tracking-[0.16em] text-gold uppercase">
				{positionLabel(pool.membership.position)}
			</p>
			<h3
				id={`${mode}-${pool.player.id}-heading`}
				class="truncate font-display text-lg tracking-wide text-ink uppercase"
			>
				{pool.player.name}
			</h3>
		</div>
		<div class="flex items-center gap-1.5">
			<span class={badgeManualClass}>{modeLabel}</span>
			<span class="text-xs text-muted">{pool.heroes.length} heroes</span>
		</div>
	</header>

	{#if pool.player.note}
		<p
			class="mt-2 rounded border border-line-subtle bg-surface-raised/40 px-2 py-1.5 text-xs text-muted"
		>
			{pool.player.note}
		</p>
	{/if}

	{#if pool.membership.position === undefined}
		<p class="mt-3 rounded-lg border border-dashed border-line p-3 text-sm text-muted">
			Assign a position in team setup before adding heroes.
		</p>
	{:else}
		{#if pool.heroes.length === 0}
			<p class="mt-3 rounded-lg border border-dashed border-line p-3 text-sm text-muted">
				{mode === 'plan'
					? 'No planned heroes yet. Add the first pick below.'
					: 'No scouted heroes yet. Add the opponent’s likely picks below.'}
			</p>
		{:else}
			<ol class="mt-3 space-y-2">
				{#each pool.heroes as hero, index (hero.preferenceId)}
					<li class="rounded-md border border-line-subtle bg-surface-raised/50 p-2">
						<div class="flex flex-wrap items-center gap-2">
							<span
								class="grid size-6 shrink-0 place-items-center rounded bg-gold/15 font-display text-xs text-gold"
								aria-hidden="true"
							>
								{index + 1}
							</span>
							<span class="min-w-0 flex-1 basis-32 text-sm font-medium break-words text-ink">
								{hero.heroName}
							</span>
							<span class={badgeManualClass}>{sourceLabel(hero.source)}</span>

							{#if hero.source === 'manual'}
								<div class="flex items-center gap-1">
									<button
										type="button"
										class={iconButtonClass}
										disabled={index === 0}
										aria-label={`Move ${hero.heroName} up for ${pool.player.name}`}
										onclick={() => store.movePreference(hero.preferenceId, 'up')}
									>
										<span aria-hidden="true">↑</span>
									</button>
									<button
										type="button"
										class={iconButtonClass}
										disabled={index === pool.heroes.length - 1}
										aria-label={`Move ${hero.heroName} down for ${pool.player.name}`}
										onclick={() => store.movePreference(hero.preferenceId, 'down')}
									>
										<span aria-hidden="true">↓</span>
									</button>
									<button
										type="button"
										class={iconButtonClass}
										aria-label={`Exclude ${hero.heroName} for ${pool.player.name}`}
										title="Exclude from the report"
										onclick={() => store.setPreferenceExcluded(hero.preferenceId, true)}
									>
										<span aria-hidden="true">⊘</span>
									</button>
									<button
										type="button"
										class={iconButtonClass}
										aria-label={`Remove ${hero.heroName} from ${pool.player.name}`}
										onclick={() => store.removePreference(hero.preferenceId)}
									>
										<span aria-hidden="true">×</span>
									</button>
								</div>
							{:else}
								<button
									type="button"
									class={`${buttonSecondaryClass} min-h-7 px-2 py-0.5 text-[0.68rem]`}
									onclick={() => addSupplement(hero)}
								>
									{mode === 'plan' ? 'Add to plan' : 'Add to scout'}
								</button>
							{/if}
						</div>

						{#if hero.source === 'manual'}
							<label class="mt-1.5 block">
								<span class="sr-only">
									Note for {hero.heroName} on {pool.player.name}
								</span>
								<input
									class={`${inputClass} min-h-8 py-1 text-xs`}
									value={hero.note ?? ''}
									placeholder="Note (optional)"
									oninput={(event) =>
										store.updatePreferenceNote(hero.preferenceId, event.currentTarget.value)}
								/>
							</label>
						{:else}
							<p class="mt-1.5 text-[0.68rem] leading-relaxed text-muted">
								{hero.note}
								<span class="block text-muted/80">
									Data candidate below the manual plan. Add it to make it authoritative.
								</span>
							</p>
						{/if}
					</li>
				{/each}
			</ol>
		{/if}

		<div class="mt-3 flex flex-wrap items-end gap-2">
			<div class="min-w-40 flex-1">
				<HeroSelect
					id={`${mode}-${pool.player.id}-hero`}
					label={mode === 'plan' ? 'Add planned hero' : 'Add scouted hero'}
					bind:value={heroId}
					placeholder="Choose a hero"
				/>
			</div>
			<button
				type="button"
				class={buttonPrimaryClass}
				disabled={heroId === '' || duplicate}
				onclick={addHero}
			>
				{mode === 'plan' ? 'Add pick' : 'Add hero'}
			</button>
		</div>
		{#if duplicate}
			<p class="mt-1 text-[0.68rem] text-muted">That hero is already active in this pool.</p>
		{/if}

		{#if pool.excluded.length > 0}
			<details class="mt-3 border-t border-line-subtle pt-2">
				<summary class="cursor-pointer text-xs text-muted hover:text-ink">
					Excluded heroes ({pool.excluded.length})
				</summary>
				<ul class="mt-2 space-y-1.5">
					{#each pool.excluded as hero (hero.id)}
						<li class="rounded border border-danger/20 bg-danger/5 px-2 py-1.5">
							<div class="flex flex-wrap items-center gap-2">
								<span class="min-w-0 flex-1 truncate text-xs text-muted line-through">
									{heroDisplayName(hero.heroId, hero.heroName)}
								</span>
								<span class={badgeManualClass}>Excluded</span>
								<button
									type="button"
									class={`${buttonSecondaryClass} min-h-7 px-2 py-0.5 text-[0.68rem]`}
									onclick={() => store.setPreferenceExcluded(hero.id, false)}
								>
									Restore
								</button>
								<button
									type="button"
									class={`${iconButtonClass} size-7`}
									aria-label={`Delete excluded hero ${heroDisplayName(hero.heroId, hero.heroName)}`}
									onclick={() => store.removePreference(hero.id)}
								>
									<span aria-hidden="true">×</span>
								</button>
							</div>
							{#if hero.note}
								<p class="mt-1 text-[0.68rem] text-muted">{hero.note}</p>
							{/if}
						</li>
					{/each}
				</ul>
			</details>
		{/if}
	{/if}
</article>

<style>
	summary::marker {
		color: var(--color-gold);
	}
</style>
