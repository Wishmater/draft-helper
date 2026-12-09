# Draft Helper

Pre-match scouting and ban planning for five-player Dota 2 drafts. The product and
architecture plan lives in [plan.md](https://github.com/Wishmater/draft-helper/blob/main/plan.md).

## Status

The complete pre-match scouting milestone: the manual report workflow, the
one-ID GGD2L roster import, durable league history, evidence-assisted
preferences and danger bans, baseline-adjusted matchup protect bans, and the
Task 09 production-hardening pass. This build contains the SvelteKit application
shell, the Tailwind design tokens, normalized domain types, a tested HTML parser
for public GGD2L player, team, and match pages, a versioned local workspace
schema, a typed OpenDota client with validation/timeouts/rate-limit handling,
and a PostgreSQL + Drizzle store for both refetchable provider pages and durable
league records. Local development uses persistent PGlite; Vercel uses Neon.

The home page remains a no-login workspace. It stores global player identities,
competition contexts, team-specific memberships and positions, ordered per-player
and per-position hero pools, exclusions, opponent scouting, danger bans, manual
protect bans, overrides, notes, and browser-local persistence. One explicit GGD2L
import fills both current rosters and source IDs. A narrow server-side sync can
then store complete league games, participants, results, and ordered pick/ban
actions in PGlite/Neon. An explicit evidence refresh then adds history-based
preference supplements, ranked danger bans, and matchup-derived protect bans
without changing manual order. Accounts and live drafting remain out of scope.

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

The provider cache has an explicit backend:

- Outside Vercel the default is `pglite`, persisted at
  `.cache/draft-helper/pglite` (gitignored). Override the directory with
  `PGLITE_DATA_DIR`.
- On Vercel the default is `neon` and requires `DATABASE_URL`.
- `PROVIDER_CACHE_BACKEND` can explicitly select `pglite`, `neon`, or `memory`.
  `memory` is process-local and intended only for tests or short-lived local use.

`DATABASE_URL` is server-only. Use the pooled Neon connection string and keep
`sslmode=require`; never expose it through a `PUBLIC_` variable. Selecting Neon
without `DATABASE_URL` fails with a clear configuration error. PGlite is rejected
on Vercel because the deployed filesystem is not persistent.

Production values are exactly:

| Variable                 | Required value                                       | Scope             |
| ------------------------ | ---------------------------------------------------- | ----------------- |
| `PROVIDER_CACHE_BACKEND` | `neon`                                               | Server only       |
| `DATABASE_URL`           | Neon pooled connection string with `sslmode=require` | Server only       |
| `PGLITE_DATA_DIR`        | Do not set in production                             | Local PGlite only |

Vercel sets `VERCEL=1` automatically; that is how the backend defaults to Neon.
No `PUBLIC_` database variable, API key, or Steam credential exists in this
build.

Vite and Drizzle Kit load a local `.env`. If that file sets
`PROVIDER_CACHE_BACKEND=neon`, local commands use Neon instead of PGlite, so use
`PROVIDER_CACHE_BACKEND=pglite npm run dev` / `... npm run db:migrate` when you
want to stay entirely local. Never commit `.env`; only `.env.example` belongs in
the repository.

The manual workspace does not read the cache backend or call OpenDota, so it keeps
working without PGlite files, a database, or provider credentials. A GGD2L import
uses the same explicit cache backend for its public HTML pages.

## GGD2L roster import

- Paste a bare GGD2L player id or a public `https://us.ggd2l.com/players/<id>`
  profile URL into the setup panel.
- The server reads the player page, current team, next-series page, opponent
  team, and one page per roster member to find source/OpenDota ids. That is at
  most 14 targeted public-page requests, concurrency 4, with a 10-second timeout.
- Player, team, and match pages are cached for 15 minutes in the shared
  PGlite/Neon cache. Repeating an import within that window makes no upstream
  requests; an upstream failure can serve the last cached page as stale.
- Only public routes are addressable. `/api`, `/admin`, `/me`, and other
  `robots.txt` disallows cannot be requested through the importer.
- Players are global identities. Positions and roster membership belong to a
  team inside a competition context, while manual hero pools are per player and
  position and follow that player across teams.
- Imports are non-destructive: they upsert only the imported context's
  memberships, preserve manual names/notes/positions/preferences/counters/
  overrides, and keep other saved contexts untouched. A missing opponent,
  season, changed markup, or missing OpenDota id returns partial warnings and the
  roster editors remain available for manual completion.
- Full match-level league history is deliberately not stored in `localStorage`.
  The browser keeps roster/context/series references; completed matches, players,
  results, and ordered draft actions are written to PGlite/Neon by the bounded
  `POST /api/league/sync` endpoint documented below.

The local workspace schema is version 3. Loading a schema-2 workspace migrates
each old side/position into an initial manual context membership without deleting
existing players, notes, preferences, counters, overrides, or GGD2L/OpenDota ids.

## Durable league history

Task 06B stores league games as application data instead of a browser blob or an
expiring provider-cache row:

- `league_contexts` — one GGD2L season/competition identity.
- `league_teams` — team identities scoped to a context.
- `league_players` — global OpenDota account identities shared across teams and
  contexts.
- `league_series` and `league_series_teams` — GGD2L series pages and their teams.
- `league_matches` — completed OpenDota games with time, result, scores, source
  ids/URLs, team associations, and explicit warning JSON.
- `league_match_players` — participating account/player, team, side, hero, lane,
  estimated position, and win/loss evidence.
- `league_draft_actions` — ordered pick/ban action, hero, side, and team.

Source identities are unique per context, so re-importing a match updates its
match, participant, and action rows instead of duplicating them. Child rows
absent from a smaller corrected re-import are removed rather than left behind.
The same GGD2L series or OpenDota match id imported into another context remains
a separate record. Wins and losses are retained as evidence only; no draft
causation is claimed.

PGlite and the Neon HTTP driver do not share a usable interactive transaction
interface, so a match is written with `childrenComplete = false`, its child rows
are reconciled, and only then is the marker flipped to true. A failed write is
therefore exposed as incomplete to queries, excluded from team/player/head-to-head
samples, and re-fetched by the next sync instead of being treated as a complete
sample.

The GGD2L import panel exposes an explicit **Sync league history** action after a
successful import. It sends the imported context/team/series references plus the
player id fallback and shows stored/skipped counts, request counts, and partial
warnings. The sync is never automatic and does not alter the browser workspace.

`POST /api/league/sync` accepts only GGD2L ids from a Task 06A import (or one
player id for server-side discovery):

```json
{
	"context": { "sourceId": "season-id", "name": "Season 2" },
	"team": { "sourceId": "team-id" },
	"series": [{ "id": "series-id", "status": "completed" }],
	"maxSeries": 10
}
```

or `{ "playerId": "player-id" }`. It never accepts arbitrary URLs or reads
browser `localStorage`. A sync walks at most 10 series pages and 20 linked
OpenDota matches, reuses the 15-minute GGD2L cache and 6-hour OpenDota match
cache, and stops immediately on an OpenDota rate limit. Completed matches already
stored with draft actions are skipped unless `forceMatches: true` is sent.

Narrow query helpers in
`src/lib/server/storage/db/league-queries.ts` return:

- current-team history and recency/sample metadata for one competition context;
- global-player league history across teams and contexts, with hero aggregates;
- previous head-to-heads with ordered draft actions;
- one full match's participants, ordered actions, and complete/incomplete flag;
- known league match ids to pass to the pub-history normalizer so a league game
  is not counted twice.

## Evidence-assisted recommendations

Task 07 adds a pure recommendation layer on top of the manual workspace:

- `POST /api/report/evidence` accepts only ids already present in the browser
  workspace: a GGD2L context/team plus player ids, positions, OpenDota account
  ids, and team source ids. It never accepts arbitrary URLs and never writes
  workspace data.
- The server reads durable current-team draft actions and each player's league
  history, then asks the existing OpenDota provider for recent pub history.
  `getKnownLeagueMatchIds` is passed into the pub normalizer, so a stored league
  game cannot be counted again as a pub game.
- Data priority after manual rules is current competition/current team and
  head-to-heads, recent same-team history, the player's earlier league teams,
  then recent pub history.
- Preference supplements are keyed by global player and position, appear only
  below the manual pool, respect exclusions, and can be promoted into the manual
  plan with one click. They never reorder, replace, or duplicate manual choices
  across teams.
- Danger scoring blends current-team pick/ban attention with shrunk player
  hero results, recency, role evidence, and team coverage. Win rates use a
  Bayesian prior of five games at 50%, every action/comfort sample is damped by
  sample size, and scores are explicitly ranking heuristics rather than
  predicted win probabilities.
- Manual scouted danger bans stay first. Data-derived bans follow with separate
  league/pub games, wins, recency, confidence, player/team explanations, and
  low-sample or role warnings. A hero already manually scouted is not duplicated
  as a data ban.
- Task 08 adds data-derived protect bans. The request also carries the distinct
  active planned hero ids, so OpenDota matchup tables and the shared
  `/heroStats` baseline are fetched only for planned heroes and cached for 24
  hours. At most 25 distinct planned heroes are used for matchup fetching; a
  larger manual pool keeps all of its danger/pub evidence and receives an
  explicit skip warning. Each matchup is compared with a log5 baseline derived
  from both heroes' public win shares; a generally weak planned hero therefore
  does not make every opponent look like a counter. The deviation is shrunk by
  the sample factor `games / (games + 200)`, then multiplied by the candidate's
  Task 07 pick likelihood (current-team picks, player comfort, and the same
  multi-player coverage bonus as danger scoring) and the planned preference's
  order importance. Matchup tables are filtered to heroes already present in
  opponent evidence.
- OpenDota's matchup table uses `games_played`/`wins` for games won by the
  queried planned hero and covers the last 365 days. `/heroStats` `pub_pick` and
  `pub_win` are public-game counts from a much shorter recent window (roughly
  seven daily buckets). The baseline is therefore a recent-meta comparison
  against a longer matchup history, not an identical time window.
- Manual counters keep their user order and always precede matchup counters.
  Data counters show their planned hero, games, observed versus expected sample
  win share, adjusted deviation, opponent likelihood, confidence, and
  low-sample warnings. A manual override hides only the matching data counter;
  it never removes a manual rule. Missing baseline or matchup data leaves the
  manual protect report untouched.
- If the database or OpenDota fails, the route returns a warning/error and the
  manual report remains usable. The provider still serves stale cached pub
  history with its original timestamp when upstream is unavailable.
- The endpoint has a shared database-backed allowance in
  `report_evidence_usage`: one rolling hour, 60 report loads, at most 12
  OpenDota account ids per report, and at most 30 new distinct account ids per
  client window. Only a SHA-256 hash of the adapter client address is stored,
  never the raw address. Each request consumes the allowance with one atomic
  PostgreSQL upsert/returning, so concurrent serverless calls cannot both slip
  past a cap or lose count/account updates. Repeating the same account ids does
  not spend more distinct-account allowance and normally remains an OpenDota
  cache hit. Exhausted clients receive HTTP 429 with `Retry-After` before a
  provider is created, so no upstream quota is spent. If the shared quota store
  cannot be read, or the adapter cannot provide a client address, the endpoint
  fails closed with HTTP 503 and leaves the manual report untouched. There is no
  shared unknown-client bucket.

## Failure behavior

The manual workspace is browser-local and is independent of every provider. A
provider, database, quota, or network failure can remove data-derived
suggestions but never the saved manual players, positions, hero pools, counters,
overrides, notes, or the last rendered manual report.

- **Malformed provider payloads:** individual bad OpenDota rows are skipped with
  a warning; an unusable payload becomes a typed `invalid-response` error. A
  GGD2L page with changed markup parses as a partial result instead of throwing.
  Redirects outside the requested public GGD2L entity page, non-HTML bodies, and
  oversized pages are rejected.
- **Private or missing histories:** a private OpenDota profile, sparse account,
  or missing league import produces a warning and an empty evidence slice. It is
  never interpreted as proof that a player does not play a hero.
- **Missing opponents or partial imports:** a missing next series, opponent,
  season, roster player, or OpenDota id keeps the successfully imported players
  and returns explicit stage warnings. Manual completion stays available.
- **Stale caches:** an expired cached payload is served with `stale: true` and
  its original `fetchedAt` timestamp when upstream is unavailable. The UI labels
  stale pub and matchup evidence separately.
- **Timeouts and rate limits:** provider calls time out after 10 seconds, share a
  limit of four concurrent calls, and surface HTTP 429 as a typed error with
  `Retry-After` where available. A GGD2L import does not retry a rate-limited
  page in a loop.
- **Quota failures:** the evidence endpoint returns HTTP 429 before creating an
  OpenDota provider when the shared allowance is exhausted. A missing client
  address or unreadable quota store returns HTTP 503. Both leave the manual
  report unchanged.
- **UI states:** loading, empty, partial, stale, and error states are announced
  with status/alert roles, the previous evidence stays visible when a refresh
  fails, and every section remains reachable with keyboard navigation.

## Database setup and migrations

Local development uses PGlite and needs no hosted credentials:

```sh
npm run db:migrate
```

This creates the gitignored PGlite data directory and applies the committed SQL
migrations from `drizzle/` to the same PostgreSQL schema and cache queries used in
production.

Online Neon uses the same migrations with the explicit Neon backend:

```sh
PROVIDER_CACHE_BACKEND=neon DATABASE_URL=postgresql://... npm run db:migrate
```

Create the Neon project/database separately, set its pooled connection string as
`DATABASE_URL` in the deployed environment, and run the migration command from a
trusted local shell or CI. The app does not run migrations during the production
build.

After changing `src/lib/server/storage/db/schema.ts`, generate a migration and
commit both the SQL file and its metadata:

```sh
npm run db:generate
```

Migrations live in `drizzle/`, configuration lives in `drizzle.config.ts`, the
refetchable cache table is `provider_cache`, durable league history uses the
`league_*` tables, and the report-evidence allowance uses
`report_evidence_usage`. The memory backend has no migrations and cannot store
durable league history or enforce the shared allowance.

## External services guide

### Neon (online provider cache)

- **Used for:** the shared PostgreSQL cache for OpenDota history and hero constants in deployed environments.
- **Needs:** a free Neon account and project. Copy the **pooled** connection string from the project dashboard.
- **Configuration:** set `PROVIDER_CACHE_BACKEND=neon` and `DATABASE_URL` to that pooled string (`sslmode=require`). Keep both server-only.
- **Apply migrations:** `PROVIDER_CACHE_BACKEND=neon DATABASE_URL=postgresql://... npm run db:migrate`.
- **Secrets:** `.env` is gitignored. Never commit credentials, paste them into GitHub issues, or print them in logs.
- **Verify:** repeat a provider request and confirm the second one is a cache hit; the `provider_cache` table should have a row.

### PGlite (local provider cache)

- **Used for:** the same PostgreSQL cache during local development.
- **Needs:** no account, server, or Docker. Data is stored at `.cache/draft-helper/pglite` by default; override with `PGLITE_DATA_DIR`.
- **Apply migrations:** `npm run db:migrate`.
- **Reset:** deleting that local data directory resets only the disposable provider cache. It does not touch browser-local manual workspaces.

### OpenDota (public match data)

- **Used for:** recent public match history, one linked match's players/draft/result, hero constants, per-hero matchup tables for active planned picks, and the public hero-strength baseline through public endpoints. The current client uses no API key or account.
- **Limits:** unauthenticated usage is about 60 requests/minute and 3,000 requests/day. Provider caching and stale fallback exist to stay within that budget.
- **Limitations:** private or sparse profiles may return little or no match history, which can limit scouting but never blocks manual workspaces.

### GGD2L (public league pages)

- **Used for:** optional one-ID roster import and league/team/player discovery through public HTML pages. No login is required for the parser.
- **Rules:** `robots.txt` disallows `/api`, so the adapter must not use private/disallowed endpoints. Do not bulk-crawl; use targeted, cached reads.
- **Budget:** one roster import makes at most 14 public-page requests with concurrency 4. A league sync walks at most 10 series pages and 20 linked OpenDota matches. Player/team/match pages are cached for 15 minutes in the same PGlite/Neon cache as OpenDota. League sync is explicit, bounded per request, and cache-reusing, but has no account or per-client allowance in this milestone.
- **Fallback:** any missing season, opponent, roster, or OpenDota id is reported as a partial warning. Manual team/player/position entry stays available and imports never overwrite manual rules.

### Vercel (deployment)

- **Current production:** <https://drafthelper-drab.vercel.app> (public, Hobby `vercel.app` domain).
- **Adapter:** `@sveltejs/adapter-vercel` builds `.vercel/output` from `npm run build`. No `vercel.json` or Vercel CLI is required, and no new framework or deployment tooling is part of this repository.
- **Runtime:** server routes run on the Node.js runtime pinned to `nodejs24.x` in `vite.config.ts`. They need Node APIs (`node:crypto`, the PGlite/Neon drivers) and are not edge functions.
- **Required environment:** `PROVIDER_CACHE_BACKEND=neon` and `DATABASE_URL` (pooled, `sslmode=require`). `VERCEL=1` is set by the platform and is what makes Neon the default outside local development.
- **Why not PGlite:** Vercel's filesystem is not a durable database location. PGlite is rejected on Vercel; selecting it there is a configuration error rather than a silent fallback.
- **Migrations:** apply the committed `drizzle/` migrations to Neon from a trusted local shell or CI before deploying. The production build does not run migrations and no request path creates schema.
- **Secrets:** set environment variables in the Vercel project, never in the repository. `.env` is gitignored and must not be printed in logs, screenshots, or handoff comments.
- **Region and duration:** the default Hobby function duration is sufficient for the bounded provider work; caching and the 10-second per-call timeout keep the endpoint bounded.

### Vercel CLI on NixOS (tested workaround)

The Vercel CLI is not a project dependency and does not need a global install.
Create a token at <https://vercel.com/account/tokens>, put it only in the
gitignored `.env` as `VERCEL_TOKEN=...`, and never print the token or the Neon
connection string. This token is only for the CLI; do not add it to the Vercel
project. Run npm downloads inside the Nix Node shell with a throwaway cache:

```sh
cd /path/to/draft-helper
nix develop
export NPM_CONFIG_CACHE=/tmp/opencode/npm-cache
set -a
. ./.env   # exports VERCEL_TOKEN; do not echo it
set +a
```

The `vercel` package downloads a dynamically linked native binary at
`@vercel/vc-native-linux-x64/bin/vercel`. On this NixOS system it fails with:

```text
Could not start dynamically linked executable: .../vc-native-linux-x64/bin/vercel
NixOS cannot run dynamically linked executables intended for generic
linux environments out of the box.
```

The tested workaround is a temporary patched copy under `/tmp/opencode`, using
the `nix-ld` shim and a Nix-provided glibc/gcc runtime. It does not change the
system, profile, or project dependencies:

```sh
NIXLD="$(nix eval --raw nixpkgs#nix-ld.outPath)/bin/nix-ld"
PATCHELF="$(nix eval --raw nixpkgs#patchelf.outPath)/bin/patchelf"
GLIBC="$(nix eval --raw nixpkgs#glibc.outPath)"
GCCLIB="$(nix eval --raw nixpkgs#stdenv.cc.cc.lib.outPath)"

# First run downloads the CLI and may print the stub-ld error; that is expected.
npx --yes vercel --version

# Locate the current native binary rather than assuming a cache hash path.
BIN="$(find "$NPM_CONFIG_CACHE/_npx" \
  -path '*/@vercel/vc-native-linux-x64/bin/vercel' -type f -print -quit)"

cp "$BIN" /tmp/opencode/vercel-cli
"$PATCHELF" --set-interpreter "$NIXLD" /tmp/opencode/vercel-cli
```

Define a small wrapper for the rest of the session:

```sh
vercel_nix() {
  NIX_LD="$GLIBC/lib/ld-linux-x86-64.so.2" \
  NIX_LD_LIBRARY_PATH="$GLIBC/lib:$GCCLIB/lib" \
  /tmp/opencode/vercel-cli "$@"
}

vercel_nix --version
vercel_nix whoami
```

`vercel whoami` must print the authenticated account before deploying. Rerun
the copy/patchelf steps after a CLI update; the `find` command follows the new
`npx` cache directory.

### Link and deploy

```sh
vercel_nix link --yes
```

This creates `.vercel/project.json` (gitignored) and a Vercel project even when
GitHub repository linking fails because the Vercel account has no GitHub Login
Connection. Local CLI deployment does not require GitHub linking. To enable
automatic GitHub deploys later, add the GitHub login connection in Vercel
account settings, then connect the repository in the project's Git settings
(or re-run `vercel_nix link`).

Set the production secrets without echoing them. The Neon value is read from the
gitignored `.env` into the command's stdin:

```sh
printf '%s\n' 'neon' | vercel_nix env add PROVIDER_CACHE_BACKEND production

set -a
. ./.env
set +a
printf '%s\n' "$DATABASE_URL" | vercel_nix env add DATABASE_URL production
```

`PROVIDER_CACHE_BACKEND=neon` and `DATABASE_URL` are the only production
application variables. Do not set `PGLITE_DATA_DIR` on Vercel, and do not use a
`PUBLIC_` variable for the database URL. Repeat with `preview` instead of
`production` if preview deployments should also run.

Deploy and inspect the result:

```sh
vercel_nix deploy --prod --yes
vercel_nix ls
vercel_nix inspect <deployment-url>
vercel_nix logs <deployment-url>
```

`vercel deploy` may write `.env.local` (for example an OIDC token). That file and
`.vercel/` are gitignored; never commit either. Apply the committed Drizzle
migrations to Neon before the first deployment, as described above.

### Production verification checklist

1. Run `npm run check`, `npm run lint`, `npm test`, and `npm run build` locally.
2. Confirm the Neon database has migrations through the latest `drizzle/` file.
3. Confirm the Vercel project has the two server-only environment variables above and no `PGLITE_DATA_DIR`.
4. Open the deployed home page, add a manual player and hero, reload, and confirm the workspace persists.
5. Import a public GGD2L profile and confirm both rosters, source links, cache/stale badges, and partial warnings render.
6. Load evidence for a real matchup and confirm league/pub figures, low-sample labels, and OpenDota source links; repeat the request to confirm cache hits.
7. Simulate an upstream failure (or use an account without public history) and confirm the manual report remains and the error is explained.
8. Resize to a phone width and tab through the page: skip link, section navigation, editors, refresh, and external source links must remain usable.
9. Check the deployed app never reports a PGlite selection and that no secret appears in the browser bundle or logs.

## Provider cache and OpenDota

- GGD2L player/team/match pages are fresh for 15 minutes.
- Player match windows and OpenDota match details are fresh for 6 hours; hero
  constants are fresh for 7 days. Hero matchup tables and the shared hero-strength
  baseline are fresh for 24 hours or until the data patch changes.
- Durable league matches with stored draft actions are skipped on re-sync, so the
  OpenDota cache is a fallback rather than the primary history store.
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
npm run db:migrate   # apply migrations to PGlite locally or Neon when selected
```

## Stack

- SvelteKit + TypeScript
- Tailwind CSS v4, with self-hosted Oswald display headings
- `@sveltejs/adapter-vercel`
- Neon Postgres for deployment, PGlite for local persistence
- Drizzle ORM, Drizzle Kit, and the same PostgreSQL schema/migrations for both
- Vitest, ESLint, and Prettier

## Layout

- `src/routes/` — layout, the tabbed workspace/report pages, and the narrow GGD2L import and league-sync endpoints
- `src/lib/components/` — GGD2L import, roster, hero-pool, and counter editors plus shared styles
- `src/lib/domain/` — normalized provider/import/league types, global workspace schema, local hero catalogue
- `src/lib/recommendations/` — pure manual resolution and the manual report view model
- `src/lib/workspace/` — pure workspace edits, membership/context selectors, and import merge
- `src/lib/state/` — the reactive browser workspace store
- `src/lib/storage/local/` — versioned anonymous workspace serialization, validation, migration, and `localStorage`
- `src/lib/server/providers/ggd2l/` — provider client/interface, public-page parsers, import orchestration, bounded league sync, and fixtures
- `src/lib/server/providers/opendota/` — typed client, validation, match details, and history normalization
- `src/lib/server/storage/db/` — Drizzle schema, PGlite/Neon connections, backend selection, cache store/policy, durable league repository and queries
- `drizzle/` — committed SQL migrations and Drizzle metadata
- `src/lib/` — app metadata
- `nix/` — development shell
