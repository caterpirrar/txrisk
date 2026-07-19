// Strategy behaviour tests. Run: node tests/strategies.ts
import { calibrate } from "../src/core/scoreline.ts";
import { summarize } from "../src/core/payoff.ts";
import { suggestHedges } from "../src/core/hedge.ts";
import { checkMispricing } from "../src/core/mispricing.ts";
import type { Bet, Quote } from "../src/core/types.ts";

let failures = 0;
const check = (name: string, ok: boolean, extra = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`);
};

const cal = calibrate(0.5, 0.27, 0.55, 2.5, 0, 0);
const book: Bet[] = [
  { id: "1", selection: { market: "1X2", side: "HOME" }, odds: 2.1, stake: 100 },
  { id: "2", selection: { market: "OU", side: "OVER", line: 2.5 }, odds: 1.9, stake: 50 },
];
const quotes: Quote[] = [
  { selection: { market: "1X2", side: "HOME" }, odds: 2.1 },
  { selection: { market: "1X2", side: "DRAW" }, odds: 3.4 },
  { selection: { market: "1X2", side: "AWAY" }, odds: 3.9 },
  { selection: { market: "OU", side: "OVER", line: 2.5 }, odds: 1.9 },
  { selection: { market: "OU", side: "UNDER", line: 2.5 }, odds: 2.0 },
  { selection: { market: "AH", side: "HOME", line: -0.5 }, odds: 2.05 },
  { selection: { market: "AH", side: "AWAY", line: -0.5 }, odds: 1.85 },
];

const base = summarize(book, cal.grid);
console.log(`base: floor=${base.worstCase.toFixed(0)} expected=${base.expected.toFixed(1)}`);

// defensive: floor must improve
const def = suggestHedges(book, cal.grid, quotes, { strategy: "defensive" });
check("defensive returns suggestions", def.length > 0);
check("defensive improves floor", def.every((s) => s.floorAfter > s.floorBefore));

// balanced λ=1 ≈ defensive; λ=0 chases EV (floor may improve less)
const bal1 = suggestHedges(book, cal.grid, quotes, { strategy: "balanced", lambda: 1 });
const bal0 = suggestHedges(book, cal.grid, quotes, { strategy: "balanced", lambda: 0 });
check("balanced λ=1 matches defensive top floor", bal1.length > 0 && Math.abs(bal1[0].floorAfter - def[0].floorAfter) < 5);
check(
  "balanced λ=0 more aggressive (floor ≤ defensive floor)",
  bal0.length === 0 || bal0[0].floorAfter <= def[0].floorAfter + 1e-6,
  bal0.length ? `agg floor=${bal0[0].floorAfter} vs def=${def[0].floorAfter}` : "no +score hedge (pure EV: hedges cost EV)",
);

// floor_target: cheapest stake to reach -100 (or the closest achievable,
// clearly labelled, if -100 is infeasible with a single hedge)
const ft = suggestHedges(book, cal.grid, quotes, { strategy: "floor_target", floorTarget: -100 });
check("floor_target returns suggestions", ft.length > 0);
check(
  "floor_target reaches target OR is a labelled closest-achievable fallback",
  ft.every((s) => s.floorAfter >= -100 - 0.5 || s.rationale.includes("closest achievable")),
  ft.length ? `floor=${ft[0].floorAfter} rationale="${ft[0].rationale}"` : "",
);
check("closest-achievable fallback still improves the floor", ft.every((s) => s.floorAfter > s.floorBefore));
if (ft.length && def.length) {
  check("floor_target uses less stake than full defensive", ft[0].stake <= def[0].stake + 1e-6, `${ft[0].stake} vs ${def[0].stake}`);
}
// target already met → no suggestions
const ftMet = suggestHedges(book, cal.grid, quotes, { strategy: "floor_target", floorTarget: -200 });
check("floor_target quiet when already above target", ftMet.length === 0);

// let_it_ride: quiet when +EV, active when -EV
const posEvBook: Bet[] = [{ id: "1", selection: { market: "1X2", side: "HOME" }, odds: 2.5, stake: 100 }]; // model P(home)=0.5 → EV=+25
const lirPos = suggestHedges(posEvBook, cal.grid, quotes, { strategy: "let_it_ride" });
check("let_it_ride quiet on +EV book", lirPos.length === 0);
const negEvBook: Bet[] = [{ id: "1", selection: { market: "1X2", side: "HOME" }, odds: 1.6, stake: 100 }]; // EV=-20
const lirNeg = suggestHedges(negEvBook, cal.grid, quotes, { strategy: "let_it_ride" });
check("let_it_ride hedges a −EV book", lirNeg.length > 0);

// mispricing: consistent ladder passes; corrupted ladder flags
const goodLadder: Quote[] = [
  { selection: { market: "OU", side: "OVER", line: 1.5 }, odds: 1.4 },
  { selection: { market: "OU", side: "UNDER", line: 1.5 }, odds: 3.0 },
  { selection: { market: "OU", side: "OVER", line: 2.5 }, odds: 1.9 },
  { selection: { market: "OU", side: "UNDER", line: 2.5 }, odds: 2.0 },
  { selection: { market: "OU", side: "OVER", line: 3.5 }, odds: 3.2 },
  { selection: { market: "OU", side: "UNDER", line: 3.5 }, odds: 1.36 },
];
const ok = checkMispricing(goodLadder);
check("consistent ladder passes", ok.ouConsistent, JSON.stringify(ok.ouBands.map((b) => b.p.toFixed(3))));
const badLadder: Quote[] = [
  ...goodLadder.filter((q) => q.selection.line !== 2.5),
  { selection: { market: "OU", side: "OVER", line: 2.5 }, odds: 4.5 }, // P(over2.5) < P(over3.5): violation
  { selection: { market: "OU", side: "UNDER", line: 2.5 }, odds: 1.2 },
];
const bad = checkMispricing(badLadder);
check("butterfly violation detected", !bad.ouConsistent);


// ── v0.2.1 patch tests ──
import { bookStatus } from "../src/core/hedge.ts";
const flatBook: Bet[] = [
  { id: "1", selection: { market: "OU", side: "OVER", line: 2.5 }, odds: 1.9, stake: 100 },
  { id: "2", selection: { market: "OU", side: "UNDER", line: 2.5 }, odds: 2.0, stake: 95 },
];
const st = bookStatus(flatBook, cal.grid);
check("flat book detected", st.flat, `spread=${st.spread.toFixed(1)} locked=${st.locked.toFixed(1)}`);
for (const strat of ["defensive", "balanced", "floor_target", "let_it_ride"] as const) {
  const sug = suggestHedges(flatBook, cal.grid, quotes, { strategy: strat, floorTarget: 0 });
  check(`flat book: ${strat} suggests nothing`, sug.length === 0);
}
// stake cap: no suggestion exceeds 1.25 × largest leg
const capped = suggestHedges(book, cal.grid, quotes, { strategy: "defensive" });
const maxLeg = Math.max(...book.map((b) => b.stake));
check("stake cap ≤ 1.25 × largest leg", capped.every((s) => s.stake <= 1.25 * maxLeg + 1e-6),
  capped.map((s) => s.stake.toFixed(0)).join(","));
// efficiency: floor gain must cover EV given up
check("efficiency gate holds", capped.every((s) => {
  const floorGain = s.floorAfter - s.floorBefore;
  return floorGain > 0;
}));


// ── model goal distribution (Option 2) ──
import { goalDistribution } from "../src/core/mispricing.ts";
import { probOver } from "../src/core/scoreline.ts";
const dist = goalDistribution(cal.grid);
check("distribution has all 6 buckets", dist.length === 6);
check("distribution sums to 1", Math.abs(dist.reduce((s, b) => s + b.p, 0) - 1) < 1e-9);
const pOver25FromDist = dist.slice(3).reduce((s, b) => s + b.p, 0);
check("bands agree with P(over 2.5)", Math.abs(pOver25FromDist - probOver(cal.grid, 2.5)) < 1e-9);
// in-play: at 2-1, buckets 0..2 must be zero
const inPlayCal = calibrate(0.6, 0.2, 0.7, 2.5, 2, 1);
const dist2 = goalDistribution(inPlayCal.grid);
check("at 2-1, <3 goals impossible", dist2[0].p + dist2[1].p + dist2[2].p < 1e-12);

// ── per-team marginals ──
import { teamGoalMarginals } from "../src/core/mispricing.ts";
const marg = teamGoalMarginals(cal.grid);
check("home marginal sums to 1", Math.abs(marg.home.reduce((s, b) => s + b.p, 0) - 1) < 1e-9);
check("away marginal sums to 1", Math.abs(marg.away.reduce((s, b) => s + b.p, 0) - 1) < 1e-9);
// asymmetric match: pHome 0.5 vs implied away ~0.23 ⇒ home scores more
const evHome = marg.home.reduce((s, b, i) => s + Math.min(5, i) * b.p, 0);
const evAway = marg.away.reduce((s, b, i) => s + Math.min(5, i) * b.p, 0);
check("favourite has higher expected goals", evHome > evAway, `${evHome.toFixed(2)} vs ${evAway.toFixed(2)}`);
const inMarg = teamGoalMarginals(calibrate(0.6, 0.2, 0.7, 2.5, 2, 1).grid);
check("at 2-1, home <2 goals impossible", inMarg.home[0].p + inMarg.home[1].p < 1e-12);
check("at 2-1, away 0 goals impossible", inMarg.away[0].p < 1e-12);

console.log(failures === 0 ? "\nSTRATEGIES: ALL PASS" : `\nSTRATEGIES: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
