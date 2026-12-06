# Dota 2 Draft Helper — implementation plan

Last updated: 2026-12-06
Status: planning; no application code has been created yet.

## 1. Product summary

Build a free, mobile-friendly website for preparing a five-player Dota 2 draft. Its first version produces a **pre-match scouting and ban report**, not a live draft assistant.

The report has three core parts:

1. **Our pick preferences** — an ordered hero pool for each teammate and position, entered manually and/or inferred from match history.
2. **Danger bans** — heroes the opponents are likely to pick and are dangerous in their hands.
3. **Protect bans** — enemy heroes that counter our planned picks.

GGD2L integration is optional. A user can either paste a GGD2L player profile ID/URL to fill both rosters and the next opponent, or enter players and OpenDota IDs manually.

The site works without login. Anonymous workspaces and manual rules live in the browser. Optional email/password accounts come after the core scouting workflow and add cloud persistence.

### Most important product rule

**User-curated preferences and counter relationships are authoritative.**

- Manual pick order takes priority over inferred history.
- Manual counter rules take priority over matchup data.
- Data fills gaps and adds clearly labelled alternatives; it does not silently reorder, replace, or contradict manual choices.
- Manual exclusions/overrides can suppress data-derived suggestions.
- Every recommendation shows whether it came from manual rules, league history, pub history, matchup data, or a combination.

## 2. Confirmed decisions

- Build the core scouting workflow before accounts.
- Use **SvelteKit + TypeScript**, with `@sveltejs/adapter-vercel` for deployment.
- Support an isolated GGD2L adapter backed initially by public pages, with manual entry always available.
- Use matchups plus opponent pick likelihood for data-derived protect bans.
- Maintain manual pick preferences and manual counter lists from the first version.
- Model players globally across multiple leagues/seasons. Positions belong to team memberships; manual hero pools are per player+position and follow players across teams.
- Weight current-team league behavior above older cross-team and pub history when predicting picks/bans.
- Store full league matches, participating players, picks/bans, and results durably in PGlite/Neon; keep pub history refetchable/cached.
- Use free-tier hosting and no custom domain initially: Vercel + the generated `vercel.app` URL.
- Keep the visual style inspired by GGD2L: dark navy surfaces, compact cards, gold accent, red danger indicators, blue informational links, and Oswald-style display headings.
- Keep live/practice drafting out of the first milestone, but document it as a future phase.

## 3. Similar projects found

No exact equivalent was found that combines GGD2L auto-import, five-player opponent scouting, manual team preferences, and protect bans. These are the closest references:

