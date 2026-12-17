import "server-only";
import postgres from "postgres";
import type { SupabaseClient } from "@supabase/supabase-js";

let connection: ReturnType<typeof postgres> | undefined;
let activeAttempt: Promise<boolean> | undefined;
let following = 0;

function queueConnection() {
  const raw = process.env.RUBBER_QUEUE_DATABASE_URL;
  if (!raw) return undefined;
  const database = new URL(raw);
  const api = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
  const local = ["127.0.0.1", "localhost"].includes(api.hostname);
  if (!["postgres:", "postgresql:"].includes(database.protocol)) return undefined;
  if (local) {
    const port = api.port === "57461" ? "57462" : api.port === "55421" ? "55422" : undefined;
    if (!port || !["127.0.0.1", "localhost"].includes(database.hostname) || database.port !== port) return undefined;
  } else {
    const project = api.hostname.split(".")[0];
    if (!api.hostname.endsWith(".supabase.co") || !(database.hostname === `db.${project}.supabase.co`
      || (database.hostname.endsWith(".pooler.supabase.com") && decodeURIComponent(database.username).endsWith(`.${project}`)))) return undefined;
  }
  connection ??= postgres(raw, { max: 1, prepare: false, fetch_types: false, connect_timeout: 2, idle_timeout: 5,
    ssl: local ? false : { rejectUnauthorized: true, ca: process.env.RUBBER_QUEUE_DATABASE_CA },
    connection: { application_name: "lanflow-rubber-immediate" }, onnotice: () => {} });
  return connection;
}

/** Admission has already committed. Failure leaves that durable command for cron. */
export async function processRubberQueueImmediately(locationId: string): Promise<boolean> {
  if (activeAttempt) {
    if (following >= 3) return false;
    following++;
    try { while (activeAttempt) await activeAttempt; } finally { following--; }
  }
  const attempt = runRubberQueueAttempt(locationId);
  activeAttempt = attempt;
  try { return await attempt; }
  finally { if (activeAttempt === attempt) activeAttempt = undefined; }
}

async function runRubberQueueAttempt(locationId: string): Promise<boolean> {
  try {
    const sql = queueConnection();
    if (!sql) return false;
    return await sql.begin(async tx => {
      // Separate SQL statement: the timer is installed before the kernel starts.
      await tx.unsafe("select set_config('statement_timeout','2s',true),set_config('lock_timeout','250ms',true)");
      const rows = await tx.unsafe("select private.process_rubber_queue_batch(1,$1::uuid) as processed", [locationId]);
      return Number(rows[0]?.processed) > 0;
    });
  } catch {
    // Do not leak connection strings, SQL diagnostics or customer rows.
    return false;
  }
}

/** Use after a committed unlock. Each attempt retains its own deadline/commit. */
export async function drainRubberQueueAfterUnlock(locationId: string): Promise<void> {
  const deadline = Date.now() + 7_000;
  for (let n = 0; n < 20 && Date.now() < deadline; n++) {
    if (!await processRubberQueueImmediately(locationId)) break;
  }
}

export async function drainRubberQueueAfterCashSession(client: SupabaseClient, sessionId: string): Promise<void> {
  try {
    const { data, error } = await client.from("cash_count_sessions").select("location_id").eq("id", sessionId).maybeSingle();
    if (!error && data?.location_id) await drainRubberQueueAfterUnlock(data.location_id);
  } catch { /* Durable due dates and the recovery tick remain authoritative. */ }
}
