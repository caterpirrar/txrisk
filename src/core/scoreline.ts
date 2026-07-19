// ── Scoreline distribution ─────────────────────────────────────────
// Calibrates independent Poisson goal rates for the REMAINDER of the
// match so the model reproduces the live, devigged market:
//   • total remaining-goal rate λT  ← from the Over/Under line
//   • home/away split (supremacy)  ← from the 1X2 market
// Final score = current score + Poisson remainder. In-play odds already
// condition on score & clock, so calibrating the remainder is exact.

import { GRID_MAX, type ScorelineGrid } from "./types.ts";

function poissonPmf(lambda: number, k: number): number {
  // stable enough for lambda in (0, ~12], k <= GRID_MAX
  let p = Math.exp(-lambda);
  for (let i = 1; i <= k; i++) p *= lambda / i;
  return p;
}

/** Joint grid over REMAINING goals: g[h][a] = P(h more home, a more away). */
function remainderGrid(lambdaH: number, lambdaA: number): ScorelineGrid {
  const ph: number[] = [];
  const pa: number[] = [];
  for (let k = 0; k <= GRID_MAX; k++) {
    ph.push(poissonPmf(lambdaH, k));
    pa.push(poissonPmf(lambdaA, k));
  }
  // fold the tail into the last bucket so the grid sums to 1
  const tailH = 1 - ph.reduce((s, p) => s + p, 0);
  const tailA = 1 - pa.reduce((s, p) => s + p, 0);
  ph[GRID_MAX] += Math.max(0, tailH);
  pa[GRID_MAX] += Math.max(0, tailA);
  return ph.map((p) => pa.map((q) => p * q));
}

/** Shift a remainder grid by the current score → final-score grid. */
function shiftByScore(g: ScorelineGrid, h0: number, a0: number): ScorelineGrid {
  const out: ScorelineGrid = Array.from({ length: GRID_MAX + 1 }, () =>
    new Array(GRID_MAX + 1).fill(0),
  );
  for (let h = 0; h <= GRID_MAX; h++)
    for (let a = 0; a <= GRID_MAX; a++) {
      const H = Math.min(GRID_MAX, h + h0);
      const A = Math.min(GRID_MAX, a + a0);
      out[H][A] += g[h][a];
    }
  return out;
}

export function probHomeWin(g: ScorelineGrid): number {
  let s = 0;
  for (let h = 0; h <= GRID_MAX; h++)
    for (let a = 0; a < h; a++) s += g[h][a];
  return s;
}
export function probDraw(g: ScorelineGrid): number {
  let s = 0;
  for (let h = 0; h <= GRID_MAX; h++) s += g[h][h];
  return s;
}
export function probOver(g: ScorelineGrid, line: number): number {
  let s = 0;
  for (let h = 0; h <= GRID_MAX; h++)
    for (let a = 0; a <= GRID_MAX; a++) if (h + a > line) s += g[h][a];
  return s;
}

function bisect(
  f: (x: number) => number,
  lo: number,
  hi: number,
  iters = 60,
): number {
  let flo = f(lo);
  for (let i = 0; i < iters; i++) {
    const mid = (lo + hi) / 2;
    const fm = f(mid);
    if (flo * fm <= 0) hi = mid;
    else {
      lo = mid;
      flo = fm;
    }
  }
  return (lo + hi) / 2;
}

export interface Calibration {
  lambdaHomeRemaining: number;
  lambdaAwayRemaining: number;
  /** Final-score grid, P(final = h–a), including goals already scored. */
  grid: ScorelineGrid;
}

/**
 * Calibrate remaining-goal rates to live devigged targets.
 * @param pHome  devigged P(home wins match)
 * @param pDraw  devigged P(draw)
 * @param pOverLine devigged P(total goals > ouLine)
 * @param ouLine e.g. 2.5 (refers to TOTAL match goals)
 * @param h0,a0  current score
 */
export function calibrate(
  pHome: number,
  pDraw: number,
  pOverLine: number,
  ouLine: number,
  h0: number,
  a0: number,
): Calibration {
  // 1) total remaining rate from the O/U target
  const overTarget = Math.min(0.999, Math.max(0.001, pOverLine));
  const fTotal = (lt: number) => {
    const g = shiftByScore(remainderGrid(lt / 2, lt / 2), h0, a0);
    return probOver(g, ouLine) - overTarget;
  };
  // P(over) is monotone increasing in λT
  const lambdaT = bisect(fTotal, 1e-4, 12);

  // 2) split via log-ratio r = ln(λH/λA) from the home-win target
  const pHomeT = Math.min(0.999, Math.max(0.001, pHome));
  const fSplit = (r: number) => {
    const lh = (lambdaT * Math.exp(r)) / (1 + Math.exp(r));
    const la = lambdaT - lh;
    const g = shiftByScore(remainderGrid(lh, la), h0, a0);
    return probHomeWin(g) - pHomeT;
  };
  const r = bisect(fSplit, -6, 6);
  const lambdaH = (lambdaT * Math.exp(r)) / (1 + Math.exp(r));
  const lambdaA = lambdaT - lambdaH;

  const grid = shiftByScore(remainderGrid(lambdaH, lambdaA), h0, a0);
  return { lambdaHomeRemaining: lambdaH, lambdaAwayRemaining: lambdaA, grid };
  // Note: pDraw isn't independently fit (2 free params). We report model
  // draw prob so the UI can show calibration error honestly.
}
