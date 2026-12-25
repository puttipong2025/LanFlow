import { defineConfig, devices } from "@playwright/test";
export default defineConfig({ testDir: "./tests", testMatch: "branch-settings-groups-browser.spec.ts", workers: 1, reporter: "list",
  use: { ...devices["Desktop Chrome"], baseURL: "http://127.0.0.1:3365", screenshot: "only-on-failure" },
  webServer: { command: "node scripts/serve-branch-settings-test.mjs", url: "http://127.0.0.1:3365", timeout: 120000, reuseExistingServer: false } });
