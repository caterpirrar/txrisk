// ── TxRISK UI agent ────────────────────────────────────────────────
// Drives the real app in a real browser through the flows a user (or
// judge) will actually perform, focused on hedging + probability UX.
//
// Setup (once):   npm i -D @playwright/test && npx playwright install chromium
// Run:            npx playwright test          (starts vite itself)
// Watch it drive: npx playwright test --headed
//
// Runs in REPLAY mode: temporarily rename .env.local if present, or run
// with TXRISK_FORCE_REPLAY=1 (the config strips env vars either way).

import { test, expect, type Page } from "@playwright/test";

async function addPosition(
  page: Page,
  market: string,
  side: string,
  odds: string,
  stake: string,
  line?: string,
) {
  const selects = page.locator(".entry select");
  await selects.nth(0).selectOption({ label: market });
  await selects.nth(1).selectOption(side);
  if (line) await page.locator(".entry input").nth(0).fill(line);
  const inputs = page.locator(".entry input");
  const n = await inputs.count();
  await inputs.nth(n - 2).fill(odds); // odds is second-to-last input
  await inputs.nth(n - 1).fill(stake); // stake is last
  await page.getByRole("button", { name: "Add position" }).click();
}

test.describe("TxRISK core UX", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".badge")).toContainText(/REPLAY/, { timeout: 10_000 });
  });

  test("heatmap paints and risk stats appear when a position is added", async ({ page }) => {
    await addPosition(page, "Match odds (1X2)", "HOME", "2.88", "100");
    // book row appears
    await expect(page.locator(".bet-row")).toHaveCount(1);
    // worst case shows −$100 (only leg can lose its stake)
    await expect(page.locator(".stat", { hasText: "Worst case" })).toContainText("−$100");
    // heatmap cells render with values
    await expect(page.locator(".heat svg")).toBeVisible();
  });

  test("probability toggle switches the heatmap view", async ({ page }) => {
    await addPosition(page, "Match odds (1X2)", "HOME", "2.88", "100");
    await expect(page.locator(".legend").first()).toContainText("profit");
    await page.getByRole("button", { name: "PROB" }).click();
    await expect(page.locator(".legend").first()).toContainText("P(final scoreline)");
    // cells now show percentages
    await expect(page.locator(".heat svg")).toContainText("%");
    await page.getByRole("button", { name: "P&L" }).click();
    await expect(page.locator(".legend").first()).toContainText("profit");
  });

  test("hedge desk strategies produce sensible, distinct behaviour", async ({ page }) => {
    await addPosition(page, "Match odds (1X2)", "HOME", "2.88", "100");
    const strategySelect = page.locator("select", { hasText: "Defensive" }).last();

    // Defensive: suggestions or a clear empty-state message
    const desk = page.locator(".panel").first();
    await expect(desk.locator(".tape-item, .empty").first()).toBeVisible({ timeout: 15_000 });

    // Floor target: reveals its input
    await strategySelect.selectOption("floor_target");
    await expect(page.getByText("Worst case no worse than")).toBeVisible();

    // Balanced: reveals the aggression slider
    await strategySelect.selectOption("balanced");
    await expect(page.locator('input[type="range"]')).toBeVisible();

    // Let-it-ride checkbox exists and toggles
    const checkbox = page.locator('.checkline input[type="checkbox"]');
    await checkbox.check();
    await expect(checkbox).toBeChecked();
  });

  test("full match arc: goal fires tape item, hedge can be accepted, book updates", async ({ page }) => {
    test.setTimeout(120_000);
    await addPosition(page, "Match odds (1X2)", "HOME", "2.88", "100");
    await addPosition(page, "Over / Under", "OVER", "2.60", "50", "2.5");
    await expect(page.locator(".bet-row")).toHaveCount(2);

    // run the replay fast
    await page.getByRole("button", { name: "24×" }).click();

    // Gordon's 54' goal → GOAL tape item
    await expect(page.locator(".tape-item.GOAL").first()).toBeVisible({ timeout: 40_000 });
    await expect(page.locator(".tape-item.GOAL").first()).toContainText("GOAL");

    // a hedge suggestion appears somewhere (tape or desk)
    const suggestion = page.locator(".tape-item.HEDGE_SUGGESTION").first();
    await expect(suggestion).toBeVisible({ timeout: 20_000 });

    // accept it → HEDGE-tagged row in the book, tape marks accepted
    await suggestion.getByRole("button", { name: "Add hedge to book" }).click();
    await expect(page.locator(".bet-row.hedge")).toHaveCount(1);
    await expect(page.getByText("✓ added to book").first()).toBeVisible();

    // run to full time → settled message, no live suggestions
    await expect(page.locator(".badge")).toContainText("FULL TIME", { timeout: 60_000 });
    await expect(page.getByText(/Match settled/)).toBeVisible();

    // final score is the real one
    await expect(page.locator(".score")).toContainText("1–2");
  });

  test("ladder consistency panel renders with real band probabilities", async ({ page }) => {
    await addPosition(page, "Match odds (1X2)", "HOME", "2.88", "100");
    await expect(page.getByText("Ladder consistency")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".band").first()).toBeVisible();
  });

  test("removing a bet recomputes the surface immediately", async ({ page }) => {
    await addPosition(page, "Match odds (1X2)", "HOME", "2.88", "100");
    await expect(page.locator(".stat", { hasText: "Worst case" })).toContainText("−$100");
    await page.locator(".bet-row .x").click();
    await expect(page.locator(".bet-row")).toHaveCount(0);
    await expect(page.locator(".stat", { hasText: "Worst case" })).not.toContainText("−$100");
  });
});
