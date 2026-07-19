// ── Hedge search with selectable strategies ────────────────────────
// Strategies:
//  defensive    maximise the guaranteed floor (worst-case P&L)
//  balanced     maximise (1−λ)·expected + λ·floor  (λ = aggression dial)
//  floor_target reach a floor of at least `floorTarget` with the
//               SMALLEST stake (cheapest insurance)
//  let_it_ride  suggest nothing while the book is +EV; hedge
//               defensively only when expected P&L goes negative

import type { Bet, HedgeSuggestion, Quote, ScorelineGrid } from "./types.ts";
import { GRID_MAX } from "./types.ts";
import { settle, summarize } from "./payoff.ts";

export type HedgeStrategy = "defensive" | "balanced" | "floor_target" | "let_it_ride";

export interface HedgeOpts {
  strategy?: HedgeStrategy;
  /** UI-facing name of the active setting (e.g. "Aggressive") — used to
   *  self-document tape items. */
  label?: string;
  /** "Let it ride" as a modifier: suppress suggestions while the book is +EV.
   *  Applies to any strategy. */
  skipWhenPositiveEV?: boolean;
  /** balanced: weight on the floor. 0 = pure EV chase, 1 = pure defense. */
  lambda?: number;
  /** floor_target: minimum acceptable worst-case P&L (e.g. -50). */
  floorTarget?: number;
  maxStakeMultiple?: number;
  minImprovement?: number;
  top?: number;
}

interface Eval {
  floor: number;
  expected: number;
}

export interface BookStatus {
  /** best−worst spread across reachable scorelines */
  spread: number;
  /** locked P&L when flat */
  locked: number;
  /** true when the book's outcome barely depends on the result */
  flat: boolean;
}

/** A book is "closed" when best and worst case are nearly identical —
 *  every leg offsets; only the vig separates outcomes. Hedging a flat
 *  book only adds cost or re-opens risk. */
export function bookStatus(bets: Bet[], grid: ScorelineGrid): BookStatus {
  const s = summarize(bets, grid);
  const stake = bets.reduce((t, b) => t + b.stake, 0);
  const spread = s.bestCase - s.worstCase;
  const flat = bets.length > 0 && spread <= Math.max(2, 0.05 * stake);
  return { spread, locked: (s.bestCase + s.worstCase) / 2, flat };
}

function evalBook(bets: Bet[], grid: ScorelineGrid): Eval {
  const s = summarize(bets, grid);
  return { floor: s.worstCase, expected: s.expected };
}

function withHedge(bets: Bet[], quote: Quote, stake: number): Bet[] {
  if (stake <= 0) return bets;
  return [...bets, { id: "_h", selection: quote.selection, odds: quote.odds, stake }];
}

/** Strategy score: bigger is better. */
function score(e: Eval, strategy: HedgeStrategy, lambda: number): number {
  switch (strategy) {
    case "balanced":
      return (1 - lambda) * e.expected + lambda * e.floor;
    case "defensive":
    case "let_it_ride":
    default:
      return e.floor;
  }
}

function bestStakeByScore(
  bets: Bet[],
  grid: ScorelineGrid,
  quote: Quote,
  maxStake: number,
  strategy: HedgeStrategy,
  lambda: number,
): { stake: number; ev: Eval } {
  const tryStake = (s: number) => evalBook(withHedge(bets, quote, s), grid);
  const STEPS = 40;
  let best = { stake: 0, ev: tryStake(0) };
  let bestScore = score(best.ev, strategy, lambda);
  for (let i = 1; i <= STEPS; i++) {
    const s = (maxStake * i) / STEPS;
    const ev = tryStake(s);
    const sc = score(ev, strategy, lambda);
    if (sc > bestScore + 1e-9) {
      best = { stake: s, ev };
      bestScore = sc;
    }
  }
  const lo = Math.max(0, best.stake - maxStake / STEPS);
  const hi = Math.min(maxStake, best.stake + maxStake / STEPS);
  for (let i = 0; i <= 20; i++) {
    const s = lo + ((hi - lo) * i) / 20;
    const ev = tryStake(s);
    const sc = score(ev, strategy, lambda);
    if (sc > bestScore + 1e-9) {
      best = { stake: s, ev };
      bestScore = sc;
    }
  }
  return best;
}

