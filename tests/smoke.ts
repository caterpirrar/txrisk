// Smoke test — run with: node tests/smoke.ts   (Node 22+ strips types)
import { impliedProb, devigMarket, devigTwoWay } from "../src/core/devig.ts";
import { calibrate, probHomeWin, probDraw, probOver } from "../src/core/scoreline.ts";
import { settle, summarize, bookPnl } from "../src/core/payoff.ts";
import { suggestHedges } from "../src/core/hedge.ts";
import type { Bet, Quote } from "../src/core/types.ts";

let failures = 0;
function check(name: string, got: number, want: number, tol = 1e-6) {
  const ok = Math.abs(got - want) <= tol;
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  got=${got.toFixed(6)} want=${want.toFixed(6)}`);
}

// ── devig ──
check("impliedProb(2.0)", impliedProb(2.0), 0.5);
const { probs, overround } = devigMarket([
  { selection: { market: "1X2", side: "HOME" }, odds: 1.9 },
  { selection: { market: "1X2", side: "DRAW" }, odds: 3.5 },
  { selection: { market: "1X2", side: "AWAY" }, odds: 4.5 },
]);
check("1X2 overround", overround, 1 / 1.9 + 1 / 3.5 + 1 / 4.5 - 1);
check("1X2 probs sum to 1", probs[0] + probs[1] + probs[2], 1);
check("devigTwoWay symmetric", devigTwoWay(2.0, 2.0), 0.5);

// ── settlement (hand-computed) ──
// Back HOME @2.10: home 2-1 → +1.10/unit; 1-1 → −1
check("1X2 home win", settle({ market: "1X2", side: "HOME" }, 2.1, 2, 1), 1.1);
check("1X2 home lose", settle({ market: "1X2", side: "HOME" }, 2.1, 1, 1), -1);
// Over 2.5 @1.90: 2-1 (3 goals) → +0.9 ; 1-1 → −1
check("OU over win", settle({ market: "OU", side: "OVER", line: 2.5 }, 1.9, 2, 1), 0.9);
check("OU over lose", settle({ market: "OU", side: "OVER", line: 2.5 }, 1.9, 1, 1), -1);
// Whole line push: Over 2.0, total exactly 2 → 0
check("OU push", settle({ market: "OU", side: "OVER", line: 2 }, 1.9, 1, 1), 0);
// AH −1.5 home: 2-0 covers → win; 1-0 → lose
check("AH -1.5 cover", settle({ market: "AH", side: "HOME", line: -1.5 }, 2.0, 2, 0), 1.0);
check("AH -1.5 fail", settle({ market: "AH", side: "HOME", line: -1.5 }, 2.0, 1, 0), -1);
// AH quarter line −0.25 home, draw 1-1 → half push half lose = −0.5
check("AH quarter split", settle({ market: "AH", side: "HOME", line: -0.25 }, 2.0, 1, 1), -0.5);

// ── book P&L: the exact two-leg example from the design ──
const book: Bet[] = [
  { id: "1", selection: { market: "1X2", side: "HOME" }, odds: 2.1, stake: 100 },
  { id: "2", selection: { market: "OU", side: "OVER", line: 2.5 }, odds: 1.9, stake: 50 },
];
check("book 0-0 (both lose)", bookPnl(book, 0, 0), -150);
check("book 1-0 (win, under)", bookPnl(book, 1, 0), 110 - 50);
check("book 2-1 (both win)", bookPnl(book, 2, 1), 110 + 45);
check("book 1-2 (lose, over saves)", bookPnl(book, 1, 2), -100 + 45);

// ── calibration: model must reproduce its targets ──
const cal = calibrate(0.5, 0.27, 0.55, 2.5, 0, 0);
check("calib reproduces P(home)", probHomeWin(cal.grid), 0.5, 1e-3);
check("calib reproduces P(over2.5)", probOver(cal.grid, 2.5), 0.55, 1e-3);
let gridSum = 0;
for (const row of cal.grid) for (const p of row) gridSum += p;
check("grid sums to 1", gridSum, 1, 1e-6);
console.log(`      (model draw prob: ${(probDraw(cal.grid) * 100).toFixed(1)}% vs market 27%)`);

// ── in-play conditioning: at 2-0, scorelines below 2-0 are dead ──
const inPlay = calibrate(0.9, 0.07, 0.8, 2.5, 2, 0);
check("P(final 0-0) = 0 at score 2-0", inPlay.grid[0][0], 0);
check("P(final 1-1) = 0 at score 2-0", inPlay.grid[1][1], 0);
check("P(final home<2) = 0", inPlay.grid[1][0] + inPlay.grid[0][1], 0);

// ── risk summary + hedge search ──
const risk = summarize(book, cal.grid);
check("worst case is -150 pre-match", risk.worstCase, -150);
console.log(`      worst cell: ${risk.worstCell.h}-${risk.worstCell.a}, expected: ${risk.expected.toFixed(2)}`);

const quotes: Quote[] = [
  { selection: { market: "1X2", side: "HOME" }, odds: 2.1 },
  { selection: { market: "1X2", side: "DRAW" }, odds: 3.4 },
  { selection: { market: "1X2", side: "AWAY" }, odds: 3.9 },
  { selection: { market: "OU", side: "OVER", line: 2.5 }, odds: 1.9 },
  { selection: { market: "OU", side: "UNDER", line: 2.5 }, odds: 2.0 },
  { selection: { market: "AH", side: "HOME", line: -0.5 }, odds: 2.05 },
  { selection: { market: "AH", side: "AWAY", line: 0.5 }, odds: 1.85 },
];
const hedges = suggestHedges(book, cal.grid, quotes);
console.log(`      ${hedges.length} hedge suggestion(s):`);
for (const h of hedges) {
  console.log(`      • ${h.rationale}`);
  if (h.floorAfter <= h.floorBefore) {
    failures++;
    console.log("FAIL  hedge must improve the floor");
  }
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