| Project | What it already does | Useful ideas for this project | Main difference |
| --- | --- | --- | --- |
| [DotaPickr](https://dotapickr.com/) | OpenDota-backed counter picker, role-filtered picks, draft trainer | Clear role filtering and explanations; trainer is a future reference | Focuses on picks/matchups rather than league opponent preparation |
| [DotaPicks](https://dotapicks.com/draft-simulator) | Captains Mode simulator, bot/sandbox drafting, draft analysis | Useful future draft UI; its [methodology](https://dotapicks.com/methodology) shrinks matchup effects by sample size | No GGD2L roster/history import or team-authored protect list |
| [dota2-buddy](https://github.com/freonoma/dota2-buddy) | Open-source local draft assistant with comfort, counter, synergy, meta, and pre-queue ban suggestions | Closest technical reference; good baseline-adjusted matchup and small-sample ideas | Single-player/local ranked focus, not five-player league scouting |
| [Dota Hero Ban Value](https://github.com/bydoodle/Dota-Hero-Ban-Value) | Ranks bans using appearance rate, results, and sample-size adjustment | Simple, understandable ban reasoning | Its script does not distinguish allied from enemy hero presence; this project must |
| [EZDoto](https://ezdoto.com/draft) | Mechanic-based counters and a draft simulator | Future source of inspiration for human-readable mechanic explanations | Not based on a particular league opponent or manual team plan |
| [Dota Captain](https://dotacaptain.com/guide) | Practice Captains Mode against an AI captain with scouting briefs | Future practice-mode presentation and opponent behavior ideas | It is a draft/match game, not a real league preparation tool |
| [datDota drafts](https://datdota.com/drafts) | Professional draft/pick/ban statistics | Reference for presenting draft history | Professional statistics rather than personal team preparation |

Research conclusion: the differentiator is **team-specific preparation with manual control**, not another generic counter picker.

## 4. First-milestone user experience

### A. Setup page

- Accept either a full GGD2L player profile URL or its bare player ID.
- Offer a clearly visible **Manual setup** path that does not depend on GGD2L.
- On GGD2L import, show progress and partial status for:
  - current player and team;
  - teammates;
  - next series and opponent;
  - both rosters;
  - league history;
  - OpenDota account IDs;
  - recent OpenDota history.
- If there is no scheduled opponent or a field cannot be imported, keep the successfully imported data and allow manual completion.
- Show source and last-refresh timestamps.

### B. Preparation/report page

Use one main report with anchored sections rather than many separate pages.

1. **Matchup header**
   - Our team vs opponent, next-series label when available, and data freshness.
2. **Our planned picks**
   - Five teammate rows, position, ordered preferred heroes, and optional notes.
   - Manual entries are edited directly.
   - Imported history can propose missing preferences, but the user accepts them before they become part of the plan.
3. **Opponent scout**
   - Five opponent rows with likely position and top heroes.
   - Separate league and pub figures: games, wins/win rate, and recency.
   - Links back to GGD2L and OpenDota profiles.
4. **Danger bans**
   - Ranked opponent comfort/threat heroes independent of our planned counters.
   - Each item identifies the opponent player(s), evidence, and confidence/sample warning.
5. **Protect bans**
   - Manual protect rules first.
   - Data-derived additions afterwards, with the planned pick being protected and the opponent likelihood context.
   - If a hero appears in both danger and protect lists, label it as both rather than hiding the distinction.
6. **Manual counter editor**
   - For a planned allied hero, add an enemy counter, priority/order, and note.
   - Allow a manual override that excludes a false data counter.

### C. Anonymous persistence

- Save the active workspace, rosters, source IDs, preferences, manual counters, exclusions, and latest normalized report in versioned `localStorage`.
- Validate and migrate the local schema on load.
- Do not require an account or Steam login.
- Keep public API/cache data on the server; private workspace data stays local until accounts are introduced.

## 5. GGD2L integration

### Findings from the public site

The public player HTML currently exposes links/data for a team, next series, match history, and OpenDota profile. Public team/match pages provide the remaining navigation needed to discover rosters and opponents. GGD2L's `robots.txt` allows public pages but disallows `/api`, so the adapter must not depend on private/disallowed API endpoints.

No documented public JSON API was found. Public HTML parsing is therefore a compatibility risk and must stay isolated.

### Adapter design

Define an internal provider interface along these lines:

- `getPlayer(playerId)`
- `getTeam(teamId)`
- `getNextSeries(playerId or teamId)`
- `getLeagueHistory(playerId or teamId)`

The rest of the app consumes normalized internal types and does not know whether data came from GGD2L HTML, a future official API, or manual input.

Initial implementation:

1. Fetch public pages server-side with a clear user agent, timeout, and limited concurrency.
2. Parse HTML with an HTML parser, not regular expressions.
3. Prefer stable semantic evidence such as `/players/...`, `/teams/...`, `/matches/...`, and OpenDota profile links over Next.js chunk internals or generated class names.
4. Return partial results with explicit warnings instead of fabricating missing values.
5. Cache normalized responses and avoid bulk crawling.
6. Keep fixtures for parser regression tests; sanitize/minimize stored HTML.
7. If GGD2L later offers an official API, add a second adapter without changing the report or recommendation engine.

Before heavy usage, it would still be courteous to confirm with GGD2L admins that automated, cached reads of public pages are acceptable.

## 6. OpenDota integration

Relevant documented/verified endpoints:

- `GET /api/players/{account_id}/matches?limit=100` — recent match rows for aggregation.
- `GET /api/players/{account_id}/heroes?limit=100` — aggregated hero games/wins/recency; useful as a lighter alternative when match-level filtering is unnecessary.
- `GET /api/heroes/{hero_id}/matchups` — opponent hero, games, and wins for matchup calculations.
- `GET /api/constants/heroes` — hero IDs, names, attributes, roles, and image paths.
- `GET /api/heroStats` — baseline hero performance when needed to normalize matchups.
- `GET /api/metadata` — confirms the unauthenticated limits currently reported as 60 calls/minute and 3,000 calls/day.

Use match rows when custom-league games must be removed from pub aggregates. This prevents counting the same league match once as league history and again as pub history. Aggregate by hero after filtering known league match IDs and/or custom lobby types.

Only fetch matchup data for active planned heroes, not for every Dota hero on every report load.

### Missing/private data

OpenDota only exposes data it can see. A private or sparse profile is not an error in the recommendation engine:

- display “no public history” or “low sample” honestly;
- keep manual scouting and other teammates' data working;
- never interpret missing history as proof that a player does not play a hero.

## 7. Recommendation model

Keep this as a pure, tested TypeScript module with no UI or network calls. Exact weights should live together and be easy to tune after inspecting real reports.

### 7.1 Preference resolution

For each global player and position:

1. Start with the player's manually ordered preferences and manual exclusions; this per-position pool follows the player across teams.
2. Infer additional candidates from league and pub history without duplicating the pool across team memberships.
3. Fill only uncurated slots or show data candidates below the manual list.
4. Never auto-promote a history-derived hero above a manual preference.
5. Preserve the source on every entry.

Initial history scope:

- import all available GGD2L league history into durable normalized match/draft/result records;
- prioritize the current team in the current competition, then recent same-team history, the player's earlier league teams, and finally pubs;
- use the latest approximately 100 visible OpenDota matches as the refetchable pub window;
- de-duplicate league matches from pub aggregates.

### 7.2 Danger bans

For each opponent/hero pair, combine:

- **Current-team pick/ban likelihood:** actions by the current team in the current competition, especially previous head-to-heads, carry the greatest data weight.
- **Recency and team continuity:** recent same-team behavior outweighs the player's earlier teams; pub history fills gaps rather than leading the ranking.
- **Player-specific performance:** wins on that hero, shrunk toward 50% so a 1/1 game does not look stronger than a proven hero pool. Win/loss evidence supports the ranking without claiming the draft caused the result.
- **Team coverage:** aggregate evidence across all five opponents while retaining which player and team supplied it.
- **Role plausibility:** use the player's position in each team membership and available lane/role data as supporting evidence, not as an inflexible hero-role blacklist.

Use a Bayesian-style win-rate shrinkage such as `(wins + k * 0.5) / (games + k)` and expose the underlying games/wins. The danger score is a ranking heuristic, **not a predicted win probability**.

### 7.3 Protect bans

Evaluate each enemy candidate against each active planned pick.

For data-derived relationships:

1. Read the planned hero's matchup row against the candidate.
2. Compare the matchup with a baseline expected from both heroes' general strength; otherwise a generally weak planned hero makes every opponent look like a counter.
3. Shrink matchup effects toward zero with a factor such as `games / (games + 200)`, inspired by DotaPicks' published approach.
4. Multiply the remaining counter threat by the candidate's opponent pick likelihood and the importance of the planned preference.
5. Label low-sample results and avoid presenting the score as a precise probability.

For manual relationships:

- show them ahead of all data-derived relationships;
- retain the user's order and notes;
- do not require matchup confirmation or opponent history;
- allow a manual “not a counter/hide this data suggestion” override.

A protect-ban explanation should read approximately:

> **Enemy Hero** — manual counter to **Our Hero**: “user note”.
>
> or
>
> **Enemy Hero** — data supplement for **Our Hero**: adjusted negative matchup, 82 matchup games; Player X has 14 league games and 9 recent pub games on it.

### 7.4 Required engine invariants

- Manual preference order never changes when external data changes.
- A manually excluded hero is never auto-added.
- A manual counter cannot be removed or downgraded by matchup data.
- A manual counter override can suppress a data-derived counter.
- Zero-game and tiny-sample inputs cannot produce extreme confidence.
- Known league matches are not counted again as pub games.
- Current-team evidence outranks older cross-team and pub evidence in equivalent deterministic fixtures.
- Importing one competition cannot overwrite another or duplicate global players.
- Missing data never crashes or blocks the manual report.
- Identical normalized inputs produce identical recommendations.

## 8. Technical architecture

### Proposed stack

- **SvelteKit + TypeScript** — Svelte UI, server routes/load functions, and provider calls in one deployable app.
- **`@sveltejs/adapter-vercel`** — zero-config-oriented deployment to the existing Vercel hosting choice.
- **Tailwind CSS** — compact responsive styling and GGD2L-like design tokens.
- **Neon Postgres** — free-tier shared public-data cache in deployed environments and account data later.
- **PGlite** — embedded PostgreSQL for persistent local development and tests, sharing the same schema and migrations as Neon.
- **Drizzle ORM** — small serverless-friendly schema and explicit migrations.
- **Better Auth** — later email/password accounts and database sessions using its SvelteKit integration; no Steam auth.
- **Vitest** — parser, scoring, persistence-migration, and API validation tests.

External-service setup and backend selection are documented in `README.md`.

### Main modules

- `src/lib/domain/` — hero, player, roster, preference, counter-rule, scout, and recommendation types.
- `src/lib/server/providers/ggd2l/` — public HTML adapter and parser fixtures.
- `src/lib/server/providers/opendota/` — typed API client, filtering, rate-limit handling, and normalization.
- `src/lib/recommendations/` — pure preference, danger, and protect-ban calculations.
- `src/lib/storage/local/` — anonymous workspace schema and migrations.
- `src/lib/server/storage/db/` — shared caches now; owned workspaces and auth later.
- `src/routes/` — SvelteKit setup/report pages and narrow server endpoints.

### Initial data records

- **Workspace:** local/account owner later, selected competition/team/series references, import status, and manual rules; no duplicated public-history blob.
- **Player:** one global identity with display name, notes, GGD2L/OpenDota identities, and source links; no permanent team or `us`/`opponent` side.
- **CompetitionContext:** league/source and season where applicable, allowing multiple contexts without overwrites.
- **TeamMembership:** global player + team + competition context, with the position/role played for that team.
- **PickPreference:** global player, position, hero, order, source, enabled/excluded state, note; follows the player across teams.
- **CounterRule:** planned hero, enemy hero, order, override type, note; workspace-owned and manual.
- **LeagueMatch:** durable competition/season, teams, players, source match IDs/URLs, start time, result, and import warnings.
- **LeagueDraftAction:** durable match, hero, team, pick/ban type, order, and participating player/position where available.
- **PlayerHeroStat:** player, hero, league/pub scope, games, wins, last played, window, fetched-at, derived from durable league records or refetchable pub data.
- **MatchupStat:** planned hero, enemy hero, games, wins, baseline snapshot, fetched-at.
- **ProviderCache:** refetchable normalized payload or cache metadata, source key, fetched-at, expiry, and schema version; not the sole store for league history.

Do not store raw passwords or Steam credentials. Better Auth owns credential hashing and sessions in the account phase.

## 9. Caching, limits, and failure behavior

Suggested starting lifetimes, adjustable after real usage:

- next series/roster discovery: about 15 minutes;
- pub player history and league-history discovery/refresh: about 6 hours, while imported league match/draft/result records remain durable;
- matchup/baseline data: about 24 hours or until the data patch changes;
- hero constants: about 7 days.

Also:

- use persistent PGlite locally and Neon on Vercel, with explicit backend validation so PGlite is never selected for deployed production;
- coalesce concurrent requests for the same player/hero;
- cap outbound concurrency and sequentialize refreshes when necessary;
- cache across users because public player and matchup data is shared;
- rate-limit manual refresh to prevent cache bypass abuse;
- serve stale cached data with a visible timestamp when upstream is rate-limited/down;
- never let an upstream failure erase manual rules or the last local report;
- use narrow server endpoints and validate IDs rather than offering an arbitrary URL proxy.

The 3,000-call daily OpenDota allowance is the main zero-budget constraint, so caching is a requirement, not an optimization.

## 10. Visual direction

Observed GGD2L tokens to use as inspiration, not as a requirement to copy assets:

- page background `#0b0f17`;
- surfaces `#121a29`, `#1a2437`, `#212d44`;
- borders `#303d54` and `#222e42`;
- foreground `#e8edf5`, muted text `#a2aec2`;
- gold accent `#f2b134`;
- danger `#e5534b`, info `#609aff`, success `#3fb950`;
- Oswald for display headings and a system sans-serif for body text.

Use compact cards, clear tabular numbers, hero portraits, subtle borders, and minimal decoration. Do not copy GGD2L branding or imply official affiliation. The report must remain readable on a phone and with keyboard-only navigation.

## 11. Multi-session implementation sequence

### Session 1 — foundation and integration spike

- Scaffold the app, formatting/linting, tests, and base design tokens.
- Define normalized domain types and provider interfaces.
- Verify the full GGD2L navigation path on real public examples: player -> team/next series -> opponent/rosters -> OpenDota IDs/history.
- Build sanitized parser fixtures for the critical fields.
- **Exit condition:** the riskiest auto-import assumption is proven or its exact manual fallback is known.

### Session 2 — manual core workflow

- Build manual roster/OpenDota ID entry.
- Build ordered pick preferences, exclusions, manual counters, and notes.
- Add versioned anonymous local persistence.
- Render the report from manual data with source labels.
- **Exit condition:** a no-login user can prepare a useful manual report and retain it after reload without any external provider.

### Session 3A — corrected identities and roster import

- Migrate workspaces to global players, competition contexts, and team-specific positions while retaining per-position global hero pools.
- Connect the one-ID GGD2L roster setup flow using non-destructive imports and the shared PGlite/Neon backends.
- Preserve multiple leagues/seasons and all manual work during refreshes.
- **Exit condition:** a GGD2L profile imports both current rosters without duplicating players or overwriting another context.

### Session 3B — durable league history

- Add normalized durable league match/player/result/pick/ban records and idempotent imports through linked OpenDota matches.
- Provide current-team, cross-team player, and head-to-head query APIs with recency/sample metadata.
- De-duplicate league games from refetchable pub history.
- **Exit condition:** an example league match stores its complete ordered draft and result without duplication, ready for current-team-weighted recommendations.

### Session 4 — data-assisted recommendations

- Implement inferred preference supplements, danger scoring, baseline-adjusted protect bans, and low-sample handling.
- Add manual override/suppression behavior and explanation UI.
- Test all precedence and statistics invariants.
- **Exit condition:** the complete core scouting milestone works with both manual and GGD2L workflows.

### Session 5 — hardening and deployment

- Test malformed provider responses, private profiles, no next opponent, stale caches, timeouts, and rate limits.
- Check mobile layout, accessibility, loading/empty/error states, and outbound attribution links.
- Deploy to Vercel Hobby with Neon Free and the default `vercel.app` domain.
- Document environment variables, migrations, local development, cache policy, and provider limitations.
- **Exit condition:** a production report can be generated end-to-end on free-tier hosting.

### Session 6 — optional accounts and cloud sync

- Add Better Auth email/password sign-up/login and database sessions.
- Add owned cloud workspaces and authorization checks on every workspace mutation/read.
- Offer to claim/import the current anonymous workspace after sign-up without duplicating it.
- Add account deletion/export and free-tier email delivery if verification/password recovery is included.
- Keep the complete no-login workflow intact.

## 12. First-milestone acceptance criteria

- Manual mode requires no login, Steam, GGD2L, or OpenDota to edit and save a plan.
- Pasting a supported GGD2L player URL/ID imports the available team, next opponent, histories, and OpenDota IDs, or returns a precise partial warning.
- Manual pick and counter ordering always wins over imported data.
- Data-derived entries supplement manual choices and are visibly labelled.
- Danger recommendations identify opponent player evidence and separate league/pub samples.
- Protect recommendations identify the planned pick being protected and the manual/data basis for the relationship.
- Tiny samples and missing/public-history failures are handled honestly.
- Refreshing external data never deletes local manual work.
- Parser and recommendation regression tests pass.
- The production app is responsive and deployed without a paid domain or paid hosting requirement.

## 13. Future TODO — draft simulation page

This is intentionally **not** part of the initial build.

### Practice mode

- Implement the current Captains Mode pick/ban sequence as data, including side and first/second-pick choice.
- Let the user draft their team while the site picks and bans for the opponent.
- Drive the opponent with the same hero pools, danger scores, matchup data, and optional manual scouting rules.
- Provide undo, reset, and clear turn/status indicators.

### Live draft assistance

- Let the user manually record both teams' actual picks and bans during a real draft.
- Recompute recommendations after every action using the current available hero pool and remaining roles.
- Re-evaluate protect bans against planned heroes that are still relevant; never recommend already picked/banned heroes.
- Preserve manual-rule precedence throughout the live recommendations.
- Start with manual entry only; screen reading, Dota GSI, overlays, and match-outcome simulation are separate later decisions.

### Relevant future references

- DotaPicks for Captains Mode board/sandbox interactions.
- DotaPickr for trainer scenarios.
- Dota Captain for an opponent captain with scouting tendencies.
- EZDoto for mechanic-level counter explanations.

## 14. Sources checked

- GGD2L public pages and `robots.txt`: https://us.ggd2l.com
- OpenDota docs/API: https://docs.opendota.com and https://api.opendota.com/api/metadata
- DotaPickr: https://dotapickr.com
- DotaPicks simulator/methodology: https://dotapicks.com/draft-simulator and https://dotapicks.com/methodology
- dota2-buddy: https://github.com/freonoma/dota2-buddy
- Dota Hero Ban Value: https://github.com/bydoodle/Dota-Hero-Ban-Value
- EZDoto: https://ezdoto.com/draft
- Dota Captain guide: https://dotacaptain.com/guide
- SvelteKit Vercel adapter: https://svelte.dev/docs/kit/adapter-vercel
- SvelteKit authentication/Better Auth integration: https://svelte.dev/docs/kit/auth
- Vercel Hobby limits: https://vercel.com/docs/plans/hobby
- Neon Free limits: https://neon.com/docs/introduction/plans
- Drizzle PGlite integration: https://orm.drizzle.team/docs/connect-pglite
