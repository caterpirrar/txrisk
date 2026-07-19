// ── Engine: feed events in → risk state + tape items out ───────────

import type {
  Bet,
  FeedEvent,
  HedgeSuggestion,
  OddsTick,
  Quote,
  RiskSummary,
  ScoreEvent,
  TapeItem,
} from "./types.ts";
import { devigMarket, devigTwoWay } from "./devig.ts";
import { calibrate, type Calibration } from "./scoreline.ts";
import { summarize } from "./payoff.ts";
import { suggestHedges, type HedgeOpts } from "./hedge.ts";

export interface EngineConfig {
  /** implied-prob jump that counts as a sharp move */
  sharpJump: number;
  hedge: HedgeOpts;
}

export const DEFAULT_CONFIG: EngineConfig = {
  sharpJump: 0.09,
  hedge: { strategy: "defensive", lambda: 0.5, floorTarget: -50 },
};

export interface EngineState {
  inRunning: boolean;
  /** set when a goal lands; the NEXT odds tick (the market's actual
   *  reaction) freezes the tape suggestion — never stale pre-goal odds */
  pendingSuggestionMinute: number | null;
  /** de-dupe: score events already applied (snapshot polling re-sends history) */
  seenScoreKeys: Set<string>;
  matchMinute: number;
  homeGoals: number;
  awayGoals: number;
  lastScoreTs: number;
  lastOdds: OddsTick | null;
  calib: Calibration | null;
  risk: RiskSummary | null;
  suggestions: HedgeSuggestion[];
  tape: TapeItem[];
  devigged: { pHome: number; pDraw: number; pAway: number; pOver25: number } | null;
  overround: number;
  finished: boolean;
}

const SCORE_SHADOW_MS = 45_000; // moves within 45s of a score event are mechanical

export function initialState(): EngineState {
  return {
    inRunning: false,
    pendingSuggestionMinute: null,
    seenScoreKeys: new Set(),
    matchMinute: 0,
    homeGoals: 0,
    awayGoals: 0,
    lastScoreTs: 0,
    lastOdds: null,
    calib: null,
    risk: null,
    suggestions: [],
    tape: [],
    devigged: null,
    overround: 0,
    finished: false,
  };
}

let tapeSeq = 0;
const tid = () => `t${++tapeSeq}`;

export function reduce(
  state: EngineState,
  ev: FeedEvent,
  bets: Bet[],
  cfg: EngineConfig = DEFAULT_CONFIG,
): EngineState {
  if (ev.kind === "score") {
    const key = `${ev.event}:${ev.proof.sig}`;
    if (state.seenScoreKeys.has(key)) return state; // duplicate from snapshot polling
    const s: EngineState = {
      ...state,
      tape: [...state.tape],
      seenScoreKeys: new Set(state.seenScoreKeys).add(key),
    };
    applyScore(s, ev, bets, cfg);
    return s;
  }
  const s: EngineState = { ...state, tape: [...state.tape] };
  applyOdds(s, ev, bets, cfg);
  return s;
}

/** Re-run risk against current calibration (e.g. after the user edits bets). */
export function revalue(
  state: EngineState,
  bets: Bet[],
  cfg: EngineConfig = DEFAULT_CONFIG,
): EngineState {
  const s = { ...state };
  if (s.calib) {
    s.risk = summarize(bets, s.calib.grid);
    s.suggestions =
      s.lastOdds && !s.finished
        ? suggestHedges(bets, s.calib.grid, s.lastOdds.quotes, cfg.hedge)
        : [];
  }
  return s;
}

