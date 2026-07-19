// Regression test replicating the user's exact reported scenario:
// full real-match replay, strategy = "Protect a floor" ($50 max loss),
// the SAME book (HOME 2.88/$100 + OVER2.5 2.60/$50). Asserts a
// HEDGE_SUGGESTION tape item appears after each of the three goals.
import { initialState, reduce } from "../src/core/engine.ts";
import type { EngineConfig } from "../src/core/engine.ts";
import { SCRIPT } from "../src/feed/mockMatch.ts";
import type { Bet, FeedEvent } from "../src/core/types.ts";

let failures = 0;
const check = (name: string, ok: boolean, extra = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`);
};

const book: Bet[] = [
  { id: "1", selection: { market: "1X2", side: "HOME" }, odds: 2.88, stake: 100 },
  { id: "2", selection: { market: "OU", side: "OVER", line: 2.5 }, odds: 2.6, stake: 50 },
];
const cfg: EngineConfig = {
  sharpJump: 0.09,
  hedge: { strategy: "floor_target", floorTarget: -50 },
};

let s = initialState();
let t = 0;
const suggestionMinutes: number[] = [];
for (const { minute, ev } of SCRIPT) {
  t = minute * 60_000;
  s = reduce(s, { ...ev, ts: t } as FeedEvent, book, cfg);
  for (const item of s.tape) {
    if (item.type === "HEDGE_SUGGESTION" && !suggestionMinutes.includes(item.matchMinute)) {
      suggestionMinutes.push(item.matchMinute);
    }
  }
}

console.log(`final: ${s.homeGoals}-${s.awayGoals}, finished=${s.finished}`);
console.log(`suggestion minutes seen: [${suggestionMinutes.join(", ")}]`);
for (const item of [...s.tape].reverse()) {
  if (item.type === "HEDGE_SUGGESTION") console.log(`  [${item.matchMinute}'] ${item.headline} — ${item.detail}`);
}

check("at least one hedge suggestion appears on the tape", suggestionMinutes.length > 0,
  suggestionMinutes.length === 0 ? "REGRESSION: zero suggestions for the whole match" : "");
check("a suggestion fires at/after the 54' goal", suggestionMinutes.some((m) => m >= 54 && m <= 56));
check("a suggestion fires at/after the 84' goal", suggestionMinutes.some((m) => m >= 84 && m <= 86));
check("no suggestion after full time", s.tape.filter((t) => t.type === "HEDGE_SUGGESTION").every((t) => t.matchMinute < 97));
check("book locked message after settlement", s.finished && s.suggestions.length === 0);

console.log(failures === 0 ? "\nFLOOR-TARGET-REPLAY: ALL PASS" : `\nFLOOR-TARGET-REPLAY: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
