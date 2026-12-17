import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { assertSafeIntegrationTarget } from "./support/integration-target";
import { selectAppLocation, selectedAppLocationId } from "./helpers/select-app-location";

test("two authenticated connections receive only their product signal and read the committed receipt", async ({ browser, baseURL }) => {
  test.setTimeout(process.env.PURCHASE_QUEUE_IDLE_MEASURE === "1" ? 150_000 : 75_000);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  assertSafeIntegrationTarget(url);
  if (new URL(url).port !== "57461") throw new Error("Use queue disposable project");
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const clients = [0, 1, 2, 3].map(() => createClient(url, key, { auth: { persistSession: false } }));
  const branch = crypto.randomUUID(), other = crypto.randomUUID(), command = crypto.randomUUID();
  const observer = await browser.newContext({ baseURL, storageState: "playwright/.auth/super_admin.json",
    viewport: { width: 800, height: 1280 } });
  const page = await observer.newPage();
  let queueReads = 0;
  page.on("request", request => {
    const url = new URL(request.url());
    if (request.method() === "GET" && url.pathname === "/api/lanflow/rubber-bills/queue"
      && url.searchParams.get("locationId") === branch) queueReads++;
  });
  const execute = (sql: string) => execFileSync("docker", ["exec", "supabase_db_lanflow-queue-1217-local",
    "psql", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-c", sql], { windowsHide: true }).toString();
  try {
    for (const [index, client] of clients.entries()) {
      const { error } = await client.auth.signInWithPassword({
        phone: index === 3 ? "+66810000001" : "+66800000000", password: process.env.TEST_PASSWORD || "password123" });
      expect(error).toBeNull();
    }
    const { error: setupError } = await admin.from("locations").insert([
      { id: branch, name: "Realtime fixture " + branch.slice(0, 8), code: "RT" + branch.slice(0, 8) },
      { id: other, name: "Other fixture " + other.slice(0, 8), code: "RT" + other.slice(0, 8) }]);
    expect(setupError).toBeNull();
    const { data: session } = await clients[0].auth.getSession();
    await page.addInitScript(({ owner, branch }) => localStorage.setItem(`lanflow:last-location:${owner}`, branch),
      { owner: session.session!.user.id, branch });
    await page.goto("/");
    await page.getByRole("button", { name: "บิลยาง", exact: true }).click();
    await expect(page.getByRole("button", { name: "คิวซิงก์ 0", exact: true })).toBeVisible();
    const signals = [0, 0, 0];
    const payloads: unknown[] = [];
    await Promise.all(clients.slice(0, 3).map(async (client, i) => {
      const channel = client.channel(`purchase-queue:${branch}:${i === 2 ? "cassava" : "rubber"}`, { config: { private: true } });
      channel.on("broadcast", { event: "changed" }, message => { payloads.push(message.payload); signals[i]++; });
      await new Promise<void>((resolve, reject) => {
        channel.subscribe(status => {
          if (status === "SUBSCRIBED") resolve();
          if (["CHANNEL_ERROR", "TIMED_OUT"].includes(status)) reject(new Error("Private channel rejected"));
        });
      });
    }));
    const denied = clients[3].channel(`purchase-queue:${branch}:rubber`, { config: { private: true } });
    const deniedStatus = await new Promise<string>(resolve => {
      denied.subscribe(status => { if (["SUBSCRIBED", "CHANNEL_ERROR", "TIMED_OUT"].includes(status)) resolve(status); });
    });
    expect(deniedStatus).toBe("CHANNEL_ERROR");
    await clients[3].removeChannel(denied);
    const start = performance.now();
    const proposal = {
      centralQueue: true, contractVersion: 2, commandId: command, idempotencyKey: command,
      operation: "create", expectedCommandGeneration: 0, expectedQueueVersion: 0, expectedRevisionNo: 0,
      locationId: branch, clientTempId: command, localBillNo: "Realtime fixture", billType: "weighing",
      billDate: new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" }), customerName: "Realtime proof " + branch,
      inputMethod: "manual", deductWeight: 0, acidPackCount: 0,
      items: [{ itemType: "weigh", inWeight: 10, outWeight: 0, netWeight: 10, unitPrice: 1, sequenceNo: 1 }],
    };
    const { error } = await clients[0].rpc("submit_rubber_queue", { payload: proposal });
    expect(error).toBeNull();
    execute(`select private.process_rubber_queue_batch(1,'${branch}')`);
    await expect.poll(() => signals.slice(0, 2).every(n => n > 0)).toBe(true);
    const { data, error: readError } = await clients[1].rpc("get_rubber_queue", { p_location_id: branch, p_command_id: command });
    expect(readError).toBeNull(); expect(data.state).toBe("done"); expect(data.result.status).toBe("synced");
    expect(signals[2]).toBe(0);
    expect(payloads.every(payload => Object.keys(payload as object).every(key => key === "id"))).toBe(true);
    await expect(page.getByRole("row").filter({ hasText: "Realtime proof " + branch })).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: "output/purchase-queue-realtime-tablet.png", fullPage: true });
    console.info(JSON.stringify({ realtimeTwoConnectionsMs: performance.now() - start, signals }));
    if (process.env.PURCHASE_QUEUE_IDLE_MEASURE !== "1") {
      const publish = async (label: string) => {
        const id = crypto.randomUUID();
        const { error } = await clients[0].rpc("submit_rubber_queue", { payload: { ...proposal,
          commandId: id, idempotencyKey: id, clientTempId: id, localBillNo: id, customerName: label } });
        expect(error).toBeNull();
        execute(`select private.process_rubber_queue_batch(1,'${branch}')`);
      };
      await observer.setOffline(true);
      await publish("Offline recovery fixture");
      await expect(page.getByRole("row").filter({ hasText: "Offline recovery fixture" })).toHaveCount(0);
      await observer.setOffline(false);
      await expect(page.getByRole("row").filter({ hasText: "Offline recovery fixture" })).toBeVisible({ timeout: 20_000 });
      await selectAppLocation(page, other);
      expect(await selectedAppLocationId(page)).toBe(other);
      await publish("Previous branch fixture");
      await expect.poll(() => signals[0]).toBeGreaterThanOrEqual(6);
      expect(await selectedAppLocationId(page)).toBe(other);
      await expect(page.getByRole("row").filter({ hasText: "Previous branch fixture" })).toHaveCount(0);
    }
    if (process.env.PURCHASE_QUEUE_IDLE_MEASURE === "1") {
      const cpu = () => Number(execFileSync("docker", ["exec", "supabase_db_lanflow-queue-1217-local",
        "cat", "/sys/fs/cgroup/cpu.stat"], { encoding: "utf8", windowsHide: true }).match(/usage_usec (\d+)/)![1]);
      await page.waitForTimeout(500); // Exclude the already observed change's coalesced refresh.
      const readsBefore = queueReads, cpuBefore = cpu();
      const commitsBefore = Number(execute("select xact_commit from pg_stat_database where datname='postgres'"));
      await page.waitForTimeout(60_000); // Deliberate idle measurement window.
      console.info(JSON.stringify({ idleSeconds: 60, queueReads: queueReads - readsBefore,
        databaseCpuMs: (cpu() - cpuBefore) / 1000,
        databaseCommits: Number(execute("select xact_commit from pg_stat_database where datname='postgres'")) - commitsBefore }));
    }
  } finally {
    await observer.close();
    await Promise.all(clients.map(client => client.removeAllChannels()));
    for (const scope of [branch, other]) execute(`begin;set local app.history_retention_cleanup='on';
      delete from public.rubber_bill_items where bill_id in(select id from public.rubber_bills where location_id='${scope}');
      delete from public.rubber_bills where location_id='${scope}';
      set constraints all immediate;
      delete from public.dashboard_money_events where location_id='${scope}';
      delete from public.dashboard_branch_snapshots where location_id='${scope}';
      delete from public.document_deletion_audits where location_id='${scope}';
      delete from private.rubber_queue_jobs where location_id='${scope}';
      delete from private.rubber_queue_heads where location_id='${scope}';
      delete from public.locations where id='${scope}';commit;`);
  }
});