/** Smallest stake achieving floor >= target (bisection on monotone-ish region). */
/** Best achievable floor for one instrument within the stake cap — used
 *  as the fallback when an exact floor target can't be reached. */
function bestAchievableFloor(
  bets: Bet[],
  grid: ScorelineGrid,
  quote: Quote,
  maxStake: number,
): { stake: number; ev: Eval } {
  const floorAt = (s: number) => evalBook(withHedge(bets, quote, s), grid);
  const STEPS = 60;
  let best = { stake: 0, ev: floorAt(0) };
  for (let i = 1; i <= STEPS; i++) {
    const s = (maxStake * i) / STEPS;
    const ev = floorAt(s);
    if (ev.floor > best.ev.floor + 1e-9) best = { stake: s, ev };
  }
  const lo = Math.max(0, best.stake - maxStake / STEPS);
  const hi = Math.min(maxStake, best.stake + maxStake / STEPS);
  for (let i = 0; i <= 20; i++) {
    const s = lo + ((hi - lo) * i) / 20;
    const ev = floorAt(s);
    if (ev.floor > best.ev.floor + 1e-9) best = { stake: s, ev };
  }
  return best;
}

function cheapestStakeForFloor(
  bets: Bet[],
  grid: ScorelineGrid,
  quote: Quote,
  maxStake: number,
  target: number,
): { stake: number; ev: Eval } | null {
  const floorAt = (s: number) => evalBook(withHedge(bets, quote, s), grid);
  // coarse scan for the FIRST stake meeting the target
  const STEPS = 60;
  for (let i = 0; i <= STEPS; i++) {
    const s = (maxStake * i) / STEPS;
    const ev = floorAt(s);
    if (ev.floor >= target) {
      // refine downwards
      let lo = Math.max(0, s - maxStake / STEPS);
      let hi = s;
      for (let k = 0; k < 20; k++) {
        const mid = (lo + hi) / 2;
        if (floorAt(mid).floor >= target) hi = mid;
        else lo = mid;
      }
      return { stake: hi, ev: floorAt(hi) };
    }
  }
  return null;
}

