// ── TxLINE wire types ──────────────────────────────────────────────
// Matches the REAL payloads captured from txline-dev on 2026-07-14
// (England v Argentina, FixtureId 18241006).

export interface Fixture {
  Ts: number;
  StartTime: number; // ms epoch
  Competition: string;
  CompetitionId: number;
  FixtureGroupId: number;
  Participant1Id: number;
  Participant1: string;
  Participant2Id: number;
  Participant2: string;
  FixtureId: number;
  Participant1IsHome: boolean;
  GameState?: number;
}

export type SuperOddsType =
  | "1X2_PARTICIPANT_RESULT"
  | "OVERUNDER_PARTICIPANT_GOALS"
  | "ASIANHANDICAP_PARTICIPANT_GOALS"
  | (string & {});

export interface LiveOddsRow {
  FixtureId: number;
  MessageId: string;
  Ts: number; // ms epoch
  Bookmaker: string; // "TXLineStablePriceDemargined"
  BookmakerId: number;
  SuperOddsType: SuperOddsType;
  GameState: string | null;
  InRunning: boolean;
  MarketParameters: string | null; // e.g. "line=-0.5"
  MarketPeriod: string | null; // "half=1" or null (full match)
  PriceNames: string[]; // ["part1","draw","part2"] | ["over","under"] | ["part1","part2"]
  Prices: number[]; // decimal odds × 1000
  Pct: string[]; // demargined %, or "NA"
}

/** Per-period stat block inside Score.ParticipantN (observed live). */
export interface ScorePeriod {
  Goals?: number;
  YellowCards?: number;
  Corners?: number;
  [k: string]: number | undefined;
}

export interface ParticipantScore {
  H1?: ScorePeriod;
  H2?: ScorePeriod;
  HT?: ScorePeriod;
  Total?: ScorePeriod;
}

export interface LiveScoreRow {
  FixtureId: number;
  GameState: string;
  StartTime: number;
  Participant1IsHome: boolean; // static fixture metadata — NOT per-event attribution
  Participant1Id: number;
  Participant2Id: number;
  /** observed live: goal, kickoff, halftime_finalised, yellow_card, corner,
   *  shot, injury, comment, coverage_update, status, additional_time, ... */
  Action: string;
  Id: number;
  Ts: number;
  Seq: number;
  /** which team the event belongs to: 1 = Participant1, 2 = Participant2 */
  Participant?: 1 | 2;
  StatusId?: number;
  Confirmed?: boolean;
  /** in-play game clock, pauses at breaks — better than Ts arithmetic */
  Clock?: { Running: boolean; Seconds: number };
  /** authoritative cumulative score, present on score-relevant rows */
  Score?: { Participant1?: ParticipantScore; Participant2?: ParticipantScore };
  Data: Record<string, unknown>;
  Stats: Record<string, unknown>;
}
