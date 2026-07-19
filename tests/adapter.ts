// Adapter test against REAL TxLINE data (England v Argentina snapshot,
// captured live 2026-07-14). Run: node tests/adapter.ts
import { snapshotToOddsTick, scoreRowToEvent } from "../src/feed/txlineAdapter.ts";
import type { Fixture, LiveOddsRow, LiveScoreRow } from "../src/feed/txlineTypes.ts";
import { initialState, reduce } from "../src/core/engine.ts";
import type { Bet } from "../src/core/types.ts";

let failures = 0;
function check(name: string, cond: boolean, extra = "") {
  if (!cond) failures++;
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`);
}

const fixture: Fixture = {
  Ts: 1783825200000,
  StartTime: 1784142000000,
  Competition: "World Cup",
  CompetitionId: 72,
  FixtureGroupId: 10115573,
  Participant1Id: 1888,
  Participant1: "England",
  Participant2Id: 1489,
  Participant2: "Argentina",
  FixtureId: 18241006,
  Participant1IsHome: true,
  GameState: 1,
};

// Verbatim rows from the real snapshot (subset covering all markets)
const rows: LiveOddsRow[] = [
  { FixtureId: 18241006, MessageId: "m1", Ts: 1784064102917, Bookmaker: "TXLineStablePriceDemargined", BookmakerId: 10021, SuperOddsType: "1X2_PARTICIPANT_RESULT", GameState: null, InRunning: false, MarketParameters: null, MarketPeriod: "half=1", PriceNames: ["part1", "draw", "part2"], Prices: [3766, 2037, 4107], Pct: ["26.553", "49.092", "24.349"] },
  { FixtureId: 18241006, MessageId: "m2", Ts: 1784064062911, Bookmaker: "TXLineStablePriceDemargined", BookmakerId: 10021, SuperOddsType: "1X2_PARTICIPANT_RESULT", GameState: null, InRunning: false, MarketParameters: null, MarketPeriod: null, PriceNames: ["part1", "draw", "part2"], Prices: [2874, 3034, 3102], Pct: ["34.795", "32.960", "32.237"] },
  { FixtureId: 18241006, MessageId: "m3", Ts: 1784064011354, Bookmaker: "TXLineStablePriceDemargined", BookmakerId: 10021, SuperOddsType: "ASIANHANDICAP_PARTICIPANT_GOALS", GameState: null, InRunning: false, MarketParameters: "line=-0.5", MarketPeriod: null, PriceNames: ["part1", "part2"], Prices: [2897, 1527], Pct: ["34.518", "65.488"] },
  { FixtureId: 18241006, MessageId: "m4", Ts: 1784064011354, Bookmaker: "TXLineStablePriceDemargined", BookmakerId: 10021, SuperOddsType: "ASIANHANDICAP_PARTICIPANT_GOALS", GameState: null, InRunning: false, MarketParameters: "line=0.5", MarketPeriod: null, PriceNames: ["part1", "part2"], Prices: [1479, 3090], Pct: ["67.613", "32.362"] },
  { FixtureId: 18241006, MessageId: "m5", Ts: 1784064092913, Bookmaker: "TXLineStablePriceDemargined", BookmakerId: 10021, SuperOddsType: "OVERUNDER_PARTICIPANT_GOALS", GameState: null, InRunning: false, MarketParameters: "line=2.25", MarketPeriod: null, PriceNames: ["over", "under"], Prices: [2198, 1834], Pct: ["NA", "NA"] },
];

const tick = snapshotToOddsTick(rows, fixture);
check("tick produced", tick !== null);
if (tick && tick.kind === "odds") {
  // half=1 rows must be filtered out
  const x2 = tick.quotes.filter((q) => q.selection.market === "1X2");
  check("half-time 1X2 filtered", x2.length === 3);
  const home = x2.find((q) => q.selection.side === "HOME");
  check("England (part1) → HOME @ 2.874", Math.abs((home?.odds ?? 0) - 2.874) < 1e-9, `got ${home?.odds}`);
  const away = x2.find((q) => q.selection.side === "AWAY");
  check("Argentina (part2) → AWAY @ 3.102", Math.abs((away?.odds ?? 0) - 3.102) < 1e-9);

  const ahHome = tick.quotes.find((q) => q.selection.market === "AH" && q.selection.side === "HOME" && q.selection.line === -0.5);
  check("AH line=-0.5 part1 → HOME -0.5 @ 2.897", Math.abs((ahHome?.odds ?? 0) - 2.897) < 1e-9);
  const ahAway = tick.quotes.find((q) => q.selection.market === "AH" && q.selection.side === "AWAY" && q.selection.line === -0.5);
  check("AH line=-0.5 part2 → AWAY (same home-line) @ 1.527", Math.abs((ahAway?.odds ?? 0) - 1.527) < 1e-9);

  const over = tick.quotes.find((q) => q.selection.market === "OU" && q.selection.side === "OVER");
  check("O/U 2.25 over @ 2.198", over?.selection.line === 2.25 && Math.abs(over.odds - 2.198) < 1e-9);

  // Feed the tick through the engine: no 2.5 O/U line exists, so the
  // fallback must pick the 2.25 line and still calibrate.
  const book: Bet[] = [
    { id: "1", selection: { market: "1X2", side: "HOME" }, odds: 2.87, stake: 100 },
  ];
  let s = initialState();
  s = reduce(s, tick, book);
  check("engine calibrated from real tick", s.calib !== null);
  check("engine devigged pHome ≈ 34.8%", Math.abs((s.devigged?.pHome ?? 0) - 0.348) < 0.01, `got ${(100 * (s.devigged?.pHome ?? 0)).toFixed(1)}%`);
  check("risk computed", s.risk !== null && s.risk.worstCase === -100);
  console.log(`      engine: worst=${s.risk?.worstCase}, expected=${s.risk?.expected.toFixed(1)}, λH=${s.calib?.lambdaHomeRemaining.toFixed(2)}, λA=${s.calib?.lambdaAwayRemaining.toFixed(2)}`);
}

// Score rows: housekeeping must be ignored
const scoreRows: LiveScoreRow[] = [
  { FixtureId: 18241006, GameState: "scheduled", StartTime: 1784142000000, Participant1IsHome: true, Participant1Id: 1888, Participant2Id: 1489, Action: "comment", Id: 1, Ts: 1783828320805, Seq: 1, Data: {}, Stats: {}, },
  { FixtureId: 18241006, GameState: "scheduled", StartTime: 1784142000000, Participant1IsHome: true, Participant1Id: 1888, Participant2Id: 1489, Action: "coverage_update", Id: 0, Ts: 1783828320792, Seq: 0, Data: {}, Stats: {}, },
];
check("comment row ignored", scoreRowToEvent(scoreRows[0], fixture) === null);
check("coverage_update row ignored", scoreRowToEvent(scoreRows[1], fixture) === null);

// Real-schema goal row (verified live 2026-07-15; full coverage in tests/live-goal.ts)
const goalRow = {
  ...scoreRows[0],
  Action: "goal",
  Ts: 1784146628266,
  Clock: { Running: true, Seconds: 3264 },
  Score: { Participant1: { Total: { Goals: 1 } }, Participant2: {} },
  Participant: 1,
} as unknown as LiveScoreRow;
const goalEv = scoreRowToEvent(goalRow, fixture);
check("goal row maps", goalEv !== null && goalEv.kind === "score" && goalEv.homeGoals === 1 && goalEv.awayGoals === 0);
check("match minute from game clock", goalEv?.kind === "score" && goalEv.matchMinute === 54);

console.log(failures === 0 ? "\nADAPTER: ALL PASS" : `\nADAPTER: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
