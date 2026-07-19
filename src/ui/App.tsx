import { useEffect, useMemo, useRef, useState } from "react";
import type { Bet, FeedEvent, HedgeSuggestion } from "../core/types.ts";
import {
  DEFAULT_CONFIG,
  initialState,
  reduce,
  revalue,
  type EngineConfig,
  type EngineState,
} from "../core/engine.ts";
import { checkMispricing, goalDistribution, teamGoalMarginals } from "../core/mispricing.ts";
import { bookStatus } from "../core/hedge.ts";
import { ReplayFeed, type Feed } from "../feed/feed.ts";
import { MATCH_META, LIVE_FIXTURE_ID } from "../feed/mockMatch.ts";
import { TxLineFeed, listFixtures } from "../feed/txlineFeed.ts";
import type { Fixture } from "../feed/txlineTypes.ts";
import { Heatmap, type HeatMode } from "./Heatmap.tsx";
import { RiskTape } from "./RiskTape.tsx";
import { BookPanel } from "./BookPanel.tsx";

const ENV = (import.meta as { env?: Record<string, string> }).env ?? {};
const LIVE = Boolean(ENV.VITE_TXLINE_JWT && ENV.VITE_TXLINE_TOKEN);
const CREDS = { jwt: ENV.VITE_TXLINE_JWT ?? "", apiToken: ENV.VITE_TXLINE_TOKEN ?? "" };

let betSeq = 0;

type UiStrategy = "risk_slider" | "protect_floor";

/** Four meaningful risk-appetite presets. The exact strategy-change
 *  points on a continuous dial depend on the book and live prices (they
 *  move constantly), so fixed notches + a live effect readout are more
 *  honest than a continuous scale with implied breakpoints. */
const NOTCHES = [
  { label: "Max Defense", payout: 0 },
  { label: "Balanced", payout: 40 },
  { label: "Aggressive", payout: 70 },
  { label: "Max Payout", payout: 100 },
] as const;
const UI_STRATEGY_LABEL: Record<UiStrategy, string> = {
  risk_slider: "Risk slider — defense vs payout",
  protect_floor: "Protect a floor — cap my max loss",
};

