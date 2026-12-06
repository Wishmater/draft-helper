# Draft Helper

Pre-match scouting and ban planning for five-player Dota 2 drafts. The product and
architecture plan lives in [plan.md](https://github.com/Wishmater/draft-helper/blob/main/plan.md).

## Status

Foundation only. This build contains the SvelteKit application shell, the Tailwind
design tokens, a responsive placeholder page, and the project checks. Provider
integrations and the recommendation engine are intentionally not included yet.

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
- `src/lib/` — app metadata and future domain, provider, and recommendation modules
- `nix/` — development shell
