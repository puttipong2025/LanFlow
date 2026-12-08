import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

const target = process.env.MASTER_DATA_TEST_DB_URL;
if (target) {
  const url = new URL(target);
  if (url.hostname !== "127.0.0.1" || !["55632", "55732"].includes(url.port)) throw new Error("Master-data races require the disposable test stack");
}
test.skip(!target, "Set MASTER_DATA_TEST_DB_URL to a disposable stack");

test("concurrent create/move commands share allocation and replay exactly once", async () => {
  const sql = postgres(target!, { max: 12 });
  const actor = randomUUID(), location = randomUUID();
  const stamp = randomUUID();
  const transferId = randomUUID();
  const ids = new Set<string>();
  type Result = { id: string; memberId: string };
  async function command(name: "save_customer_master_data" | "save_transport_staff_master_data" | "move_master_data", payload: Record<string, unknown>): Promise<Result> {
    const result = await sql.begin(async tx => {
      await tx.unsafe("select set_config('request.jwt.claim.sub',$1,true)", [actor]);
      await tx.unsafe("set local role authenticated");
      return tx.unsafe("select public." + name + "($1::text::jsonb) value", [JSON.stringify(payload)]);
    }).catch((error: { message: string; where?: string; code?: string }) => { throw Object.assign(new Error(name + ': ' + error.message + ' ' + (error.where ?? '')), { code: error.code }); });
    const row = result[0].value as Result; ids.add(row.id); return row;
  }
  try {
    await sql`insert into public.locations(id,name,code,is_active) values(${location},${"Master race " + stamp},${"MR" + stamp.slice(0, 6)},true)`;
    await sql`insert into public.profiles(id,phone,name,role,is_active,can_manage_master_data) values(${actor},${"09" + Date.now().toString().slice(-8)},'Master race','admin',true,true)`;
    await sql`insert into public.user_locations(user_id,location_id,is_primary) values(${actor},${location},true)`;
    const customer = { mainName: "Race customer", class: "สาขานี้จ่าย", defaultLocationId: location };
    const original = await command("save_customer_master_data", { ...customer, idempotencyKey: stamp + ":customer" });
    const move = { sourceType: "customer", sourceId: original.id, revisionNo: 0, requestId: stamp + ":move" };
    const raced = await Promise.all([
      ...Array.from({ length: 8 }, (_, i) => command("save_transport_staff_master_data", { mainName: "Race transport", defaultLocationId: location, idempotencyKey: stamp + ":transport:" + i })),
      ...Array.from({ length: 4 }, () => command("move_master_data", move)),
    ]);
    const moved = raced.slice(8);
    expect(new Set(moved.map(row => row.id)).size).toBe(1);
    expect(new Set(raced.map(row => row.memberId)).size).toBe(9);
    expect((await sql`select count(*)::int n from public.transport_staffs where default_location_id=${location}`)[0].n).toBe(9);
    expect((await sql`select count(*)::int n from public.customers where id=${original.id}`)[0].n).toBe(0);
    const retry = await Promise.all(Array.from({ length: 8 }, () => command("save_customer_master_data", { ...customer, idempotencyKey: stamp + ":retry" })));
    expect(new Set(retry.map(row => row.id)).size).toBe(1);
    let ready!: () => void, release!: () => void;
    const started = new Promise<void>(resolve => { ready = resolve; });
    const held = new Promise<void>(resolve => { release = resolve; });
    const blocker = sql.begin(async tx => {
      await tx.unsafe("select set_config('request.jwt.claim.sub',$1,true)", [actor]);
      await tx.unsafe("insert into public.money_transfers(id,location_id,customer_id,customer_name,net_amount_to_pay) values($1,$2,$3,'Master race',10)", [transferId, location, retry[0].id]);
      ready(); await held;
    });
    await started;
    let settled = false;
    const referencedMove = command("move_master_data", { sourceType: "customer", sourceId: retry[0].id, revisionNo: 0, requestId: stamp + ":referenced-move" })
      .then(() => "unexpected success", (error: { code: string }) => error.code).finally(() => { settled = true; });
    try {
      await new Promise(resolve => setTimeout(resolve, 100));
      expect(settled).toBe(false);
    } finally { release(); }
    await blocker;
    expect(await referencedMove).toBe("23503");
    expect((await sql`select count(*)::int n from public.customers where id=${retry[0].id}`)[0].n).toBe(1);
  } finally {
    await sql`delete from public.money_transfers where id=${transferId}`;
    if (ids.size) {
      await sql`delete from public.customers where id in ${sql([...ids])}`;
      await sql`delete from public.transport_staffs where id in ${sql([...ids])}`;
    }
    await sql`delete from private.master_data_commands where actor_id=${actor}`;
    await sql`delete from public.user_locations where user_id=${actor}`;
    await sql`delete from public.profiles where id=${actor}`;
    await sql`delete from public.locations where id=${location}`;
    await sql.end();
  }
});

