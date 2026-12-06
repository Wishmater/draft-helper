# Draft Helper

Pre-match scouting and ban planning for five-player Dota 2 drafts. The product and
architecture plan lives in [plan.md](https://github.com/Wishmater/draft-helper/blob/main/plan.md).

## Status

Foundation, GGD2L parser spike, and manual workspace persistence. This build
contains the SvelteKit application shell, the Tailwind design tokens, a responsive
placeholder page, the normalized domain types, a tested HTML parser for public GGD2L
player, team, and match pages, and a versioned local workspace schema with pure
manual preference and counter resolution. Live provider clients, the report UI, and
data-assisted recommendations are intentionally not included yet.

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

- `src/routes/` — layout, global tokens, and the placeholder home page
- `src/lib/domain/` — normalized provider types and the persisted workspace schema
- `src/lib/recommendations/` — pure manual preference and counter resolution
- `src/lib/storage/local/` — versioned anonymous workspace serialization and `localStorage`
- `src/lib/server/providers/ggd2l/` — provider interface, public-page parsers, and fixtures
- `src/lib/` — app metadata
- `nix/` — development shell