function applyScore(s: EngineState, ev: ScoreEvent, bets: Bet[], cfg: EngineConfig) {
  s.matchMinute = Math.max(s.matchMinute, ev.matchMinute);
  // Goals are cumulative and never decrease; some feed rows omit the
  // Score block (defaulting to 0), so merge with max to avoid resets.
  const newHome = Math.max(s.homeGoals, ev.homeGoals);
  const newAway = Math.max(s.awayGoals, ev.awayGoals);
  const scored = newHome + newAway > s.homeGoals + s.awayGoals;
  s.homeGoals = newHome;
  s.awayGoals = newAway;
  if (ev.event === "KICKOFF") s.inRunning = true;
  if (ev.event === "FULL_TIME") {
    s.finished = true;
    s.inRunning = false;
    s.pendingSuggestionMinute = null; // market settled — nothing to suggest
  }

  const before = s.risk?.worstCase;
  // Recompute against latest calibration shifted by new score: quickest
  // honest move is to await the next odds tick for a full recalibration,
  // but we can already collapse the grid via the last devigged targets.
  if (s.devigged && !s.finished) {
    s.calib = calibrate(
      s.devigged.pHome,
      s.devigged.pDraw,
      s.devigged.pOver25,
      2.5,
      s.homeGoals,
      s.awayGoals,
    );
    s.risk = summarize(bets, s.calib.grid);
    s.suggestions = s.lastOdds
      ? suggestHedges(bets, s.calib.grid, s.lastOdds.quotes, cfg.hedge)
      : [];
  } else if (s.finished && s.calib) {
    s.risk = summarize(bets, s.calib.grid);
    s.suggestions = []; // market settled — nothing to hedge
  }

  if (scored || ["KICKOFF", "HALF_TIME", "FULL_TIME", "RED_CARD", "RED_CARD_HOME", "RED_CARD_AWAY", "YELLOW_CARD", "YELLOW_CARD_HOME", "YELLOW_CARD_AWAY"].includes(ev.event)) {
    const item: TapeItem = {
      id: tid(),
      ts: ev.ts,
      matchMinute: ev.matchMinute,
      type: scored ? "GOAL" : "MATCH_EVENT",
      headline: scored
        ? `${ev.matchMinute}' — GOAL. ${s.homeGoals}–${s.awayGoals}.`
        : `${ev.matchMinute}' — ${ev.event.replaceAll("_", " ")}.`,
      worstBefore: before ?? undefined,
      worstAfter: s.risk?.worstCase,
      proof: ev.proof,
    };
    s.tape.unshift(item);
    // A goal invalidates the current odds surface; the market reprices a
    // beat later. Defer the frozen suggestion to the NEXT odds tick so it
    // reflects the post-goal market, not stale pre-goal prices.
    if (scored && !s.finished) s.pendingSuggestionMinute = ev.matchMinute;
  }
  s.lastScoreTs = ev.ts;
}

