import { defineConfig, devices } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

process.env.LANFLOW_PURCHASE_TEST = "1";
const status = JSON.parse(readFileSync(join(tmpdir(), "lanflow-purchase-product-integration", "status.json"), "utf8"));
if (status.API_URL !== "http://127.0.0.1:55631") throw new Error("Purchase payment tests require the disposable purchase stack");
const target = { url: status.API_URL, anonKey: status.ANON_KEY, serviceKey: status.SERVICE_ROLE_KEY };
const pwa = process.env.PURCHASE_PAYMENT_PWA === "1";
export default defineConfig({
  testDir: "./tests", testMatch: ["**/currency-browser.spec.ts"],
  workers: 1, retries: 0, reporter: "list", timeout: 180_000,
  use: { ...devices["Desktop Chrome"], baseURL: "http://127.0.0.1:3007", actionTimeout: 15000, screenshot: "only-on-failure", trace: "retain-on-failure", serviceWorkers: "block" },
  webServer: {
    command: pwa ? "node node_modules/next/dist/bin/next build && node scripts/write-offline-assets.mjs && node node_modules/next/dist/bin/next start -p 3007"
      : "node node_modules/next/dist/bin/next dev -p 3007", url: "http://127.0.0.1:3007/login",
    reuseExistingServer: false, timeout: 240000, gracefulShutdown: { signal: "SIGINT", timeout: 5000 },
    env: { NEXT_PUBLIC_SUPABASE_URL: target.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: target.anonKey,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: target.anonKey, SUPABASE_SERVICE_ROLE_KEY: target.serviceKey },
  },
});
