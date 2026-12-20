import { defineConfig, devices } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const settings = JSON.parse(readFileSync(join(tmpdir(), "lanflow-kip-browser-status.json"), "utf8"));
if (settings.API_URL !== "http://127.0.0.1:57461") throw new Error("Kip browser requires the disposable queue stack");
const race = process.env.KIP_CASH_RACE === "1";
export default defineConfig({
  testDir: "./tests", testMatch: race ? "purchase-kip-concurrency.spec.ts" : process.env.KIP_ROUTE_AUDIT === "1"
    ? ["middleware-auth-routing.spec.ts", "route-auth-boundary.spec.ts"] : "purchase-kip-browser.spec.ts", workers: 1, timeout: 180000, reporter: "list",
  use: { ...devices["Desktop Chrome"], baseURL: "http://127.0.0.1:3307", serviceWorkers: "block", screenshot: "only-on-failure", trace: "retain-on-failure" },
  webServer: race ? undefined : { command: "node node_modules/next/dist/bin/next dev -p 3307", url: "http://127.0.0.1:3307/login", reuseExistingServer: false, timeout: 180000,
    env: { NEXT_PUBLIC_SUPABASE_URL: settings.API_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY: settings.ANON_KEY,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: settings.ANON_KEY, SUPABASE_SERVICE_ROLE_KEY: settings.SERVICE_ROLE_KEY } },
});
