<script lang="ts">
	import './layout.css';
	import { resolve } from '$app/paths';
	import favicon from '#lib/assets/favicon.svg';
	import { appName, dota2Url, ggd2lUrl, openDotaUrl, planUrl, repositoryUrl } from '#lib';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<meta name="theme-color" content="#0b0f17" />
</svelte:head>

<div class="flex min-h-dvh flex-col">
	<a
		href="#main-content"
		class="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-md focus:bg-gold focus:px-4 focus:py-2 focus:font-display focus:text-sm focus:tracking-wider focus:text-page focus:uppercase"
	>
		Skip to content
	</a>

	<header class="sticky top-0 z-20 border-b border-line-subtle bg-page/85 backdrop-blur">
		<div class="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
			<div class="flex items-center gap-3">
				<a
					href={resolve('/')}
					class="flex items-center gap-3 rounded-md"
					aria-label="{appName} home"
				>
					<span
						class="grid size-9 place-items-center rounded-lg border border-gold/40 bg-gold/10 text-gold"
					>
						<svg
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="1.8"
							stroke-linecap="round"
							stroke-linejoin="round"
							class="size-5"
							aria-hidden="true"
						>
							<path d="M12 3 4.5 6v5.4c0 4.3 3 8.3 7.5 9.6 4.5-1.3 7.5-5.3 7.5-9.6V6L12 3Z" />
							<path d="m8.8 12.2 2.2 2.2 4.4-4.4" />
						</svg>
					</span>
					<span class="font-display text-lg font-semibold tracking-[0.16em] text-ink uppercase">
						{appName}
					</span>
				</a>
				<span
					class="hidden rounded-full border border-line px-2 py-0.5 font-display text-[0.65rem] tracking-[0.2em] text-muted uppercase sm:inline-flex"
				>
					Manual workspace
				</span>
			</div>

			<a
				href={repositoryUrl}
				class="flex items-center gap-1.5 rounded-md text-sm text-muted transition-colors hover:text-ink"
				rel="external noreferrer"
				target="_blank"
			>
				<span class="hidden sm:inline">GitHub</span>
				<span class="sr-only sm:hidden">Project on GitHub</span>
				<svg
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="1.8"
					stroke-linecap="round"
					stroke-linejoin="round"
					class="size-4"
					aria-hidden="true"
				>
					<path d="M7 17 17 7" />
					<path d="M8 7h9v9" />
				</svg>
			</a>
		</div>
	</header>

	<main id="main-content" tabindex="-1" class="flex-1">
		{@render children()}
	</main>

	<footer class="border-t border-line-subtle">
		<div class="mx-auto max-w-6xl px-4 py-6 text-sm text-muted sm:px-6">
			<p>
				{appName} is an independent fan project. Not affiliated with Valve or GGD2L. Public rosters come
				from GGD2L pages; match history and hero statistics come from OpenDota.
			</p>
			<nav
				aria-label="Project and data sources"
				class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2"
			>
				<a
					href={repositoryUrl}
					class="rounded-md text-info transition-colors hover:text-ink"
					rel="external noreferrer"
					target="_blank"
				>
					Source on GitHub
				</a>
				<a
					href={ggd2lUrl}
					class="rounded-md text-info transition-colors hover:text-ink"
					rel="external noreferrer"
					target="_blank"
				>
					GGD2L
				</a>
				<a
					href={openDotaUrl}
					class="rounded-md text-info transition-colors hover:text-ink"
					rel="external noreferrer"
					target="_blank"
				>
					OpenDota
				</a>
				<a
					href={dota2Url}
					class="rounded-md text-info transition-colors hover:text-ink"
					rel="external noreferrer"
					target="_blank"
				>
					Dota 2
				</a>
				<a
					href={planUrl}
					class="rounded-md text-info transition-colors hover:text-ink"
					rel="external noreferrer"
					target="_blank"
				>
					Implementation plan
				</a>
			</nav>
		</div>
	</footer>
</div>
