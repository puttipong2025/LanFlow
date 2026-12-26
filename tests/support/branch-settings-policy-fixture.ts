import { readFileSync } from "node:fs";

// Schema-only clones include the location initializer, but no singleton rows.
// Use the actual migration policy before inserting unrelated business fixtures.
export function seedBranchSettingsPolicy(query: (statement: string) => string) {
  if (!query("select to_regclass('public.branch_settings_defaults')")) return;
  const statement = readFileSync("supabase/migrations/20261225030000_shared_ungrouped_branch_settings.sql", "utf8")
    .match(/insert into public\.branch_settings_defaults[\s\S]*?;/)?.[0];
  if (!statement) throw Error("Shared branch policy seed missing from migration");
  query(statement.replace(/;$/, " on conflict (singleton) do nothing;"));
}
