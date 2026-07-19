// ── Adversarial property tests ─────────────────────────────────────
// Generates hundreds of RANDOM books and market states and checks that
// the probability engine and hedge optimiser never break their own
// promises. This is the deep assurance for hedging + probability
// correctness: not "does it work on my example" but "can I find ANY
// case where it lies."  Run: node tests/property.ts
import { calibrate, probHomeWin, probDraw, probOver } from "../src/core/scoreline.ts";
import { settle, summarize } from "../src/core/payoff.ts";
import { suggestHedges, bookStatus, type HedgeStrategy } from "../src/core/hedge.ts";
import type { Bet, Quote, Selection } from "../src/core/types.ts";
import { GRID_MAX } from "../src/core/types.ts";

let failures = 0;
let checks = 0;
function check(name: string, ok: boolean, detail = "") {
  checks++;
  if (!ok) {
    failures++;
    console.log(`FAIL  ${name}  ${detail}`);
  }
}

// deterministic PRNG so failures are reproducible
let seed = 424242;
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
const uniform = (lo: number, hi: number) => lo + rnd() * (hi - lo);

// ── 1. Probability engine invariants (300 random market states) ──
console.log("── probability engine ──");
for (let i = 0; i < 300; i++) {
  const pHome = uniform(0.05, 0.85);
  const pDraw = uniform(0.05, Math.min(0.5, 0.95 - pHome));
  const pOver = uniform(0.1, 0.9);
  const h0 = Math.floor(rnd() * 4);
  const a0 = Math.floor(rnd() * 4);
  const cal = calibrate(pHome, pDraw, pOver, 2.5, h0, a0);

  let sum = 0, neg = false;
  for (const row of cal.grid) for (const p of row) { sum += p; if (p < -1e-12) neg = true; }
  check(`grid sums to 1 (case ${i})`, Math.abs(sum - 1) < 1e-6, `sum=${sum}`);
  check(`no negative probabilities (case ${i})`, !neg);

  // impossible cells: final score can't be below current score
  let leak = 0;
  for (let h = 0; h < h0; h++) for (let a = 0; a <= GRID_MAX; a++) leak += cal.grid[h][a];
  for (let h = h0; h <= GRID_MAX; h++) for (let a = 0; a < a0; a++) leak += cal.grid[h][a];
  check(`no probability below current score ${h0}-${a0} (case ${i})`, leak < 1e-12, `leak=${leak}`);

  // calibration honesty: reproduces its targets (when reachable)
  const overReachable = h0 + a0 <= 2; // if 3+ goals already, P(over2.5)=1 regardless
  if (overReachable) {
    check(`calibration reproduces P(over) (case ${i})`, Math.abs(probOver(cal.grid, 2.5) - pOver) < 5e-3,
      `target=${pOver.toFixed(3)} got=${probOver(cal.grid, 2.5).toFixed(3)}`);
  }
  const homeWinReachable = pHome > 0.005 && pHome < 0.995;
  if (homeWinReachable && h0 === 0 && a0 === 0) {
    check(`calibration reproduces P(home) (case ${i})`, Math.abs(probHomeWin(cal.grid) - pHome) < 5e-3,
      `target=${pHome.toFixed(3)} got=${probHomeWin(cal.grid).toFixed(3)}`);
  }
}

// ── 2. Settlement invariants (500 random bets × scores) ──
console.log("── settlement ──");
for (let i = 0; i < 500; i++) {
  const h = Math.floor(rnd() * 8), a = Math.floor(rnd() * 8);
  const odds = uniform(1.05, 15);
  // 1X2 partition: exactly one of H/D/A wins at any score
  const wins = ["HOME", "DRAW", "AWAY"].filter(
    (s) => settle({ market: "1X2", side: s as Selection["side"] }, odds, h, a) > 0,
  );
  check(`1X2 exactly one winner (case ${i})`, wins.length === 1, `${h}-${a}: ${wins}`);

  // quarter-line AH = average of adjacent half lines
  const line = pick([-1.25, -0.75, -0.25, 0.25, 0.75, 1.25]);
  const q = settle({ market: "AH", side: "HOME", line }, odds, h, a);
  const lo = settle({ market: "AH", side: "HOME", line: line - 0.25 }, odds, h, a);
  const hi = settle({ market: "AH", side: "HOME", line: line + 0.25 }, odds, h, a);
  check(`AH quarter = avg of halves (case ${i})`, Math.abs(q - (lo + hi) / 2) < 1e-12);

  // OU whole-line push
  const total = h + a;
  check(`OU push on exact whole line (case ${i})`,
    settle({ market: "OU", side: "OVER", line: total }, odds, h, a) === 0);
}

