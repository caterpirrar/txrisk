import type { HedgeSuggestion, TapeItem } from "../core/types.ts";

const KIND_LABEL: Record<TapeItem["type"], string> = {
  GOAL: "MATCH EVENT",
  MATCH_EVENT: "MATCH EVENT",
  REPRICE: "REPRICE",
  SHARP_MOVE: "SHARP MOVE — NO MATCH EVENT",
  HEDGE_SUGGESTION: "HEDGE SUGGESTION",
  INFO: "INFO",
};

export function RiskTape({
  items,
  onAccept,
}: {
  items: TapeItem[];
  onAccept: (s: HedgeSuggestion, itemId: string) => void;
}) {
  if (items.length === 0)
    return <div className="empty">Tape is quiet. Events land here as the match moves.</div>;
  return (
    <div className="tape">
      {items.map((it) => (
        <div key={it.id} className={`tape-item ${it.type}`}>
          <span className="kind">{KIND_LABEL[it.type]}</span>
          <div className="hl">{it.headline}</div>
          {it.detail && <div className="dt">{it.detail}</div>}
          {it.worstBefore !== undefined &&
            it.worstAfter !== undefined &&
            Math.abs(it.worstBefore - it.worstAfter) > 0.5 && (
              <div className="delta">
                worst case {money(it.worstBefore)} →{" "}
                <span className={it.worstAfter >= it.worstBefore ? "pos" : "neg"}>
                  {money(it.worstAfter)}
                </span>
              </div>
            )}
          {it.suggestion && !it.accepted && (
            <button className="accept" onClick={() => onAccept(it.suggestion!, it.id)}>
              Add hedge to book
            </button>
          )}
          {it.suggestion && it.accepted && (
            <div className="accepted-note">✓ added to book</div>
          )}
          {it.proof && (
            <a
              className="proof"
              href={it.proof.url ?? "#"}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => !it.proof!.url && e.preventDefault()}
            >
              proof {short(it.proof.sig)}
              {it.proof.simulated ? " · simulated replay" : " · verified on-chain"}
            </a>
          )}
        </div>
      ))}
    </div>
  );
}

const short = (s: string) => (s.length > 12 ? `${s.slice(0, 6)}…${s.slice(-4)}` : s);
const money = (v: number) =>
  v < 0 ? `−$${Math.abs(v).toFixed(0)}` : `+$${v.toFixed(0)}`;
