// ── Mispricing / internal-consistency checks ───────────────────────
// All markets resolve off one scoreline, which OVERDETERMINES the
// system. We difference the Over/Under ladder into implied
// goal-band probabilities (Breeden–Litzenberger on goals) and check
// for butterfly violations (negative densities), plus monotonicity
// on the Asian handicap ladder. A violation is riskless relative
// value — a mispricing signal.

import type { Quote, ScorelineGrid } from "./types.ts";
import { GRID_MAX } from "./types.ts";
import { devigTwoWay } from "./devig.ts";

export interface LadderBand {
  label: string;
  p: number; // implied probability of the band
  violation: boolean;
}

export interface LadderCheckResult {
  ouBands: LadderBand[];
  ouConsistent: boolean;
  ahConsistent: boolean;
  ahDetail: string;
  hasData: boolean;
}

/** Only use clean half-integer lines for banding (skip quarter/whole lines). */
const isHalfLine = (l: number) => Math.abs((l * 2) % 2) === 1;

export function checkMispricing(quotes: Quote[]): LadderCheckResult {
  // ── O/U ladder → implied goal bands ──
  const ouLines = [...new Set(
    quotes
      .filter((q) => q.selection.market === "OU" && q.selection.line !== undefined && isHalfLine(q.selection.line))
      .map((q) => q.selection.line!),
  )].sort((a, b) => a - b);

  const pOver = new Map<number, number>();
  for (const l of ouLines) {
    const over = quotes.find((q) => q.selection.market === "OU" && q.selection.side === "OVER" && q.selection.line === l);
    const under = quotes.find((q) => q.selection.market === "OU" && q.selection.side === "UNDER" && q.selection.line === l);
    if (over && under) pOver.set(l, devigTwoWay(over.odds, under.odds));
  }
  const lines = [...pOver.keys()].sort((a, b) => a - b);

  const ouBands: LadderBand[] = [];
  let ouConsistent = true;
  if (lines.length >= 1) {
    // Band below the lowest line
    const first = pOver.get(lines[0])!;
    ouBands.push({ label: `≤ ${Math.floor(lines[0])} goals`, p: 1 - first, violation: 1 - first < -1e-6 });
    for (let i = 0; i + 1 < lines.length; i++) {
      const p = pOver.get(lines[i])! - pOver.get(lines[i + 1])!;
      const violation = p < -1e-6;
      if (violation) ouConsistent = false;
      ouBands.push({
        label: `${Math.ceil(lines[i])}–${Math.floor(lines[i + 1])} goals`,
        p,
        violation,
      });
    }
    const last = pOver.get(lines[lines.length - 1])!;
    ouBands.push({ label: `> ${Math.floor(lines[lines.length - 1])} goals`, p: last, violation: last < -1e-6 });
  }

  // ── AH ladder monotonicity ──
  // P(home covers at line l) must be non-decreasing in l (a bigger
  // head start can never hurt).
  const ahLines = [...new Set(
    quotes
      .filter((q) => q.selection.market === "AH" && q.selection.line !== undefined)
      .map((q) => q.selection.line!),
  )].sort((a, b) => a - b);

  let ahConsistent = true;
  let ahDetail = "";
  let prev: { l: number; p: number } | null = null;
  for (const l of ahLines) {
    const home = quotes.find((q) => q.selection.market === "AH" && q.selection.side === "HOME" && q.selection.line === l);
    const away = quotes.find((q) => q.selection.market === "AH" && q.selection.side === "AWAY" && q.selection.line === l);
    if (!home || !away) continue;
    const p = devigTwoWay(home.odds, away.odds);
    // 1% threshold: TxLINE Pct granularity makes sub-1% wobbles rounding noise.
    if (prev && p < prev.p - 0.01) {
      ahConsistent = false;
      ahDetail = `P(cover) fell from ${(prev.p * 100).toFixed(1)}% @ ${prev.l} to ${(p * 100).toFixed(1)}% @ ${l}`;
    }
    prev = { l, p };
  }

  return {
    ouBands,
    ouConsistent,
    ahConsistent,
    ahDetail,
    hasData: ouBands.length > 0 || ahLines.length > 0,
  };
}

/** Full goal-count distribution (0,1,2,3,4,5+) from the calibrated model
 *  grid — the same grid that drives the heatmap. Always complete, unlike
 *  the market ladder, which thins out in-play as the main line moves. */
export function goalDistribution(grid: ScorelineGrid): { label: string; p: number }[] {
  const buckets = [0, 0, 0, 0, 0, 0]; // 0,1,2,3,4,5+
  for (let h = 0; h <= GRID_MAX; h++)
    for (let a = 0; a <= GRID_MAX; a++) {
      const t = h + a;
      buckets[Math.min(5, t)] += grid[h][a];
    }
  return buckets.map((p, i) => ({ label: i === 5 ? "5+ goals" : `${i} goal${i === 1 ? "" : "s"}`, p }));
}

/** Per-team goal-count marginals (0..5+) from the calibrated grid.
 *  Confidence note: the TOTAL is pinned tightly by the O/U market; the
 *  home/away split is inferred from 1X2 supremacy under an
 *  independent-Poisson assumption — treat as model-implied. */
export function teamGoalMarginals(grid: ScorelineGrid): {
  home: { label: string; p: number }[];
  away: { label: string; p: number }[];
} {
  const hb = [0, 0, 0, 0, 0, 0];
  const ab = [0, 0, 0, 0, 0, 0];
  for (let h = 0; h <= GRID_MAX; h++)
    for (let a = 0; a <= GRID_MAX; a++) {
      hb[Math.min(5, h)] += grid[h][a];
      ab[Math.min(5, a)] += grid[h][a];
    }
  const lab = (i: number) => (i === 5 ? "5+" : `${i}`);
  return {
    home: hb.map((p, i) => ({ label: lab(i), p })),
    away: ab.map((p, i) => ({ label: lab(i), p })),
  };
}