// ── 3. Hedge optimiser promises (200 random books × strategies) ──
console.log("── hedge optimiser ──");
const mkQuotes = (): Quote[] => [
  { selection: { market: "1X2", side: "HOME" }, odds: uniform(1.3, 5) },
  { selection: { market: "1X2", side: "DRAW" }, odds: uniform(2.5, 6) },
  { selection: { market: "1X2", side: "AWAY" }, odds: uniform(1.3, 8) },
  { selection: { market: "OU", side: "OVER", line: 2.5 }, odds: uniform(1.3, 4) },
  { selection: { market: "OU", side: "UNDER", line: 2.5 }, odds: uniform(1.3, 4) },
  { selection: { market: "AH", side: "HOME", line: -0.5 }, odds: uniform(1.4, 4) },
  { selection: { market: "AH", side: "AWAY", line: -0.5 }, odds: uniform(1.4, 4) },
];
const mkBook = (): Bet[] => {
  const n = 1 + Math.floor(rnd() * 3);
  const sels: Selection[] = [
    { market: "1X2", side: pick(["HOME", "DRAW", "AWAY"]) as Selection["side"] },
    { market: "OU", side: pick(["OVER", "UNDER"]) as Selection["side"], line: pick([1.5, 2.5, 3.5]) },
    { market: "AH", side: pick(["HOME", "AWAY"]) as Selection["side"], line: pick([-1, -0.5, 0.5]) },
  ];
  return Array.from({ length: n }, (_, j) => ({
    id: `b${j}`,
    selection: sels[j % sels.length],
    odds: uniform(1.3, 6),
    stake: uniform(20, 200),
  }));
};

