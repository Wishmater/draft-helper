<script lang="ts">
	import { DRAFT_POSITIONS, DRAFT_POSITION_LABELS } from '../domain/positions';
	import type { DraftPosition, WorkspacePlayer, WorkspaceSide } from '../domain/workspace';
	import type { WorkspaceStore } from '../state/workspace.svelte';
	import {
		buttonSecondaryClass,
		cardClass,
		iconButtonClass,
		inputClass,
		labelClass,
		nameInputClass
	} from './styles';

	let {
		store,
		side,
		title,
		description
	}: {
		store: WorkspaceStore;
		side: WorkspaceSide;
		title: string;
		description: string;
	} = $props();

	const entries = $derived(store.rosterFor(side));

	function commitName(player: WorkspacePlayer, event: Event): void {
		const input = event.currentTarget as HTMLInputElement;
		const name = input.value.trim();
		if (!name) {
			input.value = player.name;
			return;
		}
		store.updatePlayer(player.id, { name });
	}

	function commitPosition(
		membershipId: string,
		current: DraftPosition | undefined,
		event: Event
	): void {
		const position = Number((event.currentTarget as HTMLSelectElement).value);
		if (position >= 1 && position <= 5) {
			store.setMembershipPosition(membershipId, position as DraftPosition);
		} else {
			(event.currentTarget as HTMLSelectElement).value = current?.toString() ?? '';
		}
	}

	function commitGgd2l(player: WorkspacePlayer, event: Event): void {
		const value = (event.currentTarget as HTMLInputElement).value.trim();
		store.updatePlayer(player.id, { ggd2lPlayerId: value || undefined });
	}

	function commitOpenDota(player: WorkspacePlayer, event: Event): void {
		const input = event.currentTarget as HTMLInputElement;
		const value = input.value.trim();
		if (value === '') {
			store.updatePlayer(player.id, { openDotaAccountId: undefined });
			return;
		}

		const accountId = Number(value);
		if (!Number.isInteger(accountId) || accountId < 0) {
			input.value = player.openDotaAccountId?.toString() ?? '';
			return;
		}

		store.updatePlayer(player.id, { openDotaAccountId: accountId });
	}

	function commitNote(player: WorkspacePlayer, event: Event): void {
		store.updatePlayer(player.id, {
			note: (event.currentTarget as HTMLInputElement).value
		});
	}

	function ggd2lUrl(player: WorkspacePlayer): string {
		return `https://us.ggd2l.com/players/${encodeURIComponent(player.ggd2lPlayerId ?? '')}`;
	}

	function openDotaUrl(player: WorkspacePlayer): string {
		return `https://www.opendota.com/players/${player.openDotaAccountId ?? ''}`;
	}
</script>

