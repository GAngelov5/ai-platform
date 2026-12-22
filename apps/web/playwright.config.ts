import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests of the web app against a real API: `pnpm --filter @platform/web e2e`.
 * The API runs on in-memory PostgreSQL with local fakes of the notetaker and the transcriber
 * (apps/api/test/e2e-server.ts), so nothing else needs to be installed or running.
 * Every test is recorded (video, screenshots, slowed down) so a person can follow it.
 */
const API_PORT = Number(process.env.E2E_API_PORT ?? 4731);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3731);
const WEB = `http://localhost:${WEB_PORT}`;
const OUT = "../../.harness/playwright";

export default defineConfig({
  testDir: "e2e",
  outputDir: `${OUT}/test-results`,
  reporter: [["list"], ["html", { outputFolder: `${OUT}/report`, open: "never" }]],
  // The tests share one API (one in-memory database), so they run one at a time.
  workers: 1,
  fullyParallel: false,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  use: {
    baseURL: WEB,
    locale: "en-US",
    viewport: { width: 1440, height: 900 },
    video: { mode: "on", size: { width: 1440, height: 900 } },
    screenshot: "on",
    trace: "retain-on-failure",
    launchOptions: { slowMo: 600 },
    actionTimeout: 20_000,
    navigationTimeout: 60_000,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
  webServer: [
    {
      command: "pnpm --filter @platform/api run e2e:server",
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      env: { E2E_API_PORT: String(API_PORT), E2E_WEB_ORIGIN: WEB },
      timeout: 180_000,
      reuseExistingServer: false,
      stdout: "pipe",
    },
    {
      command: `pnpm exec next dev --port ${WEB_PORT}`,
      url: `${WEB}/meetings`,
      env: { API_INTERNAL_URL: `http://127.0.0.1:${API_PORT}` },
      timeout: 180_000,
      reuseExistingServer: false,
    },
  ],
});
