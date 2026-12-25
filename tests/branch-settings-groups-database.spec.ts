import { test, expect } from "@playwright/test";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { buildGroupCommand, type BranchSettingsState, type GroupCommand } from "../src/lib/lanflow/branch-settings-groups";
import { ensureBranchSettingsDatabase } from "./support/branch-settings-database";

const container = process.env.BRANCH_SETTINGS_TEST_CONTAINER ?? process.env.LANFLOW_DATABASE_TEST_CONTAINER ?? "supabase_db_webapp";
const database = process.env.BRANCH_SETTINGS_TEST_DATABASE ?? "lanflow_branch_groups_1225_test";
if (!/^supabase_db_[a-z0-9_-]+$/.test(container) || !/^lanflow_branch_groups_[a-z0-9_]+$/.test(database)) throw Error("Dedicated local group database required");
const args = ["exec", container, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", database, "-c"];
const sql = (s: string) => execFileSync("docker", [...args, s], { encoding: "utf8", windowsHide: true }).trim();
const execute = promisify(execFile);
const actor = crypto.randomUUID(), denied = crypto.randomUUID(), a = crypto.randomUUID(), b = crypto.randomUUID(), c = crypto.randomUUID();
const as = (body: string, user = actor) => `begin;set local role authenticated;select set_config('request.jwt.claim.sub','${user}',true);${body};commit;`;
const json = <T>(statement: string, user = actor): T => JSON.parse(sql(as(statement, user)).split("\n").at(-1)!);
const state = () => json<BranchSettingsState>("select public.get_branch_settings_groups()");
const statement = (command: GroupCommand) => `select public.save_branch_settings_group('${JSON.stringify(command).replaceAll("'", "''")}'::jsonb)`;
const save = (command: GroupCommand) => json<{ requestId: string; state: BranchSettingsState }>(statement(command));
const fails = (command: GroupCommand, message: string) => expect(() => save(command)).toThrow(message);

test.describe.serial("group policy and branch projections in a real database", () => {
  test.beforeAll(() => {
    ensureBranchSettingsDatabase(container, database);
    sql(`insert into auth.users(id,aud,role) values('${actor}','authenticated','authenticated'),('${denied}','authenticated','authenticated');
      insert into public.profiles(id,name,phone,role,is_active,can_access_super_admin_features)
      values('${actor}','Group manager','fixture-${actor}','admin',true,true),('${denied}','No access','fixture-${denied}','user',true,false);
      insert into public.locations(id,name,code,is_active,purchase_ui_revision,fsc_coupon_revision,kip_ui_revision)
      values('${a}','Group A','${a}',true,2,2,2),('${b}','Group B','${b}',true,20,20,20),('${c}','Group C','${c}',true,0,0,0);`);
  });
  test.afterAll(() => {
    sql(`delete from private.branch_settings_group_commands where actor_id in ('${actor}','${denied}');
      delete from public.branch_settings_groups where updated_by='${actor}';
      delete from private.kip_rate_history where location_id in ('${a}','${b}','${c}');
      delete from public.locations where id in ('${a}','${b}','${c}');
      delete from public.profiles where id in ('${actor}','${denied}');delete from auth.users where id in ('${actor}','${denied}');`);
  });
  test("permissions, unset rate, independent revisions, no-op, and legacy writers", () => {
    expect(() => json("select public.get_branch_settings_groups()", denied)).toThrow("FORBIDDEN");
    const initial = state(), source = initial.locations.find(l => l.id === a)!;
    expect(source.kipSettings).toEqual({ visible: false, rate: 0, revision: 2 });
    const command = buildGroupCommand(initial, crypto.randomUUID(), [a, b], source);
    const created = save(command);
    expect(save(command)).toEqual(created);
    expect(json(`select public.get_branch_settings_group_command('${command.requestId}')`)).toEqual(created);
    const result = created.state.locations.filter(l => [a,b].includes(l.id));
    expect(result.map(l => l.kipSettings.revision).sort((x,y)=>x-y)).toEqual([2,20]);
    const group = created.state.groups.find(g => g.id === command.groupId)!;
    const noop = save(buildGroupCommand(created.state, group.id, group.locationIds, group.settings));
    expect(noop.state).toEqual(created.state);
    for (const fn of [`save_purchase_ui_visibility('${a}',true,true,2)`, `save_purchase_ui_visibility('${a}',true,true,2,false)`,
      `save_kip_settings('${a}',false,650,2)`, `save_fsc_coupon_settings('${a}',false,2)`]) {
      expect(() => sql(as(`select public.${fn}`))).toThrow("BRANCH_SETTINGS_GROUPED");
    }
    const mismatch = { ...command, locationIds: [a] };
    fails(mismatch, "COMMAND_CONFLICT");
    expect(() => sql(`update public.locations set kip_ui_revision=kip_ui_revision+1 where id='${a}'`)).toThrow("REVISION_REQUIRED");
    expect(() => sql(`update public.locations set show_cassava_ui=false where id='${a}'`)).toThrow("GROUPED");
  });
  test("each member receives its own rate history, old rates remain valid, only changed parts advance", () => {
    let current = state(); const group = current.groups.find(g => g.locationIds.includes(a))!;
    const settings = structuredClone(group.settings);
    settings.kipSettings = { visible: true, rate: 650, revision: 0 };
    current = save(buildGroupCommand(current, group.id, group.locationIds, settings)).state;
    for (const id of [a,b]) {
      const l = current.locations.find(l => l.id === id)!;
      expect(l.kipSettings.revision).toBe(id === a ? 3 : 21);
      expect(sql(`select rate from private.kip_rate_history where location_id='${id}' and revision=${l.kipSettings.revision}`)).toBe("650.0000");
      const payment = { kind: "direct", mode: "kip", baht: 0, kip: 650, rate: 650, rateRevision: l.kipSettings.revision, kipBeforeRounding: 650, roundingDifference: 0 };
      expect(sql(`select private.validate_currency_payment('${JSON.stringify(payment)}',1,'${id}','income',false,null)->>'rate'`)).toBe("650");
      const payload = { operation: "create", expectedRevisionNo: 0, clientTempId: `group-payment-${id}`, idempotencyKey: `create:group-payment-${id}:0`,
        locationId: id, recordStatus: "active", localBillNo: "GROUP-KIP", txDate: sql("select (now() at time zone 'Asia/Bangkok')::date"), type: "expense", title: "Group payment", cost: 1,
        billOption: "ค่าใช้จ่าย", clientRecordedAt: new Date().toISOString(), clientCreatedAt: new Date().toISOString(), currencyPayment: payment };
      const proof = sql(`begin;
        insert into public.income_expense_approval_settings(id) values(true) on conflict do nothing;
        update public.income_expense_approval_settings set approval_min_amount=null,non_current_date_requires_approval=false;
        update public.income_expense_approval_keywords set is_active=false;
        insert into public.user_locations(user_id,location_id,is_primary) values('${actor}','${id}',true) on conflict do nothing;
        create temp table group_payment_proof(result jsonb); grant all on group_payment_proof to authenticated;
        select set_config('request.jwt.claim.sub','${actor}',true);set local role authenticated;
        insert into group_payment_proof select public.sync_income_expense('${JSON.stringify(payload).replaceAll("'", "''")}'::jsonb);
        reset role;select jsonb_build_object('result',result,'payment',(select currency_payment from public.income_expense where client_temp_id='group-payment-${id}')) from group_payment_proof;
        rollback;`).split("\n").at(-1)!;
      const saved = JSON.parse(proof);
      expect(saved.result.status, JSON.stringify(saved.result)).toBe("synced");
      expect(saved.payment).toMatchObject(payment);
    }
    const next = structuredClone(settings); next.purchaseUi.cassava = false;
    const changed = save(buildGroupCommand(current, group.id, group.locationIds, next)).state;
    for (const id of [a,b]) {
      const before = current.locations.find(l => l.id === id)!, after = changed.locations.find(l => l.id === id)!;
      expect(after.purchaseUi.revision).toBe(before.purchaseUi.revision + 1);
      expect(after.fscSettings.revision).toBe(before.fscSettings.revision);
      expect(after.kipSettings.revision).toBe(before.kipSettings.revision);
    }
    const invalid = structuredClone(next); invalid.kipSettings.rate = 0;
    fails(buildGroupCommand(changed, group.id, group.locationIds, invalid), "INVALID_RATE");
    expect(state()).toEqual(changed);
  });
  test("a failing rate-history write rolls back group policy, projections and revisions", () => {
    const before = state(), group = before.groups.find(g => g.locationIds.includes(a))!;
    const settings = structuredClone(group.settings); settings.kipSettings.rate = 700;
    sql(`insert into private.kip_rate_history(location_id,revision,rate,actor_id)
      select '${b}',kip_ui_revision+1,700,'${actor}' from public.locations where id='${b}';`);
    try { fails(buildGroupCommand(before, group.id, group.locationIds, settings), "duplicate key"); expect(state()).toEqual(before); }
    finally { sql(`delete from private.kip_rate_history where location_id='${b}' and revision=(select kip_ui_revision+1 from public.locations where id='${b}')`); }
  });
  test("moves check both groups, preserve released values and remove empty sources", () => {
    let current = state(); const group = current.groups.find(g => g.locationIds.includes(a))!;
    const otherId = crypto.randomUUID();
    current = save(buildGroupCommand(current, otherId, [c], current.locations.find(l => l.id === c)!)).state;
    const stale = buildGroupCommand(current, group.id, [a,b,c], group.settings);
    const other = current.groups.find(g => g.id === otherId)!;
    const changed = structuredClone(other.settings); changed.purchaseUi.rubber = false;
    current = save(buildGroupCommand(current, other.id, [c], changed)).state;
    fails(stale, "CONFLICT");
    current = save(buildGroupCommand(current, group.id, [a,b,c], group.settings)).state;
    expect(current.groups.some(g => g.id === otherId)).toBe(false);
    const moved = current.locations.find(l => l.id === c)!;
    expect(moved.groupId).toBe(group.id); expect(moved.kipSettings.rate).toBe(650);
    const released = save(buildGroupCommand(current, group.id, [a,b], group.settings)).state;
    expect(released.locations.find(l => l.id === c)).toEqual({ ...moved, groupId: null });
    const deleted = save(buildGroupCommand(released, group.id, [], null, "delete")).state;
    expect(deleted.groups.some(g => g.id === group.id)).toBe(false);
    for (const id of [a,b]) expect(deleted.locations.find(l => l.id === id)).toEqual({ ...released.locations.find(l => l.id === id), groupId: null });
  });
  test("competing creates have exactly one winner without partial membership", async () => {
    const before = state(), settings = before.locations.find(l => l.id === a)!;
    const commands = [0,1].map(() => buildGroupCommand(before, crypto.randomUUID(), [a,b], settings));
    const results = await Promise.allSettled(commands.map(command => execute("docker", [...args,as(statement(command))], { windowsHide: true })));
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    const after = state(), memberships = after.locations.filter(l => [a,b].includes(l.id)).map(l => l.groupId);
    expect(new Set(memberships).size).toBe(1); expect(memberships[0]).not.toBeNull();
  });
  test("retained inactive members share the policy but cannot be added to another group", () => {
    let current = state(); const group = current.groups.find(g => g.locationIds.includes(a))!;
    sql(`update public.locations set is_active=false where id='${b}'`);
    current = state(); const settings = structuredClone(group.settings); settings.kipSettings.rate = 700;
    settings.fscSettings = { ...settings.fscSettings, mode: "choice", rate: 2, notice: { headline: "", intro: "", documents: "", note: "", deadline: "", promotion: { mode: "hidden", text: "" } } };
    current = save(buildGroupCommand(current, group.id, group.locationIds, settings)).state;
    expect(current.locations.find(l => l.id === b)?.kipSettings.rate).toBe(700);
    const oldRevision = Number(sql(`select min(revision) from private.kip_rate_history where location_id='${a}' and rate=650`));
    const oldPayment = { kind: "direct", mode: "kip", baht: 0, kip: 650, rate: 650, rateRevision: oldRevision, kipBeforeRounding: 650, roundingDifference: 0 };
    expect(sql(`select private.validate_currency_payment('${JSON.stringify(oldPayment)}',1,'${a}','income',false,null)->>'rate'`)).toBe("650");
    expect(current.locations.find(l => l.id === b)?.fscSettings.notice?.headline).toBe("");
    fails(buildGroupCommand(current, crypto.randomUUID(), [b], settings), "LOCATION_NOT_FOUND");
    sql(`update public.locations set is_active=true where id='${b}'`);
    const beforeRevoke = state(), command = buildGroupCommand(beforeRevoke, group.id, group.locationIds, settings);
    sql(`update public.profiles set can_access_super_admin_features=false where id='${actor}'`);
    try { fails(command, "FORBIDDEN"); } finally { sql(`update public.profiles set can_access_super_admin_features=true where id='${actor}'`); }
    expect(state()).toEqual(beforeRevoke);
  });
});