<section class={`${cardClass} p-4`} aria-labelledby={`${side}-roster-heading`}>
	<div class="flex flex-wrap items-start justify-between gap-3">
		<div>
			<h3
				id={`${side}-roster-heading`}
				class="font-display text-lg tracking-wide text-ink uppercase"
			>
				{title}
			</h3>
			<p class="mt-1 max-w-md text-xs leading-relaxed text-muted">{description}</p>
		</div>
		<span class="rounded-full border border-line px-2 py-0.5 text-[0.62rem] text-muted">
			{entries.length} / 5 players
		</span>
	</div>

	{#if entries.length === 0}
		<p
			class="mt-4 rounded-lg border border-dashed border-line bg-surface-raised/40 p-3 text-sm text-muted"
		>
			No players yet. Add one to start this side of the matchup.
		</p>
	{:else}
		<ul class="mt-3 space-y-3">
			{#each entries as entry, index (entry.membership.id)}
				<li class="rounded-lg border border-line-subtle bg-surface-raised/40 p-3">
					<div
						class="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 sm:grid-cols-[minmax(0,1fr)_9rem_auto]"
					>
						<label class="block min-w-0">
							<span class={labelClass}>Player {index + 1} name</span>
							<input
								class={`${nameInputClass} mt-0.5`}
								value={entry.player.name}
								autocomplete="off"
								onchange={(event) => commitName(entry.player, event)}
							/>
						</label>

						<button
							type="button"
							class={`${iconButtonClass} mb-0.5 sm:order-3`}
							aria-label={`Remove ${entry.player.name} from ${title}`}
							onclick={() => store.removeMembership(entry.membership.id)}
						>
							<span aria-hidden="true">×</span>
						</button>

						<label class="col-span-2 block sm:order-2 sm:col-span-1">
							<span class={labelClass}>Position in this team</span>
							<select
								class={`${inputClass} mt-1`}
								value={entry.membership.position ?? ''}
								onchange={(event) =>
									commitPosition(entry.membership.id, entry.membership.position, event)}
							>
								{#if entry.membership.position === undefined}
									<option value="">Unassigned</option>
								{/if}
								{#each DRAFT_POSITIONS as position (position)}
									<option value={position}>
										P{position} · {DRAFT_POSITION_LABELS[position]}
									</option>
								{/each}
							</select>
						</label>
					</div>

					<details class="mt-2">
						<summary class="cursor-pointer text-xs text-muted hover:text-ink">
							GGD2L / OpenDota IDs and note
						</summary>
						<div class="mt-2 grid gap-2 sm:grid-cols-2">
							<label class="block">
								<span class={labelClass}>GGD2L player ID</span>
								<input
									class={`${inputClass} mt-1`}
									value={entry.player.ggd2lPlayerId ?? ''}
									autocomplete="off"
									spellcheck="false"
									onchange={(event) => commitGgd2l(entry.player, event)}
								/>
							</label>

							<label class="block">
								<span class={labelClass}>OpenDota account ID</span>
								<input
									class={`${inputClass} mt-1`}
									type="number"
									inputmode="numeric"
									min="0"
									step="1"
									value={entry.player.openDotaAccountId ?? ''}
									onchange={(event) => commitOpenDota(entry.player, event)}
								/>
							</label>

							<label class="block sm:col-span-2">
								<span class={labelClass}>Player note</span>
								<input
									class={`${inputClass} mt-1`}
									value={entry.player.note ?? ''}
									placeholder="Optional scouting note"
									oninput={(event) => commitNote(entry.player, event)}
								/>
							</label>
						</div>

						{#if entry.player.ggd2lPlayerId || entry.player.openDotaAccountId !== undefined}
							<div class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
								{#if entry.player.ggd2lPlayerId}
									<a
										class="text-info hover:text-ink"
										href={ggd2lUrl(entry.player)}
										target="_blank"
										rel="external noreferrer"
									>
										GGD2L profile ↗
									</a>
								{/if}
								{#if entry.player.openDotaAccountId !== undefined}
									<a
										class="text-info hover:text-ink"
										href={openDotaUrl(entry.player)}
										target="_blank"
										rel="external noreferrer"
									>
										OpenDota profile ↗
									</a>
								{/if}
							</div>
						{/if}
					</details>
				</li>
			{/each}
		</ul>
	{/if}

	{#if entries.length < 5}
		<button
			type="button"
			class={`${buttonSecondaryClass} mt-3`}
			onclick={() => store.addPlayer(side)}
		>
			<span aria-hidden="true">+</span>
			Add {side === 'us' ? 'teammate' : 'opponent'}
		</button>
	{:else}
		<p class="mt-3 text-xs text-muted">Five-player roster complete.</p>
	{/if}

	{#if side === 'opponent' && entries.length > 0}
		<p class="mt-3 border-t border-line-subtle pt-2 text-[0.68rem] text-muted">
			Danger bans come from the ordered hero lists you add in the opponent scout below.
		</p>
	{/if}
</section>

<style>
	summary::marker {
		color: var(--color-gold);
	}
</style>
