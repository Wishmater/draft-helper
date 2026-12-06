# Draft Helper

Pre-match scouting and ban planning for five-player Dota 2 drafts. The product and
architecture plan lives in [plan.md](https://github.com/Wishmater/draft-helper/blob/main/plan.md).

## Status

Foundation, GGD2L parser spike, the complete manual report workflow, and the
shared OpenDota provider cache. This build contains the SvelteKit application
shell, the Tailwind design tokens, the normalized domain types, a tested HTML
parser for public GGD2L player, team, and match pages, a versioned local workspace
schema, a typed OpenDota client with validation/timeouts/rate-limit handling, and
a Neon Postgres + Drizzle cache for player history and hero constants.

The home page remains a no-login manual workspace: rosters and positions, ordered
pick pools, exclusions, opponent scouting, danger bans, manual protect bans,
overrides, notes, and browser-local persistence. GGD2L auto-import, inferred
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

## Configuration

Copy `.env.example` to `.env` and fill in the server-only value:

- `DATABASE_URL` — Neon Postgres connection string. Use the pooled connection
  string and keep `sslmode=require`. Never expose it through a `PUBLIC_` variable.

The manual workspace does not read `DATABASE_URL` and does not call OpenDota. If
the variable is omitted, the provider uses a process-local memory cache so local
development and tests still work; that fallback is not shared across serverless
instances, so deployed environments should set `DATABASE_URL`.

## Database setup and migrations

1. Create a Neon project and database (or use an existing Postgres database).
2. Put its pooled connection string in `DATABASE_URL`.
3. Apply the committed migrations:

   ```sh
   DATABASE_URL=postgresql://... npm run db:migrate
   ```

   If the variable is already exported or present in `.env` for your shell, plain
   `npm run db:migrate` is enough.

4. After changing `src/lib/server/storage/db/schema.ts`, generate a migration and
   commit both the SQL file and its metadata:

   ```sh
   npm run db:generate
   ```

Migrations live in `drizzle/`, configuration lives in `drizzle.config.ts`, and the
shared cache table is `provider_cache`.

## Provider cache and OpenDota

- Player match windows are fresh for 6 hours; hero constants are fresh for 7 days.
- Repeated fresh requests are served from the cache. Concurrent requests for the
  same key are coalesced.
- If OpenDota is rate-limited or unavailable, the last cached payload is returned
  with `stale: true` and its original `fetchedAt` timestamp.
- Requests time out after 10 seconds and share a limit of 4 concurrent calls.
  HTTP 429 responses become a typed rate-limit error with `retryAfterSeconds`.
- OpenDota's documented unauthenticated budget is 60 calls/minute and 3,000
  calls/day. Caching is a requirement, not an optimization.
- Known league match ids and non-public/custom lobbies are removed from pub
  aggregates so a league game is not counted again as a pub game.

## Commands

```sh
npm run check        # svelte-check
npm run lint         # Prettier check + ESLint
npm run format       # write Prettier formatting
npm test             # Vitest (single run)
npm run build        # production build with the Vercel adapter
npm run db:generate  # generate a Drizzle migration from schema.ts
npm run db:migrate   # apply committed migrations to DATABASE_URL
```

## Stack

- SvelteKit + TypeScript
- Tailwind CSS v4, with self-hosted Oswald display headings
- `@sveltejs/adapter-vercel`
- Neon Postgres, Drizzle ORM, and Drizzle Kit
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
- `src/lib/server/providers/opendota/` — typed client, validation, and history normalization
- `src/lib/server/storage/db/` — Drizzle schema, Neon connection, cache store, and cache policy
- `drizzle/` — committed SQL migrations and Drizzle metadata
- `src/lib/` — app metadata
- `nix/` — development shell
