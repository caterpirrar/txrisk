// ── De-vig: recover true probabilities from quoted odds ────────────
// Quoted odds embed the bookmaker's margin (overround): raw implied
// probabilities across a complete market sum to >1. We renormalise
// (proportional / "multiplicative" method) to get a proper measure.

import type { Quote } from "./types.ts";

/** Raw implied probability of a single decimal-odds quote. */
export function impliedProb(odds: number): number {
  if (!(odds > 1)) throw new Error(`odds must be > 1, got ${odds}`);
  return 1 / odds;
}

/**
 * De-vig a complete, mutually-exclusive market (all outcomes present).
 * Returns probabilities summing to 1, plus the overround for display.
 */
export function devigMarket(quotes: Quote[]): {
  probs: number[];
  overround: number;
} {
  const raw = quotes.map((q) => impliedProb(q.odds));
  const sum = raw.reduce((s, p) => s + p, 0);
  return { probs: raw.map((p) => p / sum), overround: sum - 1 };
}

/**
 * De-vig a two-way market given both sides (e.g. Over/Under at one line,
 * or an Asian handicap pair). Returns P(first side).
 */
export function devigTwoWay(oddsA: number, oddsB: number): number {
  const a = impliedProb(oddsA);
  const b = impliedProb(oddsB);
  return a / (a + b);
}
