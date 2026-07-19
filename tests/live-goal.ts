// Regression test built from REAL live data: England v Argentina,
// World Cup 2026-07-15. Anthony Gordon goal (~54'), captured from
// /api/scores/snapshot mid-match. If this test passes, the adapter
// provably handles a real TxLINE goal end-to-end.
import { scoreRowToEvent } from "../src/feed/txlineAdapter.ts";
import type { Fixture, LiveScoreRow } from "../src/feed/txlineTypes.ts";
import { initialState, reduce, revalue } from "../src/core/engine.ts";
import type { Bet, FeedEvent } from "../src/core/types.ts";

let failures = 0;
const check = (name: string, ok: boolean, extra = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`);
};

const fixture: Fixture = {
  Ts: 1783825200000, StartTime: 1784142000000, Competition: "World Cup",
  CompetitionId: 72, FixtureGroupId: 10115573,
  Participant1Id: 1888, Participant1: "England",
  Participant2Id: 1489, Participant2: "Argentina",
  FixtureId: 18241006, Participant1IsHome: true, GameState: 1,
};

// ── Verbatim rows from the live capture ──
const goalRow = {
  FixtureId: 18241006, GameState: "scheduled", StartTime: 1784142000000,
  IsTeam: true, Participant1IsHome: true, Participant2Id: 1489, Participant1Id: 1888,
  Action: "goal", Id: 482, Ts: 1784146628266, Seq: 542, StatusId: 4,
  Confirmed: true, Clock: { Running: true, Seconds: 3264 },
  Score: {
    Participant1: { H2: { Goals: 1 }, Total: { Goals: 1, YellowCards: 1, Corners: 1 } },
    Participant2: { Total: { YellowCards: 2, Corners: 2 } },
  },
  Data: { GoalType: "Shot", PlayerId: 911404 },
  Stats: {}, Participant: 1,
} as unknown as LiveScoreRow;

const halftimeRow = {
  FixtureId: 18241006, GameState: "scheduled", StartTime: 1784142000000,
  Participant1IsHome: true, Participant2Id: 1489, Participant1Id: 1888,
  Action: "halftime_finalised", Id: 377, Ts: 1784145044821, Seq: 425, StatusId: 3,
  Score: {
    Participant1: { Total: { YellowCards: 1, Corners: 1 } },
    Participant2: { Total: { YellowCards: 1, Corners: 1 } },
  },
  Data: {}, Stats: {},
} as unknown as LiveScoreRow;

const restartKickoff = {
  FixtureId: 18241006, Participant1IsHome: true, Participant1Id: 1888, Participant2Id: 1489,
  StartTime: 1784142000000, GameState: "scheduled",
  Action: "kickoff", Id: 485, Ts: 1784146629362, Seq: 544, StatusId: 4,
  Clock: { Running: true, Seconds: 3361 }, Kickoff: { Team: 2 },
  Data: {}, Stats: {},
} as unknown as LiveScoreRow;

const noiseRows = ["corner", "shot", "throw_in", "possession", "comment", "coverage_update", "injury", "additional_time", "status"];

// yellow_card is now a real tape item (not noise) — verify attribution instead
const ycRow = { ...goalRow, Action: "yellow_card", Id: 448, Participant: 2 } as LiveScoreRow;
const ycEv = scoreRowToEvent(ycRow, fixture);
check("yellow_card maps to event", ycEv?.kind === "score" && ycEv.event === "YELLOW_CARD_AWAY", ycEv?.kind === "score" ? ycEv.event : "null");

// ── Adapter mapping ──
const goalEv = scoreRowToEvent(goalRow, fixture);
check("goal row → event", goalEv !== null && goalEv.kind === "score");
if (goalEv?.kind === "score") {
  check("England (home) 1–0", goalEv.homeGoals === 1 && goalEv.awayGoals === 0, `${goalEv.homeGoals}-${goalEv.awayGoals}`);
  check("attributed GOAL_HOME via Participant=1", goalEv.event === "GOAL_HOME", goalEv.event);
  check("minute from Clock (54')", goalEv.matchMinute === 54, `${goalEv.matchMinute}`);
}

const htEv = scoreRowToEvent(halftimeRow, fixture);
check("halftime_finalised → HALF_TIME", htEv?.kind === "score" && htEv.event === "HALF_TIME", htEv?.kind === "score" ? htEv.event : "null");
check("HT row carries 0-0 (no Goals keys)", htEv?.kind === "score" && htEv.homeGoals === 0 && htEv.awayGoals === 0);

check("restart kickoff (56') filtered", scoreRowToEvent(restartKickoff, fixture) === null);
for (const a of noiseRows) {
  const row = { ...goalRow, Action: a, Id: 900 + noiseRows.indexOf(a) } as LiveScoreRow;
  check(`noise action '${a}' filtered`, scoreRowToEvent(row, fixture) === null);
}

// ── Engine integration: HT-after-goal must not reset the score, dupes must not spam ──
const book: Bet[] = [{ id: "1", selection: { market: "1X2", side: "HOME" }, odds: 2.87, stake: 100 }];
let s = initialState();
// seed a calibration so score events revalue cleanly
import { calibrate } from "../src/core/scoreline.ts";
s.devigged = { pHome: 0.35, pDraw: 0.33, pAway: 0.32, pOver25: 0.5 };
s.calib = calibrate(0.35, 0.33, 0.5, 2.5, 0, 0);

s = reduce(s, goalEv as FeedEvent, book);
check("engine score 1-0 after goal", s.homeGoals === 1 && s.awayGoals === 0);
check("goal tape item created", s.tape.some((t) => t.type === "GOAL"));
const tapeLenAfterGoal = s.tape.length;

// duplicate goal from the next snapshot poll — must be ignored
s = reduce(s, goalEv as FeedEvent, book);
check("duplicate goal ignored (no tape spam)", s.tape.length === tapeLenAfterGoal);
check("score still 1-0 after dupe", s.homeGoals === 1 && s.awayGoals === 0);

// stale HT row (0-0) arriving AFTER the goal via polling — must not reset
const staleHt = scoreRowToEvent(halftimeRow, fixture)!;
s = reduce(s, staleHt, book);
check("stale 0-0 HT row does not reset the score", s.homeGoals === 1 && s.awayGoals === 0, `${s.homeGoals}-${s.awayGoals}`);

// grid collapsed: scorelines below 1-0 impossible
s = revalue(s, book);
check("0-0 now impossible in grid", (s.calib?.grid[0][0] ?? 1) === 0);

console.log(failures === 0 ? "\nLIVE-GOAL: ALL PASS" : `\nLIVE-GOAL: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
