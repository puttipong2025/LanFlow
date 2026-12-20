import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { GROUP_LABELS } from "../src/lib/history-retention-groups";

test("every preview group has a matching label in the retention settings", () => {
  const container = process.env.LANFLOW_DATABASE_TEST_CONTAINER ?? "supabase_db_webapp";
  if (!/^supabase_db_[a-z0-9_-]+$/.test(container)) throw new Error("Expected a local Supabase container");
  const keys = execFileSync("docker", [
    "exec", container, "psql", "-U", "postgres", "-d", "postgres", "-XAtq", "-v", "ON_ERROR_STOP=1",
    "-c", "select group_key from private.history_retention_preview_rows(15)",
  ], { encoding: "utf8", windowsHide: true }).trim().split(/\r?\n/);
  expect(keys.sort()).toEqual(Object.keys(GROUP_LABELS).sort());
});
