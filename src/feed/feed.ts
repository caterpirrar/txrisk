// ── Feed abstraction ───────────────────────────────────────────────
// One interface, two implementations:
//   • ReplayFeed  — plays the scripted mock (or any captured JSON)
//   • TxLineFeed  — the real SSE stream (see txlineAdapter.ts)
// The app subscribes to FeedEvents and never knows which one it has.

import type { FeedEvent } from "../core/types.ts";
import { SCRIPT } from "./mockMatch.ts";

export interface Feed {
  start(): void;
  stop(): void;
  onEvent(cb: (ev: FeedEvent) => void): void;
  /** replay only */
  setSpeed?(multiplier: number): void;
}

/** Plays the scripted match. 1 match-minute = (60_000 / speed) ms. */
export class ReplayFeed implements Feed {
  private cb: ((ev: FeedEvent) => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private idx = 0;
  private speed: number;
  private script = SCRIPT;

  constructor(speed = 60) {
    this.speed = speed; // 60 ⇒ 1 match-minute per real second
  }

  onEvent(cb: (ev: FeedEvent) => void) {
    this.cb = cb;
  }

  setSpeed(multiplier: number) {
    this.speed = multiplier;
  }

  start() {
    this.idx = 0;
    this.scheduleNext(0);
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private scheduleNext(prevMinute: number) {
    if (this.idx >= this.script.length) return;
    const { minute, ev } = this.script[this.idx];
    const deltaMinutes = Math.max(0, minute - prevMinute);
    const delayMs = (deltaMinutes * 60_000) / this.speed + (deltaMinutes === 0 ? 350 : 0);
    this.timer = setTimeout(() => {
      this.idx++;
      this.cb?.({ ...ev, ts: Date.now() } as FeedEvent);
      this.scheduleNext(minute);
    }, delayMs);
  }
}
