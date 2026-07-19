# TxRISK — live risk engine for on-chain sports trading

**TxODDS World Cup Hackathon · Trading Tools & Agents track**

You tell it your position. It shows your exposure across every possible
final scoreline, and tells you the cheapest hedge — recomputed live on
every TxLINE odds tick and score event, with the on-chain proof attached
to every recommendation.

## What it does

- **De-vigs StablePrice** (1X2, Over/Under, Asian handicap) into true
  implied probabilities, showing the overround.
- **Calibrates a Poisson scoreline model** to the live market,
  conditioned on the current score and clock — the grid collapses in
  real time as goals land.
- **Payoff surface**: P&L of your book at every final scoreline.
  Expected P&L, worst case, best case.
- **Hedge search**: for every quoted instrument, finds the stake that
  maximises your guaranteed floor. One-click "add hedge to book".
- **Risk tape**: chronological feed of goals, repricings, and hedge
  suggestions — each stamped with its TxLINE on-chain proof.
- **Sharp-move detector**: flags large repricings with *no* score event
  behind them. A move after a goal is arithmetic; a move without one is
  information.

## Run it

```bash
npm install
npm run dev        # opens on the simulated replay match
npm test           # core math smoke test (node tests/smoke.ts)
node tests/e2e.ts  # full-match engine integration test
```

The app ships running a **simulated replay** (Argentina v France,
scripted odds + goals) so the entire product is demoable offline and
the demo goal lands on cue. Every proof hash in replay mode is labeled
`simulated`.

## Going live on TxLINE

The only file that touches the real API is `src/feed/txlineAdapter.ts`.

1. Activate a free World Cup tier token (service level 12, mainnet) per
   the TxLINE quickstart — on-chain `subscribe`, then sign
   `${txSig}::${jwt}`, then `/api/token/activate`.
2. Deploy the SSE relay (Supabase Edge Function) that holds the JWT +
   apiToken server-side and re-emits odds/scores as SSE. Never ship
   credentials to the browser.
3. Capture one real odds + scores snapshot, fill in `mapOdds()` /
   `mapScore()` field names.
4. In `App.tsx`, swap `new ReplayFeed(...)` for `new TxLineFeed(fixtureId)`.

Everything else — engine, surface, tape, hedge search — is untouched.

## Architecture

```
feed (replay | TxLINE SSE)
  → engine.reduce()            src/core/engine.ts
      devig → calibrate → summarize → suggestHedges → tape
  → React UI                   src/ui/
      BookPanel | Heatmap (payoff surface) | RiskTape
```

Core is pure functions over a scoreline grid — fully testable offline.

## Honest limitations

- Recommends hedges; does not execute them. Execution requires a venue
  and carries regulatory obligations that a risk tool does not.
- Poisson-independent goal model; draw probability is reported, not fit
  (two free parameters). Dixon-Coles correction is the obvious upgrade.
- Single fixture per session.

## Live mode (TxLINE devnet)

1. Copy `.env.example` → `.env.local`; fill `VITE_TXLINE_JWT` and
   `VITE_TXLINE_TOKEN` from your `.txline.json`.
2. `npm run dev` — the header badge switches to **LIVE · TxLINE** and the
   app primes from `/api/odds/snapshot/18241006` (England v Argentina,
   Jul 16), then listens on the SSE streams with 20s snapshot polling
   as a fallback.
3. To target a different match, change `LIVE_FIXTURE_ID` in
   `src/feed/mockMatch.ts` (list fixtures via `/api/fixtures/snapshot`).

### Known unknowns (confirm at kickoff)
- **Score goal field names**: pre-match score rows carry empty
  `Stats`/`Data`. The adapter probes `goals_part1`/`goals_home`/etc.
  When the first real goal lands, log the row and pin the field in
  `scoreRowToEvent`.
- **SSE stream query contract**: the polling fallback guarantees the
  demo works even if the stream params differ from assumptions.

### Security note
Local dev passes credentials directly from `.env.local`. For any
deployed build, set `VITE_TXLINE_PROXY` to a server-side relay that
holds the credentials — do not ship the API token to browsers.

## v0.2 — hedge desk, mispricing panel, fixture picker

