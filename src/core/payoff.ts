// ── Payoff: settle bets against scorelines, build the P&L surface ──

import {
  GRID_MAX,
  type Bet,
  type RiskSummary,
  type ScorelineGrid,
  type Selection,
} from "./types.ts";

/**
 * Settlement multiplier for a 1-unit stake at the given final score.
 * Returns profit per unit stake: (odds−1) on win, −1 on loss, 0 on push.
 * Handles Asian quarter-lines by splitting across adjacent half-lines.
 */
export function settle(
  sel: Selection,
  odds: number,
  h: number,
  a: number,
): number {
  const win = odds - 1;
  switch (sel.market) {
    case "1X2": {
      const res = h > a ? "HOME" : h < a ? "AWAY" : "DRAW";
      return res === sel.side ? win : -1;
    }
    case "OU": {
      const line = sel.line!;
      const total = h + a;
      if (isQuarter(line)) {
        return (
          0.5 * settle({ ...sel, line: line - 0.25 }, odds, h, a) +
          0.5 * settle({ ...sel, line: line + 0.25 }, odds, h, a)
        );
      }
      if (total === line) return 0; // push on whole lines
      const over = total > line;
      return (sel.side === "OVER") === over ? win : -1;
    }
    case "AH": {
      const line = sel.line!; // handicap applied to HOME
      if (isQuarter(line)) {
        return (
          0.5 * settle({ ...sel, line: line - 0.25 }, odds, h, a) +
          0.5 * settle({ ...sel, line: line + 0.25 }, odds, h, a)
        );
      }
      const adj = h + line - a;
      if (adj === 0) return 0; // push
      const homeCovers = adj > 0;
      return (sel.side === "HOME") === homeCovers ? win : -1;
    }
  }
}

function isQuarter(line: number): boolean {
  return Math.abs((line * 4) % 2) === 1; // .25 or .75
}

/** P&L of the whole book at one final score. */
export function bookPnl(bets: Bet[], h: number, a: number): number {
  return bets.reduce((s, b) => s + b.stake * settle(b.selection, b.odds, h, a), 0);
}

/** Full risk summary of a book against a probability grid. */
export function summarize(bets: Bet[], grid: ScorelineGrid): RiskSummary {
  const pnl: number[][] = [];
  let expected = 0;
  let worstCase = Infinity,
    bestCase = -Infinity;
  let worstCell = { h: 0, a: 0 },
    bestCell = { h: 0, a: 0 };
  for (let h = 0; h <= GRID_MAX; h++) {
    pnl.push([]);
    for (let a = 0; a <= GRID_MAX; a++) {
      const v = bookPnl(bets, h, a);
      pnl[h].push(v);
      expected += v * grid[h][a];
      // only count reachable cells for worst/best (prob > tiny epsilon)
      if (grid[h][a] > 1e-9) {
        if (v < worstCase) {
          worstCase = v;
          worstCell = { h, a };
        }
        if (v > bestCase) {
          bestCase = v;
          bestCell = { h, a };
        }
      }
    }
  }
  if (!isFinite(worstCase)) worstCase = 0;
  if (!isFinite(bestCase)) bestCase = 0;
  return { expected, worstCase, worstCell, bestCase, bestCell, pnl };
}
