// ── The signature element: the collapsing payoff grid ──────────────
// P&L per final scoreline. Cells that become impossible (grid prob 0)
// turn to hatched ash the moment a goal lands. Cell opacity carries
// probability; colour carries P&L sign and magnitude.

import { RENDER_MAX, type RiskSummary, type ScorelineGrid } from "../core/types.ts";

const CELL = 64;
const GAP = 4;
const PAD = 44;

export type HeatMode = "pnl" | "prob";

export function Heatmap({
  risk,
  grid,
  home,
  away,
  mode = "pnl",
}: {
  risk: RiskSummary | null;
  grid: ScorelineGrid | null;
  home: string;
  away: string;
  /** pnl = your P&L per scoreline; prob = market-implied probability of each scoreline */
  mode?: HeatMode;
}) {
  if (!risk || !grid) return <div className="empty">Waiting for first odds tick…</div>;

  const n = RENDER_MAX + 1;
  const W = PAD + n * (CELL + GAP);
  const H = PAD + n * (CELL + GAP) + 8;

  // fold computation tail (6..10) into the render edge for display value
  const cellPnl = (h: number, a: number) => risk.pnl[h][a];
  const cellProb = (h: number, a: number) => {
    let p = grid[h][a];
    if (h === RENDER_MAX) for (let i = RENDER_MAX + 1; i < grid.length; i++) p += grid[i][a] ?? 0;
    if (a === RENDER_MAX) for (let j = RENDER_MAX + 1; j < grid.length; j++) p += grid[h][j] ?? 0;
    return p;
  };

  const maxAbs = Math.max(
    1,
    ...Array.from({ length: n }, (_, h) =>
      Array.from({ length: n }, (_, a) => Math.abs(cellPnl(h, a))),
    ).flat(),
  );

  return (
    <div className="heat">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Payoff by final scoreline">
        <defs>
          <pattern id="ash" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="#12161c" />
            <line x1="0" y1="0" x2="0" y2="6" stroke="#1d2530" strokeWidth="2" />
          </pattern>
        </defs>
        <text className="axis" x={PAD + (n * (CELL + GAP)) / 2} y={14} textAnchor="middle">
          {home} goals →
        </text>
        <text
          className="axis"
          x={12}
          y={PAD + (n * (CELL + GAP)) / 2}
          textAnchor="middle"
          transform={`rotate(-90 12 ${PAD + (n * (CELL + GAP)) / 2})`}
        >
          {away} goals →
        </text>
        {Array.from({ length: n }, (_, h) => (
          <text key={`xh${h}`} className="axis" x={PAD + h * (CELL + GAP) + CELL / 2} y={PAD - 8} textAnchor="middle">
            {h === RENDER_MAX ? `${h}+` : h}
          </text>
        ))}
        {Array.from({ length: n }, (_, a) => (
          <text
            key={`ya${a}`}
            className="axis"
            x={PAD - 10}
            y={PAD + a * (CELL + GAP) + CELL / 2 + 4}
            textAnchor="end"
          >
            {a === RENDER_MAX ? `${a}+` : a}
          </text>
        ))}
        {Array.from({ length: n }, (_, h) =>
          Array.from({ length: n }, (_, a) => {
            const v = cellPnl(h, a);
            const p = cellProb(h, a);
            const dead = p <= 1e-12;
            const x = PAD + h * (CELL + GAP);
            const y = PAD + a * (CELL + GAP);
            const mag = Math.min(1, Math.abs(v) / maxAbs);
            let fill: string;
            if (dead) fill = "url(#ash)";
            else if (mode === "prob") {
              const pAlpha = 0.12 + 0.88 * Math.min(1, p / 0.15); // 15%+ = full
              fill = `rgba(94,143,191,${pAlpha})`;
            } else {
              const alpha = 0.25 + 0.75 * mag;
              fill =
                v > 0.005
                  ? `rgba(70,163,117,${alpha})`
                  : v < -0.005
                    ? `rgba(194,85,78,${alpha})`
                    : "#1a222d";
            }
            const isWorst = mode === "pnl" && risk.worstCell.h === h && risk.worstCell.a === a && !dead;
            return (
              <g key={`c${h}-${a}`}>
                <rect
                  x={x}
                  y={y}
                  width={CELL}
                  height={CELL}
                  rx={3}
                  fill={fill}
                  stroke={isWorst ? "#e3a13c" : "#223040"}
                  strokeWidth={isWorst ? 2 : 0.5}
                />
                {!dead && (
                  <text
                    className="cell-val"
                    x={x + CELL / 2}
                    y={y + CELL / 2 + 4}
                    textAnchor="middle"
                    fill={
                      mode === "prob"
                        ? p > 0.09
                          ? "#0d1117"
                          : "#dee5ee"
                        : Math.abs(v) / maxAbs > 0.55
                          ? "#0d1117"
                          : "#dee5ee"
                    }
                  >
                    {mode === "prob" ? `${(p * 100).toFixed(p >= 0.095 ? 0 : 1)}%` : fmt(v)}
                  </text>
                )}
              </g>
            );
          }),
        )}
      </svg>
      <div className="legend">
        {mode === "pnl" ? (
          <>
            <i style={{ color: "var(--green)" }}>■ profit</i>
            <i style={{ color: "var(--red)" }}>■ loss</i>
            <i style={{ color: "var(--amber)" }}>□ worst case</i>
            <i style={{ color: "var(--faint)" }}>▨ impossible now</i>
            <i style={{ color: "var(--faint)" }}>opacity = |P&L|</i>
          </>
        ) : (
          <>
            <i style={{ color: "var(--steel)" }}>■ P(final scoreline)</i>
            <i style={{ color: "var(--faint)" }}>▨ impossible now</i>
            <i style={{ color: "var(--faint)" }}>from devigged StablePrice</i>
          </>
        )}
      </div>
    </div>
  );
}

function fmt(v: number): string {
  const a = Math.abs(v);
  const s = a >= 1000 ? `${(a / 1000).toFixed(1)}k` : a.toFixed(0);
  return v < -0.005 ? `−${s}` : v > 0.005 ? `+${s}` : "0";
}
