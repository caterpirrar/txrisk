// ── TxLINE live feed: snapshot then SSE stream ─────────────────────
// Credentials: for local dev, pass jwt + apiToken (from .env.local).
// For deployment, set VITE_TXLINE_PROXY to an Edge Function that adds
// the auth headers server-side — NEVER ship the API token to browsers
// in production.

import type { Feed } from "./feed.ts";
import type { FeedEvent } from "../core/types.ts";
import type { Fixture, LiveOddsRow, LiveScoreRow } from "./txlineTypes.ts";
import {
  snapshotToOddsTick,
  streamRowToOddsTick,
  scoreRowToEvent,
} from "./txlineAdapter.ts";

const HOST = "https://txline-dev.txodds.com";
const POLL_MS = 20_000; // fallback polling cadence if SSE fails

export interface TxLineCreds {
  jwt: string;
  apiToken: string;
}

const MS_PER_DAY = 86_400_000;
const todayEpochDay = () => Math.floor(Date.now() / MS_PER_DAY);

async function fetchFixturesForDay(
  creds: TxLineCreds,
  startEpochDay?: number,
): Promise<Fixture[]> {
  const proxy = (import.meta as { env?: Record<string, string> }).env?.VITE_TXLINE_PROXY;
  const base = proxy ? proxy : HOST;
  const qs = startEpochDay !== undefined ? `?startEpochDay=${startEpochDay}` : "";
  const url = `${base}/api/fixtures/snapshot${qs}`;
  const headers: Record<string, string> = proxy
    ? {}
    : { Authorization: `Bearer ${creds.jwt}`, "X-Api-Token": creds.apiToken };
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`fixtures: ${res.status}`);
  return res.json();
}

/**
 * List available fixtures for the picker. The endpoint's default window
 * is "today (UTC) + next 30 days" — a fixture that started yesterday in
 * UTC (e.g. an evening ET kickoff) silently drops out at UTC midnight.
 * We look back a few days by default so recently-finished matches stay
 * discoverable, and merge with today's default window to avoid missing
 * anything just-announced.
 */
export async function listFixtures(
  creds: TxLineCreds,
  { lookbackDays = 3 }: { lookbackDays?: number } = {},
): Promise<Fixture[]> {
  const [recent, defaultWindow] = await Promise.all([
    fetchFixturesForDay(creds, todayEpochDay() - lookbackDays),
    fetchFixturesForDay(creds),
  ]);
  const byId = new Map<number, Fixture>();
  for (const f of [...recent, ...defaultWindow]) byId.set(f.FixtureId, f);
  return [...byId.values()];
}

/** Fetch a single fixture by ID, searching back if it's dropped out of
 *  the default window (see listFixtures for why). Throws if not found
 *  within the lookback range. */
export async function findFixture(
  creds: TxLineCreds,
  fixtureId: number,
  { lookbackDays = 5 }: { lookbackDays?: number } = {},
): Promise<Fixture> {
  for (let back = 0; back <= lookbackDays; back++) {
    const day = back === 0 ? undefined : todayEpochDay() - back;
    const fixtures = await fetchFixturesForDay(creds, day);
    const found = fixtures.find((f) => f.FixtureId === fixtureId);
    if (found) return found;
  }
  throw new Error(`fixture ${fixtureId} not found within ${lookbackDays} days of lookback`);
}

export class TxLineFeed implements Feed {
  private cb: ((ev: FeedEvent) => void) | null = null;
  private fixture: Fixture | null = null;
  private stopped = false;
  private sources: EventSource[] = [];
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  private fixtureId: number;
  private creds: TxLineCreds;

  constructor(fixtureId: number, creds: TxLineCreds) {
    this.fixtureId = fixtureId;
    this.creds = creds;
  }

  onEvent(cb: (ev: FeedEvent) => void) {
    this.cb = cb;
  }

  async start() {
    this.stopped = false;
    this.fixture = await findFixture(this.creds, this.fixtureId);

    await this.refreshFromSnapshots();
    if (this.stopped) return;

    this.openStreams();
    // Snapshot polling as belt-and-braces: pre-match the stream may be
    // silent; polling keeps the surface fresh either way.
    this.pollTimer = setInterval(() => {
      this.refreshFromSnapshots().catch(() => {});
    }, POLL_MS);
  }

  stop() {
    this.stopped = true;
    for (const es of this.sources) es.close();
    this.sources = [];
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  private async refreshFromSnapshots() {
    if (!this.fixture) return;
    const odds = await this.get<LiveOddsRow[]>(`/api/odds/snapshot/${this.fixtureId}`);
    const tick = snapshotToOddsTick(odds, this.fixture);
    if (tick) this.cb?.(tick);
    try {
      const scores = await this.get<LiveScoreRow[]>(`/api/scores/snapshot/${this.fixtureId}`);
      // sort by Seq so state advances in order
      for (const s of [...scores].sort((a, b) => a.Seq - b.Seq)) {
        const ev = scoreRowToEvent(s, this.fixture);
        if (ev) this.cb?.(ev);
      }
    } catch {
      /* pre-match scores may 404/empty; harmless */
    }
  }

  private openStreams() {
    if (!this.fixture) return;
    const proxy = (import.meta as { env?: Record<string, string> }).env?.VITE_TXLINE_PROXY;
    const base = proxy || HOST;
    // EventSource cannot set headers; without a proxy we pass creds in
    // the query (acceptable for a local demo ONLY).
    const q = proxy
      ? `?fixtureId=${this.fixtureId}`
      : `?fixtureId=${this.fixtureId}&jwt=${encodeURIComponent(this.creds.jwt)}&token=${encodeURIComponent(this.creds.apiToken)}`;

    const make = (path: string, onRow: (raw: string) => void) => {
      try {
        const es = new EventSource(`${base}${path}${q}`);
        es.onmessage = (e) => onRow(e.data);
        es.onerror = () => {
          /* EventSource auto-reconnects; polling covers gaps */
        };
        this.sources.push(es);
      } catch (err) {
        console.warn(`[TxLine] SSE unavailable for ${path}; relying on polling`, err);
      }
    };

    make("/api/odds/stream", (raw) => {
      try {
        const row: LiveOddsRow = JSON.parse(raw);
        if (row.FixtureId !== this.fixtureId || !this.fixture) return;
        const ev = streamRowToOddsTick(row, this.fixture);
        if (ev) this.cb?.(ev);
      } catch {
        /* ignore malformed rows */
      }
    });

    make("/api/scores/stream", (raw) => {
      try {
        const row: LiveScoreRow = JSON.parse(raw);
        if (row.FixtureId !== this.fixtureId || !this.fixture) return;
        const ev = scoreRowToEvent(row, this.fixture);
        if (ev) this.cb?.(ev);
      } catch {
        /* ignore malformed rows */
      }
    });
  }

  private async get<T>(path: string): Promise<T> {
    const proxy = (import.meta as { env?: Record<string, string> }).env?.VITE_TXLINE_PROXY;
    const url = proxy ? `${proxy}${path}` : `${HOST}${path}`;
    const headers: Record<string, string> = proxy
      ? {}
      : { Authorization: `Bearer ${this.creds.jwt}`, "X-Api-Token": this.creds.apiToken };
    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
    return res.json() as Promise<T>;
  }
}