export function suggestHedges(
  bets: Bet[],
  grid: ScorelineGrid,
  quotes: Quote[],
  opts: HedgeOpts = {},
): HedgeSuggestion[] {
  if (bets.length === 0) return [];
  // A flat (fully offset) book cannot be improved by adding legs —
  // any "hedge" is either pure cost or re-opened risk. Applies to
  // every strategy.
  if (bookStatus(bets, grid).flat) return [];
  const strategy = opts.strategy ?? "defensive";
  const lambda = Math.min(1, Math.max(0, opts.lambda ?? 0.5));
  const bookStake = bets.reduce((s, b) => s + b.stake, 0);
  // Cap hedge size by the LARGEST existing leg, not the whole book —
  // a hedge bigger than any position it protects is a new bet, not a hedge.
  const maxLeg = Math.max(...bets.map((b) => b.stake));
  const maxStake = (opts.maxStakeMultiple ?? 1.25) * maxLeg;
  const minImp = opts.minImprovement ?? Math.max(1, 0.02 * bookStake);
  const base = evalBook(bets, grid);

  // "Let it ride": a +EV book rides untouched (works as a modifier on
  // any strategy, and as the legacy standalone strategy).
  if ((strategy === "let_it_ride" || opts.skipWhenPositiveEV) && base.expected >= 0) return [];

  const out: HedgeSuggestion[] = [];
  for (const q of quotes) {
    const already = bets.some(
      (b) =>
        b.selection.market === q.selection.market &&
        b.selection.side === q.selection.side &&
        b.selection.line === q.selection.line,
    );
    if (already) continue;

    if (strategy === "floor_target") {
      const target = opts.floorTarget ?? 0;
      if (base.floor >= target) return []; // already above target
      const res = cheapestStakeForFloor(bets, grid, q, maxStake, target);
      if (res && res.stake > 0 && res.ev.floor - base.floor >= Math.max(1, 0.02 * bookStake)) {
        out.push(mkSuggestion(q, res.stake, base, res.ev, `cheapest stake reaching a ${fmt$(target)} floor`));
        continue;
      }
      // Exact target unreachable with this instrument alone — fall back to
      // the BEST achievable floor (still capped at maxStake) rather than
      // silently offering nothing. Only surface it if it's a real improvement.
      const best = bestAchievableFloor(bets, grid, q, maxStake);
      if (best.stake > 0 && best.ev.floor - base.floor >= Math.max(1, 0.02 * bookStake)) {
        out.push(
          mkSuggestion(
            q,
            best.stake,
            base,
            best.ev,
            `closest achievable — a ${fmt$(target)} floor isn't reachable with a single hedge`,
          ),
        );
      }
    } else {
      const { stake, ev } = bestStakeByScore(bets, grid, q, maxStake, strategy, lambda);
      if (stake <= 0) continue;
      // HARD GUARD (all strategies): a hedge must never materially worsen
      // the worst case. Whatever the objective, a "hedge" that raises your
      // maximum loss is not a hedge — filter it before anything else.
      // (Balanced with low floor-weight would otherwise accept a
      // floor-wrecking, EV-raising bet because its blended score rose.)
      if (ev.floor < base.floor - 0.5) continue;
      const improved =
        strategy === "balanced"
          ? score(ev, strategy, lambda) - score(base, strategy, lambda) >= minImp &&
            ev.floor >= base.floor - 0.5
          : ev.floor - base.floor >= minImp;
      if (!improved) continue;
      // Efficiency gate (all strategies): the floor gained must at
      // least pay for the expected value given up. A hedge that costs
      // more EV than the protection it buys is bad advice.
      const floorGain = ev.floor - base.floor;
      const evLoss = base.expected - ev.expected;
      if (evLoss > 0 && floorGain < evLoss) continue;
      out.push(mkSuggestion(q, stake, base, ev));
    }
  }

  if (strategy === "floor_target") {
    out.sort((a, b) => a.stake - b.stake); // cheapest insurance first
  } else {
    out.sort(
      (a, b) =>
        score({ floor: b.floorAfter, expected: b.expectedAfter }, strategy, lambda) -
        score({ floor: a.floorAfter, expected: a.expectedAfter }, strategy, lambda),
    );
  }
  return out.slice(0, opts.top ?? 3);
}

function mkSuggestion(q: Quote, stake: number, base: Eval, after: Eval, extra = ""): HedgeSuggestion {
  return {
    quote: q,
    stake: round2(stake),
    floorBefore: round2(base.floor),
    floorAfter: round2(after.floor),
    expectedAfter: round2(after.expected),
    rationale: describe(q, stake, base.floor, after.floor) + (extra ? ` (${extra})` : ""),
  };
}

function describe(q: Quote, stake: number, before: number, after: number) {
  const sel = q.selection;
  const name =
    sel.market === "1X2"
      ? `${sel.side} (match odds)`
      : sel.market === "OU"
        ? `${sel.side} ${sel.line} goals`
        : `${sel.side} ${fmtLine(sel.line!)} (Asian)`;
  return `Back ${name} @ ${q.odds.toFixed(2)} for $${stake.toFixed(0)} → worst case ${fmt$(before)} → ${fmt$(after)}.`;
}

const fmtLine = (l: number) => (l > 0 ? `+${l}` : `${l}`);
const fmt$ = (v: number) => (v < 0 ? `−$${Math.abs(v).toFixed(0)}` : `+$${v.toFixed(0)}`);
// Round stakes DOWN: rounding up can breach the stake cap by a cent.
const round2 = (v: number) => Math.floor(v * 100) / 100;

/** Cells with zero probability (unreachable given current score). */
export function deadCells(grid: ScorelineGrid): boolean[][] {
  const dead: boolean[][] = [];
  for (let h = 0; h <= GRID_MAX; h++) {
    dead.push([]);
    for (let a = 0; a <= GRID_MAX; a++) dead[h].push(grid[h][a] <= 1e-12);
  }
  return dead;
}

export { settle };