- **Hedge desk** (left panel): choose a strategy —
  *Defensive* (maximise the guaranteed floor), *Balanced* (EV↔floor with
  an aggression slider), *Floor target* (cheapest stake that caps your
  worst case at a chosen level), *Let it ride* (no suggestions while
  the book is +EV). Top-3 suggestions always visible with one-click add.
- **Ladder consistency panel**: differences the O/U ladder into implied
  goal-band probabilities (Breeden–Litzenberger on goals) and flags
  butterfly violations; checks Asian handicap ladder monotonicity.
  A violation is a riskless relative-value signal.
- **Fixture picker** (live mode): choose any fixture in the TxLINE
  snapshot; the dashboard rebinds and the header updates.
- **Auto-filled fill odds**: pick a selection and the current
  StablePrice pre-fills the odds; type to override with your real fill.
  Each bet row shows the live market mark next to your entry.
- **Interpolated match clock** and PRE-MATCH / IN-PLAY / FULL TIME
  state chip driven by the feed's InRunning/GameState.
- **Sharp-move suggestions**: sharp moves now attach the current top
  hedge suggestion directly on the tape.

## v0.3 — live-data verified (England v Argentina, 2026-07-15)

Patched against real in-play data captured during the World Cup match:

- **Score events verified against a real goal** (Gordon 54', ENG 1–0 ARG):
  `Action: "goal"` with authoritative cumulative score in
  `Score.ParticipantN.Total.Goals`, team attribution via the top-level
  `Participant` field, and minute from the in-play `Clock` (excludes the
  interval). `tests/live-goal.ts` locks the verbatim captured rows in as
  a permanent regression.
- **Duplicate-event fix**: snapshot polling re-sends match history; the
  engine now de-dupes score events, so no more repeated KICKOFF/GOAL
  tape items.
- **Stale-row protection**: goals merge with max(), so an old 0–0 row
  arriving after a goal can't reset the score.
- **Tape scope simplified**: only kickoff (true kickoff — restarts
  filtered by game clock), goals, half-time, full-time, and red cards
  make the tape. Possession/corners/throw-ins are filtered as noise.
- **`halftime_finalised`** correctly maps to HALF_TIME.
- **Hedge desk**: three strategies (Defensive / Balanced / Floor target)
  plus a "Let it ride — don't hedge while +EV" checkbox that modifies
  any strategy.
- **Heatmap P&L / PROB toggle**: flip cells between your P&L per
  scoreline and the market-implied probability of each scoreline.
- **Historical tape framing**: suggestions are labelled with the minute
  they fired and show "✓ added to book" once accepted.

## v0.3.1 — fixture-window bug fix

Fixed: fixtures dropped out of the picker/live feed once the UTC day
rolled past their kickoff date (`/api/fixtures/snapshot`'s default
window is "today UTC + 30 days" — an evening ET kickoff falls off the
front edge at UTC midnight). `findFixture()` now searches back up to 5
days by default; `listFixtures()` merges a 3-day lookback with the
default window. Confirmed against the real England v Argentina fixture
(18241006), which disappeared from the default snapshot the night of
2026-07-15 and was recovered via `startEpochDay`.

## v0.4 — real-match replay (England v Argentina, 2026-07-15)

The built-in replay now plays back the **actual World Cup semifinal**
instead of an invented fixture:

- **[REAL]** kickoff, half-time (0–0), Anthony Gordon's 54' equaliser-
  turned-opener (England 1–0), both yellow cards (Lisandro Martinez 41',
  Cristian Romero 72'), and full time — all captured verbatim from
  `/api/scores/snapshot` during the live match and locked in as the
  `tests/live-goal.ts` regression.
- **[ODDS]** pre-match StablePrice is the real captured snapshot
  (England 2.87 / Draw 3.03 / Argentina 3.10; AH −0.5 2.90/1.53).
  In-play odds ticks are repriced plausibly off each real event —
  StablePrice wasn't polled continuously during the match, so exact
  in-play ticks are reconstructed, not captured.
- **[RECON]** the final score (1–2) is real and confirmed via
  `Score.Total.Goals`; Argentina's two second-half goals were not
  individually captured live, so their exact minutes (78', 89') are a
  plausible placement consistent with the confirmed result — not
  verified match events.
- **[DEMO]** one illustrative sharp-move moment (50') shows TxRISK's
  own detector firing; it is not a captured real market event.

Every event in `src/feed/mockMatch.ts` is tagged with its provenance
in a comment. Safe to replay indefinitely — the match is finished.

## v0.5 — fully-real replay (complete captured odds history)

The replay is now built entirely from captured data — no reconstructed
prices, no fabricated events:

- **Complete odds history**: `/api/odds/updates/18241006` returned the
  full 60,092-tick StablePrice record for the match (21.8 MB). Every
  odds tick in the replay is a verbatim captured quote.
- **Argentina's goals located from real market discontinuities**: the
  84' equaliser (away 17.0 → 4.9 in one repricing) and the 90+1'
  stoppage-time winner (7.6 → 1.15; England repriced to 79.0). Timing
  derived from the odds record; final score confirmed real.
- **Event chronology corrected**: Romero's yellow card actually came at
  ~50' play-time (before the goal, not after) — the earlier ordering
  used naive wall-clock arithmetic that ignored the half-time break.
- **Empirical finding baked in**: the 41' yellow card produced *no*
  discrete market reaction (drift only) — so no odds tick is attached
  to it, matching the real data rather than inventing a reaction.
- **The fabricated "demo" sharp move was removed.** The replay contains
  only what happened. The sharp-move detector retains synthetic test
  coverage in `tests/e2e.ts`.

The real match arc — England lead 54', buried at 17.0 by 83', equalised
84', beaten in stoppage time — is a better demo than anything we could
have scripted.

## v0.6 — test agents

Two layers of automated verification:

**`npm run test:core`** — all seven offline suites, including
`tests/property.ts`: an adversarial property tester that generates
hundreds of random books and market states (7,297 checks) and verifies
the engine's promises hold under assault: grids sum to 1 with no
negative or impossible-cell probability; calibration reproduces its
market targets; 1X2 always has exactly one winner; quarter-line Asians
equal the average of adjacent halves; suggested hedges realize exactly
the floor and EV they promise when accepted; stake caps hold; floor
targets are reached; flat books and +EV ride-it books stay silent.
(This harness caught a real bug on its first run: stake rounding could
breach the cap by a cent. Fixed by rounding down.)

**`npm run test:ui`** — a Playwright browser agent (one-time setup:
`npm i -D @playwright/test && npx playwright install chromium`) that
drives the real app through the judge-facing flows: position entry and
heatmap painting, the P&L/PROB toggle, strategy switching with its
conditional controls, the full replay arc (goal → suggestion → accept →
book updates → full-time settlement at the real 1–2), the ladder panel,
and bet removal.

## v0.6.1 — always-complete goal distribution

The band panel now shows the full goal-count distribution (0, 1, 2, 3,
4, 5+) at all times, sourced from the calibrated model grid — the same
grid that drives the heatmap — conditioned on the current score and
clock. Previously the bands were derived from the market's O/U ladder,
which thins out in-play as the main line moves (post-goal you could be
left with just "≤2 / >2"). The market ladder remains the source for the
consistency checks (butterfly / monotonicity), which is its real job;
the distribution display is model-implied and labelled as such.

## v0.7 — consolidated hedge desk, per-team goal marginals

- **Hedge desk simplified to two strategies.** *Protect a floor*: type
  your maximum acceptable loss as a positive number (no minus sign);
  the engine finds the cheapest hedge that guarantees it, prefilled
  with the book's current worst case. *Risk slider*: one dial from
  **Maximum Defense** (pure floor optimisation — the old Defensive) to
  **Maximum Payout** (pure expected value). The old Defensive/Balanced/
  Floor-target trio collapses into these two without losing any
  capability; the core strategy engine and all its tests are unchanged.
  The *Let it ride* checkbox remains as a modifier on both, and the
  hard floor-guard (no suggestion may ever worsen the worst case)
  applies everywhere.
- **Goal distribution: TOTAL / BY TEAM toggle.** Total goals remains
  the default (it's what the O/U market lines reference and the
  best-calibrated number). BY TEAM shows each side's 0–5+ marginal —
  labelled honestly as model-implied, with the split inferred from 1X2
  supremacy under an independence assumption. New tests verify the
  marginals sum to 1, the favourite carries higher expected goals, and
  in-play conditioning zeroes impossible counts.

## v0.7.1 — tape strategy labels + layout fix

- **Risk-tape suggestions now show the strategy that produced them**,
  e.g. "Suggested at 54' · Max Defense". The tape freezes the #1 hedge
  under whatever risk appetite was active at the instant the event
  fired, stamped with that tick's proof — so the label makes the
  historical record self-documenting (you can see *why* a given hedge
  was recommended, not just what).
- **Fixed the goal-distribution panel overflowing its border** — the
  exposure panel now contains its own scroll instead of bleeding past
  the rounded edge.

## v0.8 — snapped risk slider with live readout

The risk slider now snaps to four labelled notches — **Max Defense ·
Balanced · Aggressive · Max Payout** (clickable labels too) — and shows
a **live readout** of what the current setting produces right now, e.g.
"Balanced → top hedge: DRAW $64, floor −$4". The readout updates as the
book and market move, making it visible when a setting change actually
changes the recommendation. (Fixed tick "change points" were considered
and rejected: the breakpoints depend on the live book and prices, so
fixed marks would mislead.) Tape strategy labels use the same four
notch names for consistency.

## v0.8.2 — tape suggestions use the post-goal repriced market

Fixed: hedge suggestions frozen onto the tape at a goal were computed
from the last odds tick BEFORE the goal (the market reprices a beat
after the scoreboard, and the suggestion fired on the stale quote). The
goal now sets a pending flag and the FIRST odds tick after it computes
and freezes the suggestion — so the tape recommendation reflects the
market's actual reaction to the goal, and matches the live hedge desk
at that instant. Caught by side-by-side screenshotting at 1× replay.

## v0.8.3 — real fix: Protect-a-floor no longer fails silently

**Root cause found and fixed.** Your screenshot showing zero hedge
suggestions across the entire match was two compounding bugs:

1. **Duplicated engine logic** — an earlier edit left THREE competing
   copies of the "freeze a tape suggestion" code in `applyOdds`
   (one referencing a dead field that was never set, two redundant).
   Collapsed to one correct implementation.
2. **The real cause: silent infeasibility.** With the demo book (HOME
   $100 + OVER2.5 $50), the mathematically best floor achievable by
   ANY single hedge — even at unlimited stake — is −$55. A −$50 target
   is provably unreachable with one leg. `cheapestStakeForFloor`
   correctly found nothing and returned empty — but silently, giving
   no suggestion and no explanation, indistinguishable from "nothing
   to hedge."

**Fix:** when the exact target can't be reached with a single
instrument, Protect-a-floor now falls back to the closest achievable
floor, clearly labelled: *"closest achievable — a −$50 floor isn't
reachable with a single hedge."* Still gated to only suggest if it's a
real improvement over the current floor.

New regression test (`tests/floor-target-replay.ts`) replays the exact
reported scenario — full real match, Protect-a-floor at $50, the demo
book — end to end and asserts suggestions appear at both goals. Added
to `test:core` permanently. Property suite strengthened accordingly
(8,854 checks, up from 8,312).

## v0.8.5 — production build fixed

`npm run build` (full `tsc -b` type-check + Vite bundle) had never been
run before — `test:core` and `npm run dev` both skip type-checking
(plain `node` strips types; Vite/esbuild transforms without checking).
Fixed on first real attempt:

- **Real bug:** `Omit<FeedEvent, "ts">` in the replay script's type
  silently collapsed to only the fields common to both `OddsTick` and
  `ScoreEvent` (a classic TS pitfall — `Omit` doesn't distribute over
  unions), dropping `homeGoals`/`inRunning` from the type. Added
  `DistributiveOmit<T, K>` and switched the script's type to it.
- Fixed a bad import (`EngineConfig` pulled from the wrong module).
- Added `@types/node` + `"node"` to `tsconfig.types` so `process.exit()`
  type-checks across all test files.
- Removed `tests/agent-fuzz.ts`, a stale duplicate of the current
  `tests/property.ts` with outdated assertions (110 failures against
  invariants we intentionally relaxed). Wired `tests/sharp-move.ts`
  (a legitimate, currently-passing dedicated test) into `test:core`.

9 suites now run in `test:core`, all passing.