for (const kind of ["customer", "transport"] as const) test(`${kind}: concurrent editors cannot overwrite each other and retries have no second effect`, async () => {
  const sql = postgres(target!, { max: 8 });
  const actor = randomUUID(), stamp = randomUUID();
  const table = kind === "customer" ? "customers" : "transport_staffs";
  const rpc = kind === "customer" ? "save_customer_master_data" : "save_transport_staff_master_data";
  const idField = kind === "customer" ? "customerId" : "staffId";
  let recordId = "";
  async function save(payload: Record<string, unknown>) {
    const rows = await sql.begin(async tx => {
      await tx.unsafe("select set_config('request.jwt.claim.sub',$1,true)", [actor]);
      await tx.unsafe("set local role authenticated");
      return tx.unsafe(`select public.${rpc}($1::text::jsonb) value`, [JSON.stringify(payload)]);
    });
    return rows[0].value as { id: string; revisionNo: number };
  }
  try {
    await sql`insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features) values(${actor},${"09" + Date.now().toString().slice(-8)},'Master edit race','admin',true,true)`;
    recordId = (await save({ mainName: "Original", class: "สาขานี้จ่าย", idempotencyKey: stamp + ":create" })).id;
    const edits = ["A", "B"].map(name => ({ [idField]: recordId, mainName: "Editor " + name,
      class: "สาขานี้จ่าย", expectedRevisionNo: 0, requestId: stamp + ":edit:" + name }));
    const results = await Promise.allSettled(edits.map(save));
    const winnerIndex = results.findIndex(result => result.status === "fulfilled");
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find(result => result.status === "rejected");
    expect(rejected?.status === "rejected" ? rejected.reason.code : "missing rejection").toBe("40001");
    const retries = await Promise.all(Array.from({ length: 5 }, () => save(edits[winnerIndex])));
    expect(retries.every(result => result.revisionNo === 1)).toBe(true);
    expect((await sql.unsafe(`select revision_no from public.${table} where id=$1`, [recordId]))[0].revision_no).toBe(1);
    await save({ [idField]: recordId, mainName: "Latest edit", class: "สาขานี้จ่าย", expectedRevisionNo: 1, requestId: stamp + ":latest" });
    expect((await save(edits[winnerIndex])).revisionNo).toBe(1);
    expect((await sql.unsafe(`select main_name,revision_no from public.${table} where id=$1`, [recordId]))[0]).toMatchObject({ main_name: "Latest edit", revision_no: 2 });
    await sql`update public.profiles set can_access_super_admin_features=false where id=${actor}`;
    const denied = await save(edits[winnerIndex]).then(() => "unexpected success", (error: { code: string }) => error.code);
    expect(denied).toBe("42501");
  } finally {
    if (recordId) await sql.unsafe(`delete from public.${table} where id=$1`, [recordId]);
    await sql`delete from private.master_data_commands where actor_id=${actor}`;
    await sql`delete from public.profiles where id=${actor}`;
    await sql.end();
  }
});
