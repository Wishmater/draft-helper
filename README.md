# Draft Helper

Pre-match scouting and ban planning for five-player Dota 2 drafts. The product and
architecture plan lives in [plan.md](https://github.com/Wishmater/draft-helper/blob/main/plan.md).

## Status

Foundation, GGD2L parser spike, and the complete manual report workflow. This
build contains the SvelteKit application shell, the Tailwind design tokens, the
normalized domain types, a tested HTML parser for public GGD2L player, team, and
match pages, and a versioned local workspace schema. The home page is now a
no-login manual workspace: rosters and positions, ordered pick pools, exclusions,
opponent scouting, danger bans, manual protect bans, overrides, notes, and
browser-local persistence. Live provider clients, GGD2L auto-import, inferred
scoring, accounts, and live drafting are intentionally not included yet.

## Development

The project has a Nix flake with Node.js 24:

```sh
nix develop
npm install
npm run dev
```

If you already have Node.js 24 and npm available, `npm install && npm run dev` works
without Nix.

## Commands

```sh
npm run check    # svelte-check
npm run lint     # Prettier check + ESLint
npm run format   # write Prettier formatting
npm test         # Vitest (single run)
npm run build    # production build with the Vercel adapter
```

## Stack

- SvelteKit + TypeScript
- Tailwind CSS v4, with self-hosted Oswald display headings
- `@sveltejs/adapter-vercel`
- Vitest, ESLint, and Prettier

## Layout

- `src/routes/` — layout, global tokens, and the manual workspace/report page
- `src/lib/components/` — roster, hero-pool, and counter editors plus shared styles
- `src/lib/domain/` — normalized provider types, manual workspace schema, local hero catalogue
- `src/lib/recommendations/` — pure manual resolution and the manual report view model
- `src/lib/workspace/` — pure manual workspace edits (order, exclusions, counters)
- `src/lib/state/` — the reactive browser workspace store
- `src/lib/storage/local/` — versioned anonymous workspace serialization and `localStorage`
- `src/lib/server/providers/ggd2l/` — provider interface, public-page parsers, and fixtures
- `src/lib/` — app metadata
- `nix/` — development shell
