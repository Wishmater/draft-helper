# Draft Helper

Pre-match scouting and ban planning for five-player Dota 2 drafts. The product and
architecture plan lives in [plan.md](https://github.com/Wishmater/draft-helper/blob/main/plan.md).

## Status

Foundation and GGD2L parser spike. This build contains the SvelteKit
application shell, the Tailwind design tokens, a responsive placeholder page, the
normalized domain types, and a tested HTML parser for public GGD2L player, team,
and match pages. Live provider clients, persistence, and the recommendation engine
are intentionally not included yet.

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
- `src/lib/domain/` — normalized player, team, series, match, and hero-stat types
- `src/lib/server/providers/ggd2l/` — provider interface, public-page parsers, and fixtures
- `src/lib/` — app metadata and future recommendation and storage modules
- `nix/` — development shell
