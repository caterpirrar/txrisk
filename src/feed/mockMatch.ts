// ── Real-data replay: England v Argentina, FIFA World Cup 2026 ─────
// Semifinal, kicked off 2026-07-15 15:00 ET (Atlanta). Final: ENG 1–2 ARG.
// England led from 54' until an 84' equaliser; Argentina won it in
// stoppage time (90+1'). Every odds tick below is a REAL captured
// StablePrice quote pulled from /api/odds/updates/18241006 (60,092
// ticks, 21.8 MB, captured post-match). Prices verbatim (odds × 1000
// in the source; converted here).
//
// PROVENANCE
//   [REAL]         verbatim captured event or odds tick
//   [REAL-DERIVED] Argentina's two goals: exact rows weren't captured
//                  live, but their timing is located from sharp
//                  discontinuities in the real odds record (away price
//                  17000→4907 at 84'; 7617→1147 at 90+1') and the
//                  final score (1–2) is confirmed real via
//                  Score.Total.Goals. Minutes are play-clock,
//                  break-adjusted using the calibration from the
//                  verified 54' goal (Clock.Seconds 3264).
// All replay proofs are marked simulated: the underlying data is real,
// but this is a replay — proof sigs are not the original on-chain refs.

import type { FeedEvent, ProofRef, Quote, DistributiveOmit } from "../core/types.ts";

const P = (i: number): ProofRef => ({ sig: fakeSig(i), simulated: true });

function fakeSig(i: number): string {
  const chars = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let x = 88 * (i + 7);
  let out = "";
  for (let k = 0; k < 16; k++) {
    x = (x * 48271) % 2147483647;
    out += chars[x % chars.length];
  }
  return out;
}

/** Build quotes from verbatim captured prices (source values are odds × 1000). */
function realQuotes(opts: {
  x2: [number, number, number]; // [home, draw, away]
  ou25?: [number, number] | null; // [over, under] — omitted when market was suspended/empty
  ah?: { line: number; home: number; away: number } | null; // home-relative line
}): Quote[] {
  const q: Quote[] = [
    { selection: { market: "1X2", side: "HOME" }, odds: opts.x2[0] / 1000 },
    { selection: { market: "1X2", side: "DRAW" }, odds: opts.x2[1] / 1000 },
    { selection: { market: "1X2", side: "AWAY" }, odds: opts.x2[2] / 1000 },
  ];
  if (opts.ou25) {
    q.push(
      { selection: { market: "OU", side: "OVER", line: 2.5 }, odds: opts.ou25[0] / 1000 },
      { selection: { market: "OU", side: "UNDER", line: 2.5 }, odds: opts.ou25[1] / 1000 },
    );
  }
  if (opts.ah) {
    q.push(
      { selection: { market: "AH", side: "HOME", line: opts.ah.line }, odds: opts.ah.home / 1000 },
      { selection: { market: "AH", side: "AWAY", line: opts.ah.line }, odds: opts.ah.away / 1000 },
    );
  }
  return q;
}

export const MATCH_META = {
  home: "ENGLAND",
  away: "ARGENTINA",
  competition: "World Cup 2026 Semifinal · real-data replay",
  kickoff: "15:00 ET, Jul 15 2026 · Atlanta",
};

export const LIVE_FIXTURE_ID = 18241006;

