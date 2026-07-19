// Dedicated test for the sharp-move detector, using synthetic prices.
// Kept SEPARATE from the real-match replay (src/feed/mockMatch.ts),
// which contains zero fabricated events — the real England v Argentina
// data has no unexplained odds jumps (every large move traces to a
// real goal), so the sharp-move feature is validated here instead.
import { initialState, reduce, DEFAULT_CONFIG } from "../src/core/engine.ts";
import type { Bet, FeedEvent } from "../src/core/types.ts";

let failures = 0;
const check = (name: string, ok: boolean, extra = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`);
};

const q = (h: number, d: number, a: number) => [
  { selection: { market: "1X2" as const, side: "HOME" as const }, odds: h },
  { selection: { market: "1X2" as const, side: "DRAW" as const }, odds: d },
  { selection: { market: "1X2" as const, side: "AWAY" as const }, odds: a },
  { selection: { market: "OU" as const, side: "OVER" as const, line: 2.5 }, odds: 1.9 },
  { selection: { market: "OU" as const, side: "UNDER" as const, line: 2.5 }, odds: 2.0 },
];

const book: Bet[] = [{ id: "1", selection: { market: "1X2", side: "HOME" }, odds: 2.1, stake: 100 }];
let s = initialState();
s = reduce(s, { kind: "score", ts: 0, matchMinute: 0, homeGoals: 0, awayGoals: 0, event: "KICKOFF", proof: { sig: "a", simulated: true } } as FeedEvent, book);
s = reduce(s, { kind: "odds", ts: 60_000, matchMinute: 1, quotes: q(2.10, 3.40, 3.60), proof: { sig: "b", simulated: true } } as FeedEvent, book);

// big jump, no score event in between, well outside the shadow window
s = reduce(s, { kind: "odds", ts: 300_000, matchMinute: 5, quotes: q(1.70, 3.90, 5.20), proof: { sig: "c", simulated: true } } as FeedEvent, book, DEFAULT_CONFIG);
check("sharp move detected on unexplained jump", s.tape.some((t) => t.type === "SHARP_MOVE"));

// small jump — should NOT trigger
let s2 = initialState();
s2 = reduce(s2, { kind: "score", ts: 0, matchMinute: 0, homeGoals: 0, awayGoals: 0, event: "KICKOFF", proof: { sig: "a", simulated: true } } as FeedEvent, book);
s2 = reduce(s2, { kind: "odds", ts: 60_000, matchMinute: 1, quotes: q(2.10, 3.40, 3.60), proof: { sig: "b", simulated: true } } as FeedEvent, book);
s2 = reduce(s2, { kind: "odds", ts: 300_000, matchMinute: 5, quotes: q(2.05, 3.42, 3.65), proof: { sig: "c", simulated: true } } as FeedEvent, book, DEFAULT_CONFIG);
check("small jump does not trigger sharp move", !s2.tape.some((t) => t.type === "SHARP_MOVE"));

// jump immediately after a goal — should be attributed to the goal, not flagged sharp
let s3 = initialState();
s3 = reduce(s3, { kind: "score", ts: 0, matchMinute: 0, homeGoals: 0, awayGoals: 0, event: "KICKOFF", proof: { sig: "a", simulated: true } } as FeedEvent, book);
s3 = reduce(s3, { kind: "odds", ts: 60_000, matchMinute: 1, quotes: q(2.10, 3.40, 3.60), proof: { sig: "b", simulated: true } } as FeedEvent, book);
s3 = reduce(s3, { kind: "score", ts: 300_000, matchMinute: 5, homeGoals: 1, awayGoals: 0, event: "GOAL_HOME", proof: { sig: "d", simulated: true } } as FeedEvent, book);
s3 = reduce(s3, { kind: "odds", ts: 305_000, matchMinute: 5, quotes: q(1.55, 4.00, 6.80), proof: { sig: "e", simulated: true } } as FeedEvent, book, DEFAULT_CONFIG);
check("goal-driven repricing NOT flagged as sharp move", !s3.tape.some((t) => t.type === "SHARP_MOVE"));

console.log(failures === 0 ? "\nSHARP-MOVE: ALL PASS" : `\nSHARP-MOVE: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
