import { spawnSync } from "node:child_process";

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", shell: false, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run(process.execPath, [
  "node_modules/@playwright/test/cli.js",
  "test",
  "tests/rubber-bill-feed-api.spec.ts",
  "tests/reports/report-pagination-contract.spec.ts",
  "--reporter=line",
]);
