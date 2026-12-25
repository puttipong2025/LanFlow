import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

export function ensureBranchSettingsDatabase(container: string, database: string, shared = true) {
  if (!/^supabase_db_[a-z0-9_-]+$/.test(container) || !/^lanflow_branch_groups_[a-z0-9_]+$/.test(database)) throw Error("Disposable database required");
  const query = (db: string, statement: string) => execFileSync("docker", ["exec", container, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", "supabase_admin", "-d", db, "-c", statement], { encoding: "utf8", windowsHide: true }).trim();
  if (!query("postgres", `select 1 from pg_database where datname='${database}'`)) {
    query("postgres", `create database ${database} owner postgres`);
    query(database, 'create schema if not exists extensions; create extension if not exists pgcrypto with schema extensions; create extension if not exists "uuid-ossp" with schema extensions; create extension if not exists btree_gist with schema extensions; create extension if not exists moddatetime with schema extensions;');
    const schema = execFileSync("docker", ["exec", container, "pg_dump", "--schema-only", "-n", "public", "-n", "private", "-n", "auth", "-U", "supabase_admin", "-d", "postgres"], { encoding: "utf8", maxBuffer: 40e6, windowsHide: true })
      .replace(/^CREATE SCHEMA ([^;]+);/gm, "CREATE SCHEMA IF NOT EXISTS $1;");
    const restored = spawnSync("docker", ["exec", "-i", container, "psql", "-Xq", "-1", "-v", "ON_ERROR_STOP=1", "-U", "supabase_admin", "-d", database], { input: schema, maxBuffer: 5e6, windowsHide: true });
    if (restored.status) throw Error(`Schema clone failed: ${restored.stderr}`);
  }
  if (!query(database, "select to_regclass('public.branch_settings_groups')")) {
    const migrated = spawnSync("docker", ["exec", "-i", container, "psql", "-Xq", "-1", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", database], { input: readFileSync("supabase/migrations/20261225010000_branch_settings_groups.sql"), windowsHide: true });
    if (migrated.status) throw Error(`Group migration failed: ${migrated.stderr}`);
  }
  // A reused disposable database refreshes the current functions without
  // replaying the one-time reset of existing ungrouped branches.
  const sharedSource = readFileSync("supabase/migrations/20261225030000_shared_ungrouped_branch_settings.sql", "utf8");
  const hasDefaults = !!query(database, "select to_regclass('public.branch_settings_defaults')");
  if (hasDefaults && !shared) {
    if (!/^lanflow_branch_groups_upgrade_[a-f0-9]{32}$/.test(database)) throw Error("Only a random upgrade fixture may restore the previous schema");
    query(database, `drop function if exists private.initialize_branch_settings() cascade;
      drop function if exists private.project_branch_settings(uuid[],jsonb,uuid);
      drop function if exists private.branch_settings_receipt(jsonb);
      drop table public.branch_settings_defaults;
      alter table public.branch_settings_groups drop constraint if exists branch_settings_group_reserved_id;
      alter trigger zz_guard_branch_settings_projection on public.locations rename to guard_branch_settings_projection;`);
  }
  if (hasDefaults && shared) {
    if (query(database, "select 1 from pg_trigger where tgrelid='public.locations'::regclass and tgname='guard_branch_settings_projection'")) {
      query(database, "alter trigger guard_branch_settings_projection on public.locations rename to zz_guard_branch_settings_projection");
    }
    const definitions = sharedSource.match(/create (?:or replace )?function [\s\S]*?\$\$;/g) ?? [];
    const refresh = spawnSync("docker", ["exec", "-i", container, "psql", "-Xq", "-1", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", database], {
      input: definitions.map(f => f.replace(/^create function/, "create or replace function")).join("\n") + "\n"
        + sharedSource.match(/insert into public\.branch_settings_defaults[\s\S]*?;/)![0].replace(/;$/, " on conflict do nothing;"), windowsHide: true,
    });
    if (refresh.status) throw Error(`Shared function refresh failed: ${refresh.stderr}`);
    return;
  }
  const source = readFileSync("supabase/migrations/20261225010000_branch_settings_groups.sql", "utf8");
  const functions = source.match(/create function (?:private\.(?:guard_branch_settings_projection|assert_branch_settings_ungrouped)|public\.(?:save_branch_settings_group|get_branch_settings_group_command|get_branch_settings_groups))\([\s\S]*?end \$\$;/g) ?? [];
  const trigger = source.match(/create trigger guard_branch_settings_projection[\s\S]*?execute function private\.guard_branch_settings_projection\(\);/)?.[0];
  if (functions.length !== 5 || !trigger) throw Error("Group test schema refresh incomplete");
  const refreshed = spawnSync("docker", ["exec", "-i", container, "psql", "-Xq", "-1", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", database], {
    input: functions.map(f => f.replace("create function", "create or replace function")).join("\n") + "\n" + source.match(/do \$\$[\s\S]*?end \$\$;/)![0] + "\ndrop trigger guard_branch_settings_projection on public.locations;\n" + trigger + "\n" + source.slice(source.indexOf("revoke all on function private.branch_settings_values")), windowsHide: true,
  });
  if (refreshed.status) throw Error(`Group test function refresh failed: ${refreshed.stderr}`);
  const cleanup = spawnSync("docker", ["exec", "-i", container, "psql", "-Xq", "-1", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", database], {
    input: readFileSync("supabase/migrations/20261225020000_branch_settings_unused_declaration.sql"), windowsHide: true,
  });
  if (cleanup.status) throw Error(`Group declaration cleanup failed: ${cleanup.stderr}`);
  if (!shared) return;
  const migrated = spawnSync("docker", ["exec", "-i", container, "psql", "-Xq", "-1", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", database], { input: sharedSource, windowsHide: true });
  if (migrated.status) throw Error(`Shared policy migration failed: ${migrated.stderr}`);
}
