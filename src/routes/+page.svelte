<script lang="ts">
	import { resolve } from '$app/paths';
	import { appDescription, appName, planUrl } from '#lib';

	const positions = ['Carry', 'Mid', 'Offlane', 'Support', 'Hard support'];

	const features = [
		{
			title: 'Our planned picks',
			body: 'Order every teammate’s hero pool by position. Manual order is authoritative; imported history only fills the gaps.',
			tag: 'Manual first'
		},
		{
			title: 'Danger bans',
			body: 'Rank the heroes opponents actually win on, with league and pub samples kept separate and low samples labelled.',
			tag: 'Player evidence'
		},
		{
			title: 'Protect bans',
			body: 'Find enemy counters to your planned picks, with your manual counter rules ahead of any matchup data.',
			tag: 'Rules first'
		}
	];

	const foundationChecks = [
		'SvelteKit + TypeScript',
		'Tailwind design tokens',
		'Vitest unit tests',
		'ESLint + Prettier checks'
	];
</script>

<svelte:head>
	<title>{appName} — Dota 2 draft preparation</title>
	<meta name="description" content={appDescription} />
</svelte:head>

<section class="mx-auto max-w-6xl px-4 pt-14 pb-16 sm:px-6 sm:pt-20 sm:pb-24">
	<div class="grid items-center gap-12 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.8fr)] lg:gap-16">
		<div>
			<p class="flex items-center gap-2 font-display text-xs tracking-[0.22em] text-gold uppercase">
				<span class="h-px w-6 bg-gold/70" aria-hidden="true"></span>
				Dota 2 · pre-draft scouting
			</p>

			<h1
				class="mt-4 font-display text-4xl leading-[1.05] font-semibold tracking-tight text-balance text-ink uppercase sm:text-5xl lg:text-6xl"
			>
				Know the draft <span class="text-gold">before</span> the first ban.
			</h1>

			<p class="mt-5 max-w-xl text-base leading-relaxed text-pretty text-muted sm:text-lg">
				A free, mobile-friendly scouting report for five-player drafts: your ordered hero pools, the
				opponents’ danger heroes, and the counters you need to protect against.
			</p>

			<div class="mt-8 flex flex-wrap items-center gap-3">
				<a
					href={planUrl}
					class="inline-flex items-center gap-2 rounded-lg bg-gold px-4 py-2.5 font-display text-sm font-semibold tracking-wider text-page uppercase transition-colors hover:bg-gold/90"
					rel="external noreferrer"
					target="_blank"
				>
					Read the plan
					<svg
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						class="size-4"
						aria-hidden="true"
					>
						<path d="M5 12h14" />
						<path d="m13 6 6 6-6 6" />
					</svg>
				</a>
				<a
					href={resolve('/#report')}
					class="inline-flex items-center gap-2 rounded-lg border border-line bg-surface/60 px-4 py-2.5 font-display text-sm tracking-wider text-ink uppercase transition-colors hover:border-muted/60 hover:bg-surface-raised"
				>
					Explore the report
				</a>
			</div>

			<p class="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
				<span class="inline-flex items-center gap-1.5">
					<span class="size-1.5 rounded-full bg-success" aria-hidden="true"></span>
					No login required
				</span>
				<span class="inline-flex items-center gap-1.5">
					<span class="size-1.5 rounded-full bg-gold" aria-hidden="true"></span>
					Manual rules always win
				</span>
			</p>
		</div>

		<div class="relative mx-auto w-full max-w-md" aria-hidden="true">
			<div class="absolute -inset-6 rounded-[2rem] bg-gold/5 blur-2xl"></div>
			<div
				class="relative rounded-2xl border border-line bg-surface/95 p-4 shadow-2xl shadow-black/40 sm:p-5"
			>
				<div class="flex items-start justify-between gap-4 border-b border-line-subtle pb-3">
					<div>
						<p class="font-display text-[0.65rem] tracking-[0.2em] text-muted uppercase">
							Matchup report
						</p>
						<p class="mt-0.5 font-display text-lg tracking-wide text-ink uppercase">
							Our team <span class="text-muted">vs</span> Opponent
						</p>
					</div>
					<span
						class="rounded-full border border-gold/30 bg-gold/10 px-2 py-0.5 font-display text-[0.6rem] tracking-[0.18em] text-gold uppercase"
					>
						Preview
					</span>
				</div>

				<div class="mt-4 space-y-2.5">
					{#each positions as position (position)}
						<div class="flex items-center gap-3">
							<span class="w-24 shrink-0 text-[0.68rem] tracking-wide text-muted uppercase">
								{position}
							</span>
							<div class="grid flex-1 grid-cols-3 gap-1.5">
								{#each [0, 1, 2] as slot (slot)}
									<div
										class="grid h-7 place-items-center rounded border border-dashed border-line bg-surface-raised text-[0.65rem] text-muted/70"
									>
										{slot + 1}
									</div>
								{/each}
							</div>
						</div>
					{/each}
				</div>

				<div class="mt-4 grid grid-cols-2 gap-3 border-t border-line-subtle pt-4">
					<div>
						<p class="flex items-center gap-1.5 text-[0.65rem] tracking-wide text-muted uppercase">
							<span class="size-1.5 rounded-full bg-danger"></span>
							Danger bans
						</p>
						<div class="mt-2 grid grid-cols-4 gap-1.5">
							{#each [0, 1, 2, 3] as slot (slot)}
								<div
									class="grid aspect-square place-items-center rounded-full border border-danger/30 bg-danger/5 text-[0.6rem] text-danger/70"
								>
									?
								</div>
							{/each}
						</div>
					</div>
					<div>
						<p class="flex items-center gap-1.5 text-[0.65rem] tracking-wide text-muted uppercase">
							<span class="size-1.5 rounded-full bg-info"></span>
							Protect bans
						</p>
						<div class="mt-2 grid grid-cols-4 gap-1.5">
							{#each [0, 1, 2, 3] as slot (slot)}
								<div
									class="grid aspect-square place-items-center rounded-full border border-info/30 bg-info/5 text-[0.6rem] text-info/70"
								>
									?
								</div>
							{/each}
						</div>
					</div>
				</div>
			</div>
		</div>
	</div>
</section>

<section
	id="report"
	aria-labelledby="report-heading"
	class="border-t border-line-subtle bg-page/40"
>
	<div class="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-18">
		<div class="max-w-2xl">
			<p class="font-display text-xs tracking-[0.22em] text-muted uppercase">The report</p>
			<h2
				id="report-heading"
				class="mt-2 font-display text-2xl tracking-wide text-ink uppercase sm:text-3xl"
			>
				One plan, three decisions
			</h2>
			<p class="mt-3 text-muted">
				Every recommendation keeps its source visible and leaves the final call with the team.
			</p>
		</div>

		<div class="mt-8 grid gap-4 md:grid-cols-3">
			{#each features as feature, index (feature.title)}
				<article
					class="relative overflow-hidden rounded-2xl border border-line-subtle bg-surface/70 p-5 transition-colors hover:border-line hover:bg-surface"
				>
					<div
						class="absolute inset-x-0 top-0 h-px bg-linear-to-r from-transparent via-gold/60 to-transparent"
					></div>
					<div class="flex items-center justify-between gap-3">
						<span class="font-display text-sm text-gold">0{index + 1}</span>
						<span
							class="rounded-full border border-line px-2 py-0.5 text-[0.6rem] tracking-wider text-muted uppercase"
						>
							{feature.tag}
						</span>
					</div>
					<h3 class="mt-4 font-display text-lg tracking-wide text-ink uppercase">
						{feature.title}
					</h3>
					<p class="mt-2 text-sm leading-relaxed text-muted">{feature.body}</p>
				</article>
			{/each}
		</div>
	</div>
</section>

<section aria-labelledby="foundation-heading" class="border-t border-line-subtle">
	<div class="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-16">
		<div
			class="rounded-2xl border border-line bg-surface/60 p-6 sm:p-8 lg:flex lg:items-center lg:justify-between lg:gap-10"
		>
			<div class="max-w-2xl">
				<p class="font-display text-xs tracking-[0.22em] text-success uppercase">
					Foundation build
				</p>
				<h2
					id="foundation-heading"
					class="mt-2 font-display text-2xl tracking-wide text-ink uppercase"
				>
					The shell is ready
				</h2>
				<p class="mt-3 text-sm leading-relaxed text-muted">
					This build covers the application foundation, design tokens, and project checks. Rosters,
					hero pools, and ban rules arrive next; no provider integration or recommendation logic is
					included yet.
				</p>
			</div>

			<ul class="mt-6 grid gap-2 sm:grid-cols-2 lg:mt-0 lg:shrink-0">
				{#each foundationChecks as check (check)}
					<li class="flex items-center gap-2 text-sm text-ink">
						<svg
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2.2"
							stroke-linecap="round"
							stroke-linejoin="round"
							class="size-4 shrink-0 text-success"
							aria-hidden="true"
						>
							<path d="m5 12 4.5 4.5L19 7" />
						</svg>
						{check}
					</li>
				{/each}
			</ul>
		</div>
	</div>
</section>
