import { defineConfig } from "@playwright/test";
export default defineConfig({ testDir: "./tests", testMatch: "branch-settings-groups-database.spec.ts", workers: 1, reporter: "list" });