for (let i = 0; i < 200; i++) {
  const cal = calibrate(uniform(0.15, 0.7), uniform(0.1, 0.35), uniform(0.3, 0.75), 2.5,
    Math.floor(rnd() * 3), Math.floor(rnd() * 3));
  const book = mkBook();
  const quotes = mkQuotes();
  const base = summarize(book, cal.grid);
  const maxLeg = Math.max(...book.map((b) => b.stake));

  for (const strategy of ["defensive", "balanced", "floor_target"] as HedgeStrategy[]) {
    const opts = { strategy, lambda: rnd(), floorTarget: base.worstCase + uniform(5, 60) };
    const sugs = suggestHedges(book, cal.grid, quotes, opts);
    for (const s of sugs) {
      // PROMISE 1: the numbers it quotes are REAL — accepting the hedge
      // reproduces the promised floor exactly
      const after = summarize(
        [...book, { id: "_x", selection: s.quote.selection, odds: s.quote.odds, stake: s.stake }],
        cal.grid,
      );
      check(`${strategy}: promised floor is real (case ${i})`,
        Math.abs(after.worstCase - s.floorAfter) < 0.51,
        `promised=${s.floorAfter} realized=${after.worstCase.toFixed(2)}`);
      check(`${strategy}: promised EV is real (case ${i})`,
        Math.abs(after.expected - s.expectedAfter) < 0.51);

      // PROMISE 2: stake cap
      check(`${strategy}: stake ≤ 1.25×largest leg (case ${i})`, s.stake <= 1.25 * maxLeg + 1e-6, `stake=${s.stake} cap=${(1.25*maxLeg).toFixed(1)}`);

      // PROMISE 2b: a hedge must NEVER materially worsen the worst case,
      // under ANY strategy (this is what "hedge" means).
      check(`${strategy}: never worsens the floor (case ${i})`,
        after.worstCase >= base.worstCase - 0.6,
        `base=${base.worstCase.toFixed(1)} after=${after.worstCase.toFixed(1)}`);

      // PROMISE 2c: no zero-stake / no-op suggestions
      check(`${strategy}: stake is material (case ${i})`, s.stake > 0.5, `stake=${s.stake}`);

      // PROMISE 3: defensive & floor_target must improve the floor.
      // Balanced is ALLOWED to trade floor for EV (that's its purpose) —
      // but must improve at least one of the two.
      if (strategy === "balanced") {
        check(`balanced improves floor OR EV (case ${i})`,
          s.floorAfter >= s.floorBefore - 1e-9 || after.expected > base.expected - 1e-9);
      } else {
        check(`${strategy}: floor improves (case ${i})`, s.floorAfter >= s.floorBefore - 1e-9);
      }

      // PROMISE 4: efficiency — never pay more EV than floor gained
      const evLoss = base.expected - after.expected;
      const floorGain = after.worstCase - base.worstCase;
      if (strategy !== "floor_target" && evLoss > 0.01) {
        check(`${strategy}: efficiency gate (case ${i})`, floorGain >= evLoss - 0.51,
          `gain=${floorGain.toFixed(1)} evloss=${evLoss.toFixed(1)}`);
      }
      // PROMISE 5 (floor_target): reaches the target, OR is a clearly
      // labelled closest-achievable fallback when the target is infeasible
      // with a single hedge — but must still improve on the base floor.
      if (strategy === "floor_target") {
        const reached = after.worstCase >= opts.floorTarget! - 0.51;
        const labelledFallback = s.rationale.includes("closest achievable");
        check(`floor_target reaches target or is a labelled fallback (case ${i})`, reached || labelledFallback,
          `target=${opts.floorTarget!.toFixed(1)} got=${after.worstCase.toFixed(1)} rationale="${s.rationale}"`);
        check(`floor_target fallback still improves the floor (case ${i})`, after.worstCase > base.worstCase,
          `base=${base.worstCase.toFixed(1)} got=${after.worstCase.toFixed(1)}`);
      }
    }
  }

  // PROMISE 6: skipWhenPositiveEV means silence on +EV books
  if (base.expected >= 0) {
    const lir = suggestHedges(book, cal.grid, quotes, { strategy: "defensive", skipWhenPositiveEV: true });
    check(`let-it-ride silent on +EV (case ${i})`, lir.length === 0);
  }
}

// ── 4. Flat-book detection (100 random offsetting books) ──
console.log("── flat books ──");
for (let i = 0; i < 100; i++) {
  const cal = calibrate(uniform(0.2, 0.6), uniform(0.15, 0.35), uniform(0.35, 0.7), 2.5, 0, 0);
  const oddsA = uniform(1.5, 3), oddsB = uniform(1.5, 3);
  const stakeA = uniform(50, 150);
  // construct a near-perfect offset: back OVER and UNDER sized so payouts match
  const stakeB = (stakeA * oddsA) / oddsB;
  const flat: Bet[] = [
    { id: "1", selection: { market: "OU", side: "OVER", line: 2.5 }, odds: oddsA, stake: stakeA },
    { id: "2", selection: { market: "OU", side: "UNDER", line: 2.5 }, odds: oddsB, stake: stakeB },
  ];
  const st = bookStatus(flat, cal.grid);
  check(`offset book detected flat (case ${i})`, st.flat, `spread=${st.spread.toFixed(2)}`);
  for (const strategy of ["defensive", "balanced", "floor_target"] as HedgeStrategy[]) {
    const sugs = suggestHedges(flat, cal.grid, mkQuotes(), { strategy, floorTarget: 0 });
    check(`flat book: ${strategy} stays silent (case ${i})`, sugs.length === 0);
  }
}

console.log(`\n${checks} checks, ${failures} failure(s)`);
console.log(failures === 0 ? "PROPERTY: ALL PASS" : "PROPERTY: FAILURES FOUND");
process.exit(failures === 0 ? 0 : 1);
