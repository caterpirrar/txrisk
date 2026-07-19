// End-to-end: drive the engine through the full mock match with the
// demo book, print the tape. Validates integration without a browser.
import { initialState, reduce, revalue } from "../src/core/engine.ts";
import { SCRIPT } from "../src/feed/mockMatch.ts";
import type { Bet, FeedEvent } from "../src/core/types.ts";

const book: Bet[] = [
  { id: "1", selection: { market: "1X2", side: "HOME" }, odds: 2.1, stake: 100 },
  { id: "2", selection: { market: "OU", side: "OVER", line: 2.5 }, odds: 1.9, stake: 50 },
];

let s = initialState();
let t = 0;
for (const { minute, ev } of SCRIPT) {
  t = minute * 60_000; // real-time spacing so the sharp-move shadow window behaves
  s = reduce(s, { ...ev, ts: t } as FeedEvent, book);
}
s = revalue(s, book);

console.log(`final: ${s.homeGoals}-${s.awayGoals}, minute ${s.matchMinute}, finished=${s.finished}`);
console.log(`worst=${s.risk?.worstCase.toFixed(0)} expected=${s.risk?.expected.toFixed(0)}`);
console.log(`tape (${s.tape.length} items, newest first):`);
for (const it of [...s.tape].reverse()) {
  console.log(`  [${it.type}] ${it.headline}${it.detail ? " — " + it.detail : ""}` +
    (it.worstBefore !== undefined ? `  (worst ${it.worstBefore?.toFixed(0)} → ${it.worstAfter?.toFixed(0)})` : ""));
}
const types = new Set(s.tape.map((i) => i.type));
// The replay is now 100% real captured data and contains no fabricated
// sharp move, so the arc check covers goals + suggestions only.
const need = ["GOAL", "HEDGE_SUGGESTION", "MATCH_EVENT"];
const missing = need.filter((n) => !types.has(n as any));
if (missing.length) { console.log(`MISSING TAPE TYPES: ${missing.join(", ")}`); process.exit(1); }

// final score must be the real one
if (s.homeGoals !== 1 || s.awayGoals !== 2) {
  console.log(`WRONG FINAL SCORE: ${s.homeGoals}-${s.awayGoals}, expected 1-2`);
  process.exit(1);
}

// ── Sharp-move detector: synthetic coverage (no longer in the replay) ──
import type { Quote } from "../src/core/types.ts";
const fullTick = (h: number, d: number, a: number, ts: number, minute: number): FeedEvent => ({
  kind: "odds",
  ts,
  matchMinute: minute,
  quotes: [
    { selection: { market: "1X2", side: "HOME" }, odds: h },
    { selection: { market: "1X2", side: "DRAW" }, odds: d },
    { selection: { market: "1X2", side: "AWAY" }, odds: a },
    { selection: { market: "OU", side: "OVER", line: 2.5 }, odds: 1.9 },
    { selection: { market: "OU", side: "UNDER", line: 2.5 }, odds: 2.0 },
  ] as Quote[],
  proof: { sig: "synth1", simulated: true },
});
let s2 = initialState();
s2 = reduce(s2, fullTick(2.0, 3.4, 4.0, 0, 10), book);        // home implied ~50%
s2 = reduce(s2, fullTick(2.6, 3.2, 2.9, 10 * 60_000, 20), book); // ~38% — a 12% jump, no score event
if (!s2.tape.some((t) => t.type === "SHARP_MOVE")) {
  console.log("SHARP-MOVE DETECTOR DID NOT FIRE ON SYNTHETIC JUMP");
  process.exit(1);
}
console.log("E2E PASS (incl. synthetic sharp-move coverage)");
