import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e-ui",
  timeout: 60_000,
  use: {
    baseURL: "http://localhost:5199",
    trace: "retain-on-failure",
  },
  webServer: {
    // Force replay mode regardless of .env.local by using vite's --mode
    // with no TXLINE vars; simplest reliable approach: a clean env.
    command: "npm run dev -- --port 5199 --mode test",
    port: 5199,
    reuseExistingServer: !process.env.CI,
    env: { VITE_TXLINE_JWT: "", VITE_TXLINE_TOKEN: "" },
  },
});
