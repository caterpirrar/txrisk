// ── Real TxLINE → TxRISK mapping ───────────────────────────────────
// Verified against the live England v Argentina snapshot (2026-07-14).
// Handles:
//  • Prices are integer decimal-odds × 1000 (2874 → 2.874)
//  • part1/part2 → HOME/AWAY via fixture.Participant1IsHome
//  • AH line applies to part1; normalised to a home-relative line
//  • MarketPeriod "half=1" skipped (full-match only, for now)
//  • Housekeeping score rows (comment, coverage_update) ignored

import type { Fixture, LiveOddsRow, LiveScoreRow } from "./txlineTypes.ts";
import type { FeedEvent, ProofRef, Quote, Selection } from "../core/types.ts";

const INCLUDE_HALFTIME = false;

function toDecimalOdds(raw: number): number {
  return raw / 1000;
}

function parseLine(params: string | null): number | null {
  if (!params) return null;
  const m = params.match(/line=(-?\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : null;
}

type PartName = "part1" | "part2" | "draw" | "over" | "under";

function partToSide(part: PartName, fixture: Fixture): Selection["side"] {
  if (part === "draw") return "DRAW";
  if (part === "over") return "OVER";
  if (part === "under") return "UNDER";
  const isHomeSide =
    part === "part1" ? fixture.Participant1IsHome : !fixture.Participant1IsHome;
  return isHomeSide ? "HOME" : "AWAY";
}

function rowToQuotes(row: LiveOddsRow, fixture: Fixture): Quote[] {
  if (row.MarketPeriod === "half=1" && !INCLUDE_HALFTIME) return [];
  const line = parseLine(row.MarketParameters);
  const quotes: Quote[] = [];
  for (let i = 0; i < row.PriceNames.length; i++) {
    const name = row.PriceNames[i] as PartName;
    const price = row.Prices[i];
    if (!price || price <= 0) continue;

    let selection: Selection;
    switch (row.SuperOddsType) {
      case "1X2_PARTICIPANT_RESULT":
        selection = { market: "1X2", side: partToSide(name, fixture) };
        break;
      case "OVERUNDER_PARTICIPANT_GOALS":
        if (line === null) continue;
        selection = { market: "OU", side: name === "over" ? "OVER" : "UNDER", line };
        break;
      case "ASIANHANDICAP_PARTICIPANT_GOALS": {
        if (line === null) continue;
        const side = partToSide(name, fixture);
        // TxLINE AH line is applied to part1; TxRISK's settle() expects
        // the line relative to HOME.
        const homeAdjustedLine = fixture.Participant1IsHome ? line : -line;
        selection = { market: "AH", side, line: homeAdjustedLine };
        break;
      }
      default:
        continue; // unknown market family
    }
    quotes.push({ selection, odds: toDecimalOdds(price) });
  }
  return quotes;
}

function dedupe(quotes: Quote[]): Quote[] {
  const map = new Map<string, Quote>();
  for (const q of quotes) {
    const key = `${q.selection.market}:${q.selection.side}:${q.selection.line ?? "-"}`;
    map.set(key, q); // last write wins (rows passed chronologically)
  }
  return [...map.values()];
}

function computeMatchMinute(fixture: Fixture, tsMs: number): number {
  const diffMs = tsMs - fixture.StartTime;
  if (diffMs < 0) return 0;
  return Math.max(0, Math.min(120, Math.floor(diffMs / 60_000)));
}

function proofFromRow(row: { MessageId?: string; Id?: number | string; Ts: number }): ProofRef {
  const sig = String(row.MessageId ?? row.Id ?? row.Ts);
  return {
    sig,
    url: `https://txline-dev.txodds.com/api/odds/validation?messageId=${encodeURIComponent(sig)}`,
    simulated: false,
  };
}

/** Full snapshot (array of rows for one fixture) → one OddsTick. */
export function snapshotToOddsTick(rows: LiveOddsRow[], fixture: Fixture): FeedEvent | null {
  if (!rows.length) return null;
  // sort ascending by Ts so dedupe keeps the freshest row per market
  const sorted = [...rows].sort((a, b) => a.Ts - b.Ts);
  const quotes = dedupe(sorted.flatMap((r) => rowToQuotes(r, fixture)));
  if (!quotes.length) return null;
  const latestTs = sorted[sorted.length - 1].Ts;
  return {
    kind: "odds",
    ts: latestTs,
    matchMinute: computeMatchMinute(fixture, latestTs),
    inRunning: sorted.some((r) => r.InRunning),
    quotes,
    proof: proofFromRow(sorted[sorted.length - 1]),
  };
}

/** One streamed odds row → one (partial) OddsTick. */
export function streamRowToOddsTick(row: LiveOddsRow, fixture: Fixture): FeedEvent | null {
  const quotes = rowToQuotes(row, fixture);
  if (!quotes.length) return null;
  return {
    kind: "odds",
    ts: row.Ts,
    matchMinute: computeMatchMinute(fixture, row.Ts),
    inRunning: row.InRunning,
    quotes,
    proof: proofFromRow(row),
  };
}

/** Only these actions become tape items — everything else (possession,
 *  throw-ins, corners, shots, comments...) is noise for a risk tape.
 *  Verified against live England v Argentina data (2026-07-15). */
const TAPE_ACTIONS: Record<string, string> = {
  goal: "GOAL",
  halftime_finalised: "HALF_TIME",
  fulltime_finalised: "FULL_TIME",
  full_time: "FULL_TIME",
  match_finished: "FULL_TIME",
  red_card: "RED_CARD",
  yellow_card: "YELLOW_CARD",
  kickoff: "KICKOFF", // true kickoff only — restart kickoffs filtered below
};

/** One score row → ScoreEvent, or null for non-tape-worthy rows.
 *  Real schema (observed live):
 *   - Action "goal" is a dedicated event; Data carries GoalType/PlayerId
 *   - Score.ParticipantN.Total.Goals is the AUTHORITATIVE cumulative score
 *   - top-level Participant (1|2) attributes the event to a team
 *   - Clock.Seconds is playing time (excludes the interval) */
export function scoreRowToEvent(row: LiveScoreRow, fixture: Fixture): FeedEvent | null {
  const mapped = TAPE_ACTIONS[row.Action?.toLowerCase?.() ?? ""];
  if (!mapped) return null;

  // "kickoff" also fires on restarts after goals — only surface the real one.
  if (mapped === "KICKOFF" && (row.Clock?.Seconds ?? 0) > 90) return null;

  // Authoritative cumulative goals from the Score object (absent key = 0).
  const p1Goals = row.Score?.Participant1?.Total?.Goals ?? 0;
  const p2Goals = row.Score?.Participant2?.Total?.Goals ?? 0;

  // Map fixture participants to home/away (fixture-level mapping is
  // correct here; the per-event Participant field is used for labels).
  const homeGoals = fixture.Participant1IsHome ? p1Goals : p2Goals;
  const awayGoals = fixture.Participant1IsHome ? p2Goals : p1Goals;

  // Prefer the in-play clock for the minute (excludes the interval).
  const matchMinute =
    row.Clock && row.Clock.Seconds > 0
      ? Math.min(120, Math.floor(row.Clock.Seconds / 60))
      : computeMatchMinute(fixture, row.Ts);

  let event = mapped;
  if (mapped === "GOAL" && row.Participant) {
    const scorerIsP1 = row.Participant === 1;
    const scorerIsHome = fixture.Participant1IsHome ? scorerIsP1 : !scorerIsP1;
    event = scorerIsHome ? "GOAL_HOME" : "GOAL_AWAY";
  }
  if ((mapped === "RED_CARD" || mapped === "YELLOW_CARD") && row.Participant) {
    const isP1 = row.Participant === 1;
    const isHome = fixture.Participant1IsHome ? isP1 : !isP1;
    event = `${mapped}_${isHome ? "HOME" : "AWAY"}`;
  }

  return {
    kind: "score",
    ts: row.Ts,
    matchMinute,
    homeGoals,
    awayGoals,
    event,
    proof: proofFromRow(row),
  };
}