export const SCRIPT: Array<{ minute: number; ev: DistributiveOmit<FeedEvent, "ts"> }> = [
  // [REAL] kickoff (Ts 1784142023104)
  { minute: 0, ev: { kind: "score", matchMinute: 0, homeGoals: 0, awayGoals: 0, event: "KICKOFF", proof: P(1) } },
  // [REAL] StablePrice at kickoff
  { minute: 0, ev: { kind: "odds", matchMinute: 0, inRunning: true, quotes: realQuotes({ x2: [2875, 2959, 3183], ou25: [2598, 1626], ah: { line: 0.5, home: 1456, away: 3193 } }), proof: P(2) } },
  // [REAL] 12' — market drifting toward the draw as the game settles
  { minute: 12, ev: { kind: "odds", matchMinute: 12, inRunning: true, quotes: realQuotes({ x2: [2756, 2781, 3602], ou25: [3037, 1491], ah: { line: 0.5, home: 1369, away: 3711 } }), proof: P(3) } },
  // [REAL] 41' — Lisandro Martínez (ARG) yellow card (Ts 1784144510576)
  { minute: 41, ev: { kind: "score", matchMinute: 41, homeGoals: 0, awayGoals: 0, event: "YELLOW_CARD_AWAY", proof: P(4) } },
  { minute: 41, ev: { kind: "odds", matchMinute: 41, inRunning: true, quotes: realQuotes({ x2: [3055, 2467, 3740], ou25: [4775, 1265], ah: { line: 0.5, home: 1372, away: 3689 } }), proof: P(5) } },
  // [REAL] half-time 0–0 (halftime_finalised, Ts 1784145044821); O2.5 out to 7.13 after a goalless half
  { minute: 45, ev: { kind: "score", matchMinute: 45, homeGoals: 0, awayGoals: 0, event: "HALF_TIME", proof: P(6) } },
  { minute: 45, ev: { kind: "odds", matchMinute: 45, inRunning: true, quotes: realQuotes({ x2: [3117, 2319, 4032], ou25: [7127, 1163], ah: { line: -0.5, home: 3222, away: 1450 } }), proof: P(7) } },
  // [REAL] 48' — second half underway
  { minute: 48, ev: { kind: "odds", matchMinute: 48, inRunning: true, quotes: realQuotes({ x2: [3132, 2301, 4062], ou25: [7131, 1163], ah: { line: -0.5, home: 3136, away: 1468 } }), proof: P(8) } },
  // [REAL] ~50' — Cristian Romero (ARG) yellow card (Ts 1784146337554;
  // play-clock corrected — this card came ~4 min BEFORE the goal, not after)
  { minute: 50, ev: { kind: "score", matchMinute: 50, homeGoals: 0, awayGoals: 0, event: "YELLOW_CARD_AWAY", proof: P(9) } },
  { minute: 50, ev: { kind: "odds", matchMinute: 50, inRunning: true, quotes: realQuotes({ x2: [3390, 2227, 3906], ou25: [8885, 1127], ah: { line: -0.5, home: 3308, away: 1433 } }), proof: P(10) } },
  // [REAL] 54' — GOAL, Anthony Gordon (ENG). Clock.Seconds 3264, verified
  // via Score.Total.Goals. England 2.87 pre-match → 1.48 here.
  { minute: 54, ev: { kind: "score", matchMinute: 54, homeGoals: 1, awayGoals: 0, event: "GOAL_HOME", proof: P(11) } },
  { minute: 54, ev: { kind: "odds", matchMinute: 54, inRunning: true, quotes: realQuotes({ x2: [1475, 4066, 13100], ou25: [3314, 1432], ah: { line: 0.5, home: 1458, away: 3182 } }), proof: P(12) } },
  // [REAL] 62' / 73' / 77' — England consolidating; Argentina drifting to 10.5–12.6
  { minute: 62, ev: { kind: "odds", matchMinute: 62, inRunning: true, quotes: realQuotes({ x2: [1593, 3612, 10500] }), proof: P(13) } },
  { minute: 73, ev: { kind: "odds", matchMinute: 73, inRunning: true, quotes: realQuotes({ x2: [1506, 3904, 12600] }), proof: P(14) } },
  { minute: 77, ev: { kind: "odds", matchMinute: 77, inRunning: true, quotes: realQuotes({ x2: [1537, 3712, 12500] }), proof: P(15) } },
  // [REAL] 83' — Argentina out to 17.0: the market has almost buried them
  { minute: 83, ev: { kind: "odds", matchMinute: 83, inRunning: true, quotes: realQuotes({ x2: [1442, 4038, 17000] }), proof: P(16) } },
  // [REAL-DERIVED] 84' — ARGENTINA EQUALISE. Located from the real odds
  // discontinuity: away 17000 → 4907 in one repricing (Ts ≈ 1784148426735).
  { minute: 84, ev: { kind: "score", matchMinute: 84, homeGoals: 1, awayGoals: 1, event: "GOAL_AWAY", proof: P(17) } },
  { minute: 84, ev: { kind: "odds", matchMinute: 84, inRunning: true, quotes: realQuotes({ x2: [7058, 1528, 4907], ou25: [2991, 1502] }), proof: P(18) } },
  // [REAL] 90' — 1–1, the draw is 1.29 favourite with seconds left
  { minute: 90, ev: { kind: "odds", matchMinute: 90, inRunning: true, quotes: realQuotes({ x2: [10900, 1287, 7617], ou25: [4146, 1318] }), proof: P(19) } },
  // [REAL-DERIVED] 90+1' — ARGENTINA WIN IT IN STOPPAGE TIME. Away
  // 7617 → 1147 (Ts ≈ 1784148832111); England repriced to 79.0.
  { minute: 91, ev: { kind: "score", matchMinute: 91, homeGoals: 1, awayGoals: 2, event: "GOAL_AWAY", proof: P(20) } },
  { minute: 91, ev: { kind: "odds", matchMinute: 91, inRunning: true, quotes: realQuotes({ x2: [79000, 8669, 1147] }), proof: P(21) } },
  // [REAL] full time — ENG 1–2 ARG, confirmed via Score.Total.Goals
  { minute: 97, ev: { kind: "score", matchMinute: 97, homeGoals: 1, awayGoals: 2, event: "FULL_TIME", proof: P(22) } },
];
