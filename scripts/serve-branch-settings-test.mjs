import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
mkdirSync("output/branch-settings-plan", { recursive: true });
function run(args) {
  const cmd = process.platform === "win32" ? "npx.cmd" : "npx";
  const result = spawnSync(cmd, ["--yes", "esbuild@0.25.12", ...args], { stdio: "inherit", windowsHide: true, shell: process.platform === "win32" });
  if (result.status) process.exit(result.status);
}
run(["tests/fixtures/branch-settings-browser.tsx", "--bundle", "--platform=browser", "--jsx=automatic", "--alias:@/lib/auth-fetch=./tests/support/branch-settings-browser-fetch.ts", "--outfile=output/branch-settings-plan/browser.js"]);
run(["tests/support/branch-settings-browser-server.ts", "--bundle", "--platform=node", "--packages=external", "--alias:@/lib/server/auth=./tests/support/branch-settings-browser-auth.ts", "--outfile=output/branch-settings-plan/server.cjs"]);
const css = spawnSync(process.execPath, ["node_modules/tailwindcss/lib/cli.js", "-c", "tailwind.config.ts", "-i", "src/app/globals.css", "-o", "output/branch-settings-plan/browser.css"], { stdio: "inherit", windowsHide: true });
if (css.status) process.exit(css.status);
await import("../output/branch-settings-plan/server.cjs");
