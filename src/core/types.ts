// ── TxRISK core types ──────────────────────────────────────────────
// Everything downstream (engine, UI) depends ONLY on these types.
// The TxLINE adapter maps the real feed into them; the mock feed
// fabricates them. Swap feeds without touching anything else.

/** Market families we price. All resolve off the final scoreline. */
export type MarketKind = "1X2" | "OU" | "AH";

/** A selection within a market. */
export interface Selection {
  market: MarketKind;
  /** 1X2: "HOME" | "DRAW" | "AWAY". OU: "OVER" | "UNDER". AH: "HOME" | "AWAY". */
  side: "HOME" | "DRAW" | "AWAY" | "OVER" | "UNDER";
  /** OU: total-goals line (e.g. 2.5). AH: handicap applied to HOME (e.g. -1.5). Undefined for 1X2. */
  line?: number;
}

/** One quoted price for one selection, at one moment. */
export interface Quote {
  selection: Selection;
  /** Decimal odds, e.g. 2.10 */
  odds: number;
}

/** A full odds snapshot for a fixture at one moment (StablePrice-shaped). */
export interface OddsTick {
  kind: "odds";
  /** ms epoch */
  ts: number;
  matchMinute: number;
  /** true when the source market is trading in-play */
  inRunning?: boolean;
  quotes: Quote[];
  /** On-chain proof reference (tx signature / hash). Mock feeds mark simulated. */
  proof: ProofRef;
}

/** A match-state event (Tx Scores-shaped). */
export interface ScoreEvent {
  kind: "score";
  ts: number;
  matchMinute: number;
  homeGoals: number;
  awayGoals: number;
  /** e.g. "GOAL" | "KICKOFF" | "HALF_TIME" | "FULL_TIME" | "SCORE_SYNC" ... */
  event: string;
  /** feed-side unique id for de-duplication (snapshot polling re-sends rows) */
  sourceId?: string | number;
  /** false when the row carried no Score object — engine keeps current score */
  scoreKnown?: boolean;
  proof: ProofRef;
}

export type FeedEvent = OddsTick | ScoreEvent;

/** Omit<Union, K> does NOT distribute over union members — it collapses
 *  to only the fields common to every variant, silently dropping
 *  variant-specific fields (e.g. homeGoals on ScoreEvent, inRunning on
 *  OddsTick). Use this instead whenever omitting a key from a union. */
export type DistributiveOmit<T, K extends keyof any> = T extends any ? Omit<T, K> : never;

export interface ProofRef {
  /** Solana tx signature or content hash. */
  sig: string;
  /** Explorer URL, when real. */
  url?: string;
  simulated: boolean;
}

/** A position the user holds. */
export interface Bet {
  id: string;
  selection: Selection;
  /** Decimal odds at which it was struck. */
  odds: number;
  /** Stake in account currency. */
  stake: number;
  /** True if this leg was added as an accepted hedge suggestion. */
  isHedge?: boolean;
}

/** Scoreline probability grid. p[h][a] = P(final score = h–a). */
export type ScorelineGrid = number[][];

/** Book-level risk summary against a grid. */
export interface RiskSummary {
  expected: number;
  worstCase: number;
  worstCell: { h: number; a: number };
  bestCase: number;
  bestCell: { h: number; a: number };
  /** P&L for every scoreline cell; same dims as the grid. */
  pnl: number[][];
}

export interface HedgeSuggestion {
  quote: Quote;
  stake: number;
  /** Guaranteed floor after adding the hedge (worst case over all scorelines). */
  floorAfter: number;
  floorBefore: number;
  expectedAfter: number;
  rationale: string;
}

/** One item on the risk tape. */
export interface TapeItem {
  id: string;
  ts: number;
  matchMinute: number;
  type: "GOAL" | "MATCH_EVENT" | "REPRICE" | "SHARP_MOVE" | "HEDGE_SUGGESTION" | "INFO";
  headline: string;
  detail?: string;
  /** Risk deltas, when relevant. */
  worstBefore?: number;
  worstAfter?: number;
  suggestion?: HedgeSuggestion;
  /** set when the user adds this suggestion to the book */
  accepted?: boolean;
  proof?: ProofRef;
}

export const GRID_MAX = 10; // compute on 0..10 goals each side (11x11)
export const RENDER_MAX = 5; // UI renders 0..5 with tail folded into edge
