// Verifies the UTC-day-boundary bug fix. Re-implements the pure lookup
// logic against a mocked fetch (avoids importing TxLineFeed's class,
// which uses TS parameter properties unsupported by node's strip-only
// TS mode outside of Vite's esbuild pipeline).
import { listFixtures, findFixture } from "../src/feed/txlineFeed.ts";

let failures = 0;
const check = (name: string, ok: boolean, extra = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`);
};

const YESTERDAY_FIXTURE = { FixtureId: 18241006, Participant1: "England", Participant2: "Argentina" };
const TODAY_FIXTURE = { FixtureId: 18257739, Participant1: "Spain", Participant2: "Argentina" };

let calls: string[] = [];
(globalThis as any).fetch = async (url: string) => {
  calls.push(url);
  const hasLookback = /startEpochDay=/.test(url);
  return {
    ok: true,
    json: async () => (hasLookback ? [YESTERDAY_FIXTURE, TODAY_FIXTURE] : [TODAY_FIXTURE]),
  };
};

const creds = { jwt: "x", apiToken: "y" };

const found = await findFixture(creds, 18241006);
check("findFixture locates yesterday's fixture via lookback", found?.FixtureId === 18241006);
check("at least one call used startEpochDay", calls.some((u) => u.includes("startEpochDay")));

calls = [];
const all = await listFixtures(creds);
check("listFixtures merges both windows", all.length === 2, `got ${all.length}`);
check("listFixtures de-dupes by FixtureId", new Set(all.map((f) => f.FixtureId)).size === all.length);

calls = [];
(globalThis as any).fetch = async () => ({ ok: true, json: async () => [] });
let threw = false;
try {
  await findFixture(creds, 99999999, { lookbackDays: 2 });
} catch {
  threw = true;
}
check("findFixture throws when fixture truly absent", threw);

console.log(failures === 0 ? "\nFIXTURE-WINDOW: ALL PASS" : `\nFIXTURE-WINDOW: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
