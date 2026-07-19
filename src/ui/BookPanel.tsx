import { useEffect, useState } from "react";
import type { Bet, Quote, Selection } from "../core/types.ts";

type Side = Selection["side"];

function findQuote(quotes: Quote[], market: Selection["market"], side: Side, line?: number): Quote | undefined {
  return quotes.find(
    (q) =>
      q.selection.market === market &&
      q.selection.side === side &&
      (market === "1X2" ? true : q.selection.line === line),
  );
}

export function BookPanel({
  bets,
  quotes,
  onAdd,
  onRemove,
}: {
  bets: Bet[];
  /** current StablePrice surface — used to auto-fill odds and mark bets */
  quotes: Quote[];
  onAdd: (b: Omit<Bet, "id">) => void;
  onRemove: (id: string) => void;
}) {
  const [market, setMarket] = useState<Selection["market"]>("1X2");
  const [side, setSide] = useState<Side>("HOME");
  const [line, setLine] = useState("2.5");
  const [odds, setOdds] = useState("2.10");
  const [stake, setStake] = useState("100");
  const [touched, setTouched] = useState(false); // user has typed odds manually

  const sides: Side[] =
    market === "1X2" ? ["HOME", "DRAW", "AWAY"] : market === "OU" ? ["OVER", "UNDER"] : ["HOME", "AWAY"];

  const lineNum = market === "1X2" ? undefined : parseFloat(line);
  const marketQuote = findQuote(quotes, market, side, lineNum);

  // Auto-fill odds from the live StablePrice whenever the selection
  // changes and the user hasn't manually overridden it.
  useEffect(() => {
    if (!touched && marketQuote) setOdds(marketQuote.odds.toFixed(2));
  }, [market, side, line, marketQuote?.odds, touched]);

  const submit = () => {
    const o = parseFloat(odds);
    const s = parseFloat(stake);
    if (!(o > 1) || !(s > 0)) return;
    const sel: Selection = { market, side };
    if (market !== "1X2") sel.line = parseFloat(line);
    onAdd({ selection: sel, odds: o, stake: s });
    setTouched(false);
  };

  return (
    <>
      <h2>Your book</h2>
      {bets.length === 0 && <div className="empty">No positions yet. Add your first leg below.</div>}
      {bets.map((b) => {
        const mkt = findQuote(quotes, b.selection.market, b.selection.side, b.selection.line);
        const drift = mkt ? mkt.odds - b.odds : 0;
        return (
          <div key={b.id} className={`bet-row${b.isHedge ? " hedge" : ""}`}>
            <span>
              {b.isHedge && <span className="tag">HEDGE </span>}
              {label(b.selection)} @ {b.odds.toFixed(2)} · ${b.stake.toFixed(0)}
              {mkt && Math.abs(drift) > 0.005 && (
                <span className={`mark ${drift > 0 ? "pos" : "neg"}`}>
                  {" "}mkt {mkt.odds.toFixed(2)}
                </span>
              )}
            </span>
            <button className="x" onClick={() => onRemove(b.id)} aria-label="Remove bet">
              ✕
            </button>
          </div>
        );
      })}
      <div className="entry">
        <div className="full">
          <label>Market</label>
          <select
            value={market}
            onChange={(e) => {
              const m = e.target.value as Selection["market"];
              setMarket(m);
              setSide(m === "OU" ? "OVER" : "HOME");
              setLine(m === "AH" ? "-0.5" : "2.5");
              setTouched(false);
            }}
          >
            <option value="1X2">Match odds (1X2)</option>
            <option value="OU">Over / Under</option>
            <option value="AH">Asian handicap</option>
          </select>
        </div>
        <div>
          <label>Selection</label>
          <select
            value={side}
            onChange={(e) => {
              setSide(e.target.value as Side);
              setTouched(false);
            }}
          >
            {sides.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
        {market !== "1X2" ? (
          <div>
            <label>{market === "OU" ? "Goals line" : "Handicap (home)"}</label>
            <input
              value={line}
              onChange={(e) => {
                setLine(e.target.value);
                setTouched(false);
              }}
              inputMode="decimal"
            />
          </div>
        ) : (
          <div />
        )}
        <div>
          <label>
            Your fill odds
            {marketQuote && <span className="mkthint"> · mkt {marketQuote.odds.toFixed(2)}</span>}
          </label>
          <input
            value={odds}
            onChange={(e) => {
              setOdds(e.target.value);
              setTouched(true);
            }}
            inputMode="decimal"
          />
        </div>
        <div>
          <label>Stake ($)</label>
          <input value={stake} onChange={(e) => setStake(e.target.value)} inputMode="decimal" />
        </div>
        <button className="primary" onClick={submit}>
          Add position
        </button>
      </div>
    </>
  );
}

function label(sel: Selection): string {
  if (sel.market === "1X2") return sel.side;
  if (sel.market === "OU") return `${sel.side} ${sel.line}`;
  return `${sel.side} ${sel.line! > 0 ? "+" : ""}${sel.line} AH`;
}