function applyOdds(s: EngineState, ev: OddsTick, bets: Bet[], cfg: EngineConfig) {
  s.matchMinute = ev.matchMinute;
  const prevDevig = s.devigged;

  // Merge incoming quotes into the last known surface: streamed rows
  // are often partial (one market at a time), snapshots are complete.
  const merged = new Map<string, Quote>();
  for (const q of s.lastOdds?.quotes ?? []) merged.set(qKey(q), q);
  for (const q of ev.quotes) merged.set(qKey(q), q);
  const quotes = [...merged.values()];
  ev = { ...ev, quotes };

  const x2 = quotes.filter((q) => q.selection.market === "1X2");
  const home = x2.find((q) => q.selection.side === "HOME");
  const draw = x2.find((q) => q.selection.side === "DRAW");
  const away = x2.find((q) => q.selection.side === "AWAY");
  const over = quotes.find(
    (q) => q.selection.market === "OU" && q.selection.side === "OVER" && q.selection.line === 2.5,
  );
  const under = quotes.find(
    (q) => q.selection.market === "OU" && q.selection.side === "UNDER" && q.selection.line === 2.5,
  );
  // Fallback: if no 2.5 line quoted (live feeds move the main line as
  // goals arrive), use the O/U line closest to 2.5 that has both sides.
  let ouLine = 2.5;
  let overQ = over,
    underQ = under;
  if (!overQ || !underQ) {
    const lines = [...new Set(
      quotes
        .filter((q) => q.selection.market === "OU" && q.selection.line !== undefined)
        .map((q) => q.selection.line!),
    )].sort((a, b) => Math.abs(a - 2.5) - Math.abs(b - 2.5));
    for (const l of lines) {
      const o = quotes.find((q) => q.selection.market === "OU" && q.selection.side === "OVER" && q.selection.line === l);
      const u = quotes.find((q) => q.selection.market === "OU" && q.selection.side === "UNDER" && q.selection.line === l);
      if (o && u) {
        overQ = o;
        underQ = u;
        ouLine = l;
        break;
      }
    }
  }
  if (!home || !draw || !away || !overQ || !underQ) return; // still incomplete

  const { probs, overround } = devigMarket([home, draw, away]);
  const pOverLine = devigTwoWay(overQ.odds, underQ.odds);
  s.devigged = { pHome: probs[0], pDraw: probs[1], pAway: probs[2], pOver25: pOverLine };
  s.overround = overround;
  s.lastOdds = ev;
  if (ev.inRunning) s.inRunning = true;

  s.calib = calibrate(probs[0], probs[1], pOverLine, ouLine, s.homeGoals, s.awayGoals);
  const before = s.risk?.worstCase;
  s.risk = summarize(bets, s.calib.grid);
  s.suggestions = s.finished ? [] : suggestHedges(bets, s.calib.grid, quotes, cfg.hedge);

  // A goal invalidated the surface; this is the FIRST tick since where the
  // market has actually repriced. Freeze exactly one tape suggestion here,
  // off the post-goal market — never off stale pre-goal odds.
  if (s.pendingSuggestionMinute !== null && !s.finished) {
    if (s.suggestions[0]) {
      s.tape.unshift({
        id: tid(),
        ts: ev.ts,
        matchMinute: ev.matchMinute,
        type: "HEDGE_SUGGESTION",
        headline: `Suggested at ${ev.matchMinute}' · ${strategyLabel(cfg)}`,
        detail: s.suggestions[0].rationale,
        suggestion: s.suggestions[0],
        worstBefore: before ?? undefined,
        worstAfter: s.risk.worstCase,
        proof: ev.proof,
      });
    }
    s.pendingSuggestionMinute = null; // one shot per goal, fire or not (even if empty)
  }

  // Sharp-move detection: big prob jump with NO recent score event.
  if (prevDevig) {
    const jump = Math.abs(s.devigged.pHome - prevDevig.pHome);
    const sinceScore = ev.ts - s.lastScoreTs;
    if (jump >= cfg.sharpJump && sinceScore > SCORE_SHADOW_MS) {
      s.tape.unshift({
        id: tid(),
        ts: ev.ts,
        matchMinute: ev.matchMinute,
        type: "SHARP_MOVE",
        headline: `${ev.matchMinute}' — Sharp move, no match event.`,
        detail: `Home implied ${pct(prevDevig.pHome)} → ${pct(s.devigged.pHome)}. Repricing without a score event — possible informed flow.`,
        worstBefore: before ?? undefined,
        worstAfter: s.risk.worstCase,
        suggestion: s.suggestions[0],
        proof: ev.proof,
      });
    }
  }
}

/** User-facing label for the risk appetite active when a suggestion
 *  was frozen onto the tape. Mirrors the UI's two-strategy model:
 *  Protect-a-floor, or the Risk slider (Max Defense ↔ Max Payout). */
function strategyLabel(cfg: EngineConfig): string {
  const h = cfg.hedge;
  if (h.label) return h.label;
  if (h.strategy === "floor_target") {
    const v = Math.abs(h.floorTarget ?? 0);
    return `Protect floor −$${v.toFixed(0)}`;
  }
  // risk slider notches: lambda 1 = Max Defense … 0 = Max Payout
  const lambda = h.lambda ?? 1;
  if (lambda >= 0.85) return "Max Defense";
  if (lambda > 0.5) return "Balanced";
  if (lambda > 0.15) return "Aggressive";
  return "Max Payout";
}

function qKey(q: Quote): string {
  return `${q.selection.market}:${q.selection.side}:${q.selection.line ?? "-"}`;
}
const pct = (p: number) => `${(100 * p).toFixed(0)}%`;