export default function App() {
  const [bets, setBets] = useState<Bet[]>([]);
  const [engine, setEngine] = useState<EngineState>(initialState());
  const [speed, setSpeed] = useState(60);
  const [cfg, setCfg] = useState<EngineConfig>(DEFAULT_CONFIG);
  const [heatMode, setHeatMode] = useState<HeatMode>("pnl");
  const [uiStrategy, setUiStrategy] = useState<UiStrategy>("risk_slider");
  /** notched risk appetite — snaps to four meaningful presets */
  const [notch, setNotch] = useState(0);
  /** positive dollars — the max loss the user will accept */
  const [maxLoss, setMaxLoss] = useState<string>("");
  const [distView, setDistView] = useState<"total" | "team">("total");
  const [fixtures, setFixtures] = useState<Fixture[]>([]);
  const [fixtureId, setFixtureId] = useState<number>(LIVE_FIXTURE_ID);
  const [meta, setMeta] = useState({ ...MATCH_META });
  const [feedError, setFeedError] = useState<string | null>(null);

  const betsRef = useRef(bets);
  betsRef.current = bets;
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;
  const feedRef = useRef<Feed | null>(null);
  const speedRef = useRef(speed);
  speedRef.current = speed;

  // ── Feed lifecycle (restarts when fixture changes in live mode) ──
  useEffect(() => {
    setEngine(initialState());
    setFeedError(null);
    const feed: Feed = LIVE
      ? new TxLineFeed(fixtureId, CREDS)
      : new ReplayFeed(60);
    feedRef.current = feed;
    feed.onEvent((ev: FeedEvent) =>
      setEngine((s) => reduce(s, ev, betsRef.current, cfgRef.current)),
    );
    Promise.resolve(feed.start()).catch((err) => {
      console.error("[feed] start failed:", err);
      setFeedError(String(err?.message ?? err));
    });
    return () => feed.stop();
  }, [fixtureId]);

  // ── Fixture list (live mode only) ──
  useEffect(() => {
    if (!LIVE) return;
    listFixtures(CREDS)
      .then((fx) => {
        setFixtures(fx.sort((a, b) => a.StartTime - b.StartTime));
        const cur = fx.find((f) => f.FixtureId === fixtureId);
        if (cur) {
          setMeta({
            home: (cur.Participant1IsHome ? cur.Participant1 : cur.Participant2).toUpperCase(),
            away: (cur.Participant1IsHome ? cur.Participant2 : cur.Participant1).toUpperCase(),
            competition: cur.Competition,
            kickoff: new Date(cur.StartTime).toLocaleString(),
          });
        }
      })
      .catch((e) => console.warn("fixture list failed", e));
  }, [fixtureId]);

  useEffect(() => {
    feedRef.current?.setSpeed?.(speed);
  }, [speed]);

  // revalue when the book or the strategy changes
  useEffect(() => {
    setEngine((s) => revalue(s, bets, cfg));
  }, [bets, cfg]);

  // ── Interpolated match clock ──
  const [dispMinute, setDispMinute] = useState(0);
  const anchorRef = useRef({ minute: 0, wall: Date.now() });
  useEffect(() => {
    anchorRef.current = { minute: engine.matchMinute, wall: Date.now() };
    setDispMinute(engine.matchMinute);
  }, [engine.matchMinute]);
  useEffect(() => {
    const t = setInterval(() => {
      const e = anchorRef.current;
      const started = engine.matchMinute > 0 || engine.inRunning;
      if (!started || engine.finished) return;
      const ratePerSec = LIVE ? 1 / 60 : speedRef.current / 60; // match-min per real second
      const interp = e.minute + ((Date.now() - e.wall) / 1000) * ratePerSec;
      setDispMinute(Math.min(120, interp));
    }, 1000);
    return () => clearInterval(t);
  }, [engine.finished, engine.inRunning, engine.matchMinute]);

  const addBet = (b: Omit<Bet, "id">) =>
    setBets((prev) => [...prev, { ...b, id: `b${++betSeq}` }]);
  const removeBet = (id: string) => setBets((prev) => prev.filter((b) => b.id !== id));
  const acceptHedge = (s: HedgeSuggestion, tapeItemId?: string) => {
    setBets((prev) => [
      ...prev,
      { id: `b${++betSeq}`, selection: s.quote.selection, odds: s.quote.odds, stake: s.stake, isHedge: true },
    ]);
    if (tapeItemId)
      setEngine((e) => ({
        ...e,
        tape: e.tape.map((t) => (t.id === tapeItemId ? { ...t, accepted: true } : t)),
      }));
  };

  const r = engine.risk;
  const quotes = engine.lastOdds?.quotes ?? [];
  const mis = useMemo(() => checkMispricing(quotes), [engine.lastOdds]);
  const goalDist = useMemo(
    () => (engine.calib ? goalDistribution(engine.calib.grid) : null),
    [engine.calib],
  );
  const marginals = useMemo(
    () => (engine.calib ? teamGoalMarginals(engine.calib.grid) : null),
    [engine.calib],
  );
  const status = useMemo(
    () =>
      engine.calib && bets.length > 0
        ? bookStatus(bets, engine.calib.grid)
        : { spread: 0, locked: 0, flat: false },
    [bets, engine.calib],
  );

  const stateChip = engine.finished
    ? "FULL TIME"
    : engine.inRunning || engine.matchMinute > 0
      ? LIVE
        ? "IN-PLAY · TxLINE"
        : "IN-PLAY · REPLAY"
      : LIVE
        ? "PRE-MATCH · TxLINE"
        : "PRE-MATCH · REPLAY";

  // Map the two consolidated controls onto the core strategies:
  //   Risk slider    → balanced with λ = 1 − payout/100 (λ=1 ⇒ pure floor)
  //   Protect a floor→ floor_target with floorTarget = −|maxLoss|
  useEffect(() => {
    if (uiStrategy === "risk_slider") {
      const n = NOTCHES[notch];
      setCfg((c) => ({
        ...c,
        hedge: { ...c.hedge, strategy: "balanced", lambda: 1 - n.payout / 100, label: n.label },
      }));
    } else {
      const v = Math.abs(parseFloat(maxLoss));
      setCfg((c) => ({
        ...c,
        hedge: {
          ...c.hedge,
          strategy: "floor_target",
          floorTarget: isNaN(v) ? -50 : -v,
          label: isNaN(v) ? "Protect floor" : `Protect floor −$${v.toFixed(0)}`,
        },
      }));
    }
  }, [uiStrategy, notch, maxLoss]);

  const selectStrategy = (s: UiStrategy) => {
    setUiStrategy(s);
    // prefill max loss with the current worst case (positive) on first switch
    if (s === "protect_floor" && maxLoss === "" && r) {
      setMaxLoss(String(Math.ceil(Math.abs(Math.min(0, r.worstCase)))));
    }
  };

  return (
    <div className="app">
      <header className="hdr">
        <span className="brand">
          Tx<em>RISK</em>
        </span>
        {LIVE && fixtures.length > 0 ? (
          <select
            className="fixture-picker"
            value={fixtureId}
            onChange={(e) => setFixtureId(Number(e.target.value))}
          >
            {fixtures.map((f) => (
              <option key={f.FixtureId} value={f.FixtureId}>
                {f.Participant1} v {f.Participant2} · {f.Competition} ·{" "}
                {new Date(f.StartTime).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
              </option>
            ))}
          </select>
        ) : (
          <span className="fixture">
            {meta.home} v {meta.away} · {meta.competition}
          </span>
        )}
        <span className="clock">
          <span className={`badge${engine.finished ? "" : " live"}`}>{stateChip}</span>
          <span>{Math.floor(dispMinute)}′</span>
          <span className="score">
            {engine.homeGoals}–{engine.awayGoals}
          </span>
          {!LIVE && (
            <span className="speed">
              {[10, 60, 240].map((x) => (
                <button key={x} className={speed === x ? "on" : ""} onClick={() => setSpeed(x)}>
                  {x / 10}×
                </button>
              ))}
            </span>
          )}
        </span>
      </header>

      {feedError && (
        <div className="feed-error">
          Feed failed to start: {feedError} — check .env.local credentials (JWT may have expired; re-run activation).
        </div>
      )}

      <div className="cols">
        <section className="panel">
          <BookPanel bets={bets} quotes={quotes} onAdd={addBet} onRemove={removeBet} />

          <h2 style={{ marginTop: 18 }}>Hedge desk</h2>
          <div className="entry" style={{ marginTop: 0 }}>
            <div className="full">
              <label>Strategy</label>
              <select value={uiStrategy} onChange={(e) => selectStrategy(e.target.value as UiStrategy)}>
                {(Object.keys(UI_STRATEGY_LABEL) as UiStrategy[]).map((k) => (
                  <option key={k} value={k}>
                    {UI_STRATEGY_LABEL[k]}
                  </option>
                ))}
              </select>
            </div>
            {uiStrategy === "risk_slider" && (
              <div className="full">
                <input
                  type="range"
                  min={0}
                  max={NOTCHES.length - 1}
                  step={1}
                  value={notch}
                  onChange={(e) => setNotch(Number(e.target.value))}
                  list="risk-notches"
                />
                <div className="notch-labels">
                  {NOTCHES.map((n, i) => (
                    <button
                      key={n.label}
                      className={`notch${i === notch ? " on" : ""}`}
                      onClick={() => setNotch(i)}
                    >
                      {n.label}
                    </button>
                  ))}
                </div>
                <div className="slider-effect">
                  {engine.suggestions[0] ? (
                    <>
                      → top hedge: {shortSel(engine.suggestions[0])} · floor{" "}
                      {money(engine.suggestions[0].floorBefore)} →{" "}
                      <span className={engine.suggestions[0].floorAfter >= 0 ? "pos" : ""}>
                        {money(engine.suggestions[0].floorAfter)}
                      </span>
                    </>
                  ) : bets.length === 0 ? (
                    "→ add a position to see the effect"
                  ) : (
                    "→ no qualifying hedge at this setting"
                  )}
                </div>
              </div>
            )}
            {uiStrategy === "protect_floor" && (
              <div className="full">
                <label>Maximum loss ($) — enter a positive number</label>
                <input
                  inputMode="decimal"
                  placeholder="e.g. 100"
                  value={maxLoss}
                  onChange={(e) => setMaxLoss(e.target.value.replace(/[^0-9.]/g, ""))}
                />
              </div>
            )}
            <label className="full checkline">
              <input
                type="checkbox"
                checked={Boolean(cfg.hedge.skipWhenPositiveEV)}
                onChange={(e) =>
                  setCfg((c) => ({ ...c, hedge: { ...c.hedge, skipWhenPositiveEV: e.target.checked } }))
                }
              />
              Let it ride — don't hedge while the book is +EV
            </label>
          </div>

          {bets.length > 0 && engine.suggestions.length === 0 && (
            <div className="empty" style={{ marginTop: 8 }}>
              {engine.finished
                ? `Match settled — book locked at ${money(r?.worstCase)}. Nothing to hedge.`
                : status.flat
                  ? `Book is effectively closed (locked ≈ ${money(status.locked)}). Adding legs only adds cost — consider removing one.`
                  : cfg.hedge.skipWhenPositiveEV && (r?.expected ?? 0) >= 0
                    ? "Book is +EV — riding it."
                    : "No hedge passes the quality bar right now."}
            </div>
          )}
          {engine.suggestions.map((s, i) => (
            <div key={i} className="tape-item HEDGE_SUGGESTION" style={{ marginTop: 8 }}>
              <span className="kind">SUGGESTION {i + 1}</span>
              <div className="dt">{s.rationale}</div>
              <button className="accept" onClick={() => acceptHedge(s)}>
                Add hedge to book
              </button>
            </div>
          ))}
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Exposure by final scoreline</h2>
            <span className="speed">
              {(["pnl", "prob"] as HeatMode[]).map((m) => (
                <button key={m} className={heatMode === m ? "on" : ""} onClick={() => setHeatMode(m)}>
                  {m === "pnl" ? "P&L" : "PROB"}
                </button>
              ))}
            </span>
          </div>
          <div className="stats">
            <div className="stat">
              <span className="k">Expected P&L</span>
              <div className={`v ${cls(r?.expected)}`}>{money(r?.expected)}</div>
              <div className="sub">vs devigged StablePrice</div>
            </div>
            <div className="stat">
              <span className="k">Worst case</span>
              <div className={`v ${cls(r?.worstCase)}`}>{money(r?.worstCase)}</div>
              <div className="sub">{r ? `at ${r.worstCell.h}–${r.worstCell.a}` : "—"}</div>
            </div>
            <div className="stat">
              <span className="k">Best case</span>
              <div className={`v ${cls(r?.bestCase)}`}>{money(r?.bestCase)}</div>
              <div className="sub">{r ? `at ${r.bestCell.h}–${r.bestCell.a}` : "—"}</div>
            </div>
          </div>
          <Heatmap
            risk={r}
            grid={engine.calib?.grid ?? null}
            home={meta.home.slice(0, 3)}
            away={meta.away.slice(0, 3)}
            mode={heatMode}
          />
          {engine.devigged && (
            <div className="legend" style={{ marginTop: 12 }}>
              <i>
                devigged: H {(engine.devigged.pHome * 100).toFixed(0)}% · D{" "}
                {(engine.devigged.pDraw * 100).toFixed(0)}% · A{" "}
                {(engine.devigged.pAway * 100).toFixed(0)}%
              </i>
              <i>O2.5 {(engine.devigged.pOver25 * 100).toFixed(0)}%</i>
              <i>overround {(engine.overround * 100).toFixed(1)}%</i>
            </div>
          )}

          {(mis.hasData || goalDist) && (
            <>
              <h2 style={{ marginTop: 18 }}>Ladder consistency</h2>
              <div className="mis">
                {mis.hasData && (
                  <>
                    <div className={`mis-check ${mis.ouConsistent ? "ok" : "bad"}`}>
                      {mis.ouConsistent ? "✓ O/U ladder consistent" : "⚠ O/U butterfly violation — riskless RV signal"}
                    </div>
                    <div className={`mis-check ${mis.ahConsistent ? "ok" : "bad"}`}>
                      {mis.ahConsistent ? "✓ AH ladder monotone" : `⚠ AH ladder inversion — ${mis.ahDetail}`}
                    </div>
                  </>
                )}
                {goalDist && (
                  <>
                    <div className="dist-head">
                      <span className="dist-title">
                        {distView === "total"
                          ? "Total goals (both teams) · model-implied, conditioned on score & clock"
                          : "Goals by team · model-implied (split inferred from 1X2; independence assumed)"}
                      </span>
                      <span className="speed">
                        {(["total", "team"] as const).map((v) => (
                          <button key={v} className={distView === v ? "on" : ""} onClick={() => setDistView(v)}>
                            {v === "total" ? "TOTAL" : "BY TEAM"}
                          </button>
                        ))}
                      </span>
                    </div>
                    {distView === "total" ? (
                      <div className="bands">
                        {goalDist.map((b, i) => (
                          <div key={i} className="band">
                            <span>{b.label}</span>
                            <span className="bar" style={{ width: `${Math.max(0, b.p) * 160}px` }} />
                            <span>{(b.p * 100).toFixed(1)}%</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      marginals && (
                        <div className="marg-cols">
                          <div>
                            <div className="marg-team">{meta.home}</div>
                            {marginals.home.map((b, i) => (
                              <div key={i} className="band">
                                <span>{b.label}</span>
                                <span className="bar" style={{ width: `${Math.max(0, b.p) * 120}px` }} />
                                <span>{(b.p * 100).toFixed(0)}%</span>
                              </div>
                            ))}
                          </div>
                          <div>
                            <div className="marg-team">{meta.away}</div>
                            {marginals.away.map((b, i) => (
                              <div key={i} className="band">
                                <span>{b.label}</span>
                                <span className="bar" style={{ width: `${Math.max(0, b.p) * 120}px` }} />
                                <span>{(b.p * 100).toFixed(0)}%</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )
                    )}
                  </>
                )}
              </div>
            </>
          )}
        </section>

        <section className="panel">
          <h2>Risk tape</h2>
          <RiskTape items={engine.tape} onAccept={acceptHedge} />
        </section>
      </div>
    </div>
  );
}

const shortSel = (s: HedgeSuggestion): string => {
  const sel = s.quote.selection;
  const name =
    sel.market === "1X2"
      ? sel.side
      : sel.market === "OU"
        ? `${sel.side} ${sel.line}`
        : `${sel.side} ${sel.line! > 0 ? "+" : ""}${sel.line} AH`;
  return `${name} $${s.stake.toFixed(0)}`;
};

const money = (v?: number) =>
  v === undefined || v === null ? "—" : v < 0 ? `−$${Math.abs(v).toFixed(0)}` : `+$${v.toFixed(0)}`;
const cls = (v?: number) => (v === undefined || v === null ? "" : v >= 0 ? "pos" : "neg");
