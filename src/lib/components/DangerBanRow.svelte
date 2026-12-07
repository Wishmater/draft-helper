<script lang="ts">
	import { positionLabel } from '../domain/positions';
	import type { ManualDangerBan } from '../recommendations/report';
	import type { DangerPlayerContribution } from '../recommendations/history';
	import { badgeDangerClass, badgeGoldClass, badgeManualClass } from './styles';

	let {
		ban,
		index,
		alsoProtect = false
	}: {
		ban: ManualDangerBan;
		index: number;
		alsoProtect?: boolean;
	} = $props();

	const evidence = $derived(ban.evidence);
	const contributors = $derived(evidence?.players ?? []);

	function record(games: number | undefined, wins: number | undefined): string {
		if (!games) return 'no games';
		const safeWins = wins ?? 0;
		return `${games} game(s), ${safeWins}-${games - safeWins}`;
	}

	function dateLabel(value: string | undefined): string {
		if (!value) return 'date unknown';
		const date = new Date(value);
		if (Number.isNaN(date.getTime())) return 'date unknown';
		return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
	}

	function confidenceClass(confidence: string | undefined): string {
		if (confidence === 'high') return badgeDangerClass;
		if (confidence === 'medium') return badgeGoldClass;
		return badgeManualClass;
	}

	function sourceLabel(source: string): string {
		if (source === 'team') return 'Current-team';
		if (source === 'league') return 'League';
		if (source === 'pub') return 'Pub';
		return 'Mixed';
	}

	function contributorRole(player: DangerPlayerContribution): string {
		const parts = [positionLabel(player.position)];
		if (player.teamName) parts.push(player.teamName);
		if (player.currentTeamLeagueGames > 0) {
			parts.push(`${player.currentTeamLeagueGames} current-team league`);
		}
		return parts.join(' · ');
	}
</script>

<li class="p-3">
	<div class="flex flex-wrap items-center gap-2">
		<span
			class="grid size-7 shrink-0 place-items-center rounded-full bg-danger/15 font-display text-xs text-danger"
			aria-hidden="true"
		>
			{index + 1}
		</span>
		<div class="min-w-0 flex-1">
			<p class="text-sm font-medium break-words text-ink">{ban.heroName}</p>
			<p class="text-xs text-muted">
				{ban.playerName}
				<span class="mx-1 text-line" aria-hidden="true">·</span>
				{positionLabel(ban.position)}
			</p>
		</div>
		<span class={ban.source === 'manual' ? badgeManualClass : badgeGoldClass}>
			{ban.source === 'manual' ? 'Manual scout' : 'Data-derived'}
		</span>
		{#if evidence}
			<span class={confidenceClass(evidence.confidence)}>{evidence.confidence} confidence</span>
			<span class={badgeManualClass}>{sourceLabel(evidence.source)} evidence</span>
		{/if}
		{#if alsoProtect}
			<span class={badgeGoldClass}>Also protect ban</span>
		{/if}
	</div>

	{#if ban.note}
		<p class="mt-1 text-xs leading-relaxed text-muted">{ban.note}</p>
	{/if}

	{#if evidence}
		<div class="mt-2 grid gap-1 text-[0.68rem] leading-relaxed text-muted sm:grid-cols-2">
			<p>
				<span class="text-ink">League player-games:</span>
				{record(evidence.league.games, evidence.league.wins)}
				<span class="text-muted/80">· last {dateLabel(evidence.league.lastPlayedAt)}</span>
			</p>
			<p>
				<span class="text-ink">Pub player-games:</span>
				{record(evidence.pub.games, evidence.pub.wins)}
				<span class="text-muted/80">· last {dateLabel(evidence.pub.lastPlayedAt)}</span>
			</p>
			{#if evidence.team}
				<p class="sm:col-span-2">
					<span class="text-ink">Opponent team draft:</span>
					{evidence.team.picks} pick(s), {evidence.team.bans} ban(s) in {evidence.team.games} game(s)
					{#if evidence.team.headToHeadGames > 0}
						· {evidence.team.headToHeadGames} head-to-head
					{/if}
				</p>
			{/if}
			{#if evidence.sample.players > 0}
				<p class="sm:col-span-2">
					<span class="text-ink">Player coverage:</span>
					{evidence.sample.players} opponent(s)
					{#if evidence.sample.teams > 0}
						· {evidence.sample.teams} team(s)
					{/if}
				</p>
			{/if}
		</div>

		{#if contributors.length > 0}
			<ul class="mt-2 space-y-1">
				{#each contributors as player (player.playerId)}
					<li
						class="rounded border border-line-subtle bg-surface-raised/40 px-2 py-1 text-[0.68rem]"
					>
						<p class="text-ink">
							{player.playerName}
							<span class="text-muted"> · {contributorRole(player)}</span>
						</p>
						<p class="text-muted">
							League player-games {record(player.leagueGames, player.leagueWins)} · Pub player-games
							{record(player.pubGames, player.pubWins)}
							{#if player.roleGames > 0}
								· {player.roleGames} game(s) at this position
							{:else}
								· role unconfirmed
							{/if}
						</p>
						{#if player.warnings.length > 0}
							<p class="text-gold">{player.warnings.join(' ')}</p>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}

		{#if evidence.warnings.length > 0}
			<ul class="mt-2 space-y-0.5 text-[0.68rem] text-gold">
				{#each evidence.warnings as warning (warning)}
					<li>{warning}</li>
				{/each}
			</ul>
		{/if}
	{/if}
</li>
