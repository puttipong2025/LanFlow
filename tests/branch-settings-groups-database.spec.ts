import { test, expect } from "@playwright/test";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { buildGroupCommand, UNGROUPED_SETTINGS_ID, type BranchSettingsState, type GroupCommand } from "../src/lib/lanflow/branch-settings-groups";
import { ensureBranchSettingsDatabase } from "./support/branch-settings-database";

const container = process.env.BRANCH_SETTINGS_TEST_CONTAINER ?? process.env.LANFLOW_DATABASE_TEST_CONTAINER ?? "supabase_db_webapp";
const database = process.env.BRANCH_SETTINGS_TEST_DATABASE ?? "lanflow_branch_groups_1225_v2_test";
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
const defaults = { purchaseUi: { rubber: true, cassava: false, dried_cassava: false, revision: 0 }, kipSettings: { visible: false, rate: 0, revision: 0 }, fscSettings: { enabled: false, mode: "legacy", rate: 1.5, revision: 0 } };

test.describe.serial("group policy and branch projections in a real database", () => {
  test.beforeAll(() => {
    ensureBranchSettingsDatabase(container, database);
    sql(`update public.branch_settings_defaults set settings='${JSON.stringify(defaults)}',revision=revision+1,updated_by=null;
      select private.project_branch_settings(array(select l.id from public.locations l where not exists(select 1 from public.branch_settings_group_locations m where m.location_id=l.id)), '${JSON.stringify(defaults)}',null);`);
    sql(`insert into auth.users(id,aud,role) values('${actor}','authenticated','authenticated'),('${denied}','authenticated','authenticated');
      insert into public.profiles(id,name,phone,role,is_active,can_access_super_admin_features)
      values('${actor}','Group manager','fixture-${actor}','admin',true,true),('${denied}','No access','fixture-${denied}','user',true,false);
      insert into public.locations(id,name,code,is_active,purchase_ui_revision,fsc_coupon_revision,kip_ui_revision)
      values('${a}','Group A','${a}',true,2,2,2),('${b}','Group B','${b}',true,20,20,20),('${c}','Group C','${c}',true,0,0,0);`);
  });
  test.afterAll(() => {
    sql(`update public.branch_settings_defaults set updated_by=null;
      delete from private.branch_settings_group_commands where actor_id in ('${actor}','${denied}');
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
    expect(() => sql(`update public.locations set show_cassava_ui=true where id='${a}'`)).toThrow("GROUPED");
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
    const next = structuredClone(settings); next.purchaseUi.cassava = true;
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
  test("cross-group selection is rejected; detach and delete apply the current ungrouped policy", () => {
    let current = state(); const group = current.groups.find(g => g.locationIds.includes(a))!;
    const otherId = crypto.randomUUID();
    current = save(buildGroupCommand(current, otherId, [c], current.locations.find(l => l.id === c)!)).state;
    const stale = buildGroupCommand(current, group.id, [a,b,c], group.settings);
    const other = current.groups.find(g => g.id === otherId)!;
    const changed = structuredClone(other.settings); changed.purchaseUi.rubber = false;
    current = save(buildGroupCommand(current, other.id, [c], changed)).state;
    fails(stale, "ALREADY_GROUPED");
    current = save(buildGroupCommand(current, other.id, [], null, "delete")).state;
    current = save(buildGroupCommand(current, group.id, [a,b,c], group.settings)).state;
    expect(current.groups.some(g => g.id === otherId)).toBe(false);
    const moved = current.locations.find(l => l.id === c)!;
    expect(moved.groupId).toBe(group.id); expect(moved.kipSettings.rate).toBe(650);
    const released = save(buildGroupCommand(current, group.id, [a,b], group.settings)).state;
    expect(released.locations.find(l => l.id === c)).toMatchObject({ groupId: null, kipSettings: { visible: false, rate: 0, revision: moved.kipSettings.revision + 1 } });
    const deleted = save(buildGroupCommand(released, group.id, [], null, "delete")).state;
    expect(deleted.groups.some(g => g.id === group.id)).toBe(false);
    for (const id of [a,b]) expect(deleted.locations.find(l => l.id === id)).toMatchObject({ groupId: null, kipSettings: { visible: false, rate: 0 } });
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
    fails(buildGroupCommand(current, crypto.randomUUID(), [b], settings), "ALREADY_GROUPED");
    sql(`update public.locations set is_active=true where id='${b}'`);
    const beforeRevoke = state(), command = buildGroupCommand(beforeRevoke, group.id, group.locationIds, settings);
    sql(`update public.profiles set can_access_super_admin_features=false where id='${actor}'`);
    try { fails(command, "FORBIDDEN"); } finally { sql(`update public.profiles set can_access_super_admin_features=true where id='${actor}'`); }
    expect(state()).toEqual(beforeRevoke);
  });
  test("ungrouped changes are atomic, preserve group policies and initialize newly provisioned branches with rate history", () => {
    let current = state(); const settings = structuredClone(current.ungrouped.settings);
    settings.kipSettings = { visible: true, rate: 725, revision: 0 };
    settings.purchaseUi.dried_cassava = true;
    const stale = buildGroupCommand(current, UNGROUPED_SETTINGS_ID, [c], settings);
    const grouped = current.locations.find(l => l.id === a)!;
    current = save(stale).state;
    expect(current.locations.find(l => l.id === c)).toMatchObject({ kipSettings: { visible: true, rate: 725 }, purchaseUi: { dried_cassava: true } });
    expect(current.locations.find(l => l.id === a)).toEqual(grouped);
    fails({ ...stale, requestId: crypto.randomUUID() }, "CONFLICT");
    for (const call of [`save_kip_settings('${c}',false,650,0)`, `save_purchase_ui_visibility('${c}',true,true,0)`,
      `save_purchase_ui_visibility('${c}',true,true,0,false)`, `save_fsc_coupon_settings('${c}',false,0)`]) {
      expect(() => sql(as(`select public.${call}`))).toThrow("BRANCH_SETTINGS_SHARED");
    }
    expect(() => sql("set role authenticated;select * from public.branch_settings_defaults")).toThrow("permission denied");
    expect(() => sql("set role anon;select public.get_branch_settings_groups()")).toThrow("permission denied");
    const newId = crypto.randomUUID();
    try {
      const provisioned = json<{ location: { id: string } }>(`select public.provision_location('${newId}','New grouped settings','V2NEW')`);
      const location = state().locations.find(l => l.id === provisioned.location.id)!;
      expect(location).toMatchObject({ groupId: null, kipSettings: { visible: true, rate: 725 }, purchaseUi: { dried_cassava: true } });
      expect(sql(`select rate from private.kip_rate_history where location_id='${location.id}' and revision=${location.kipSettings.revision}`)).toBe("725.0000");
    } finally {
      sql(`delete from public.user_locations where location_id in(select id from public.locations where provision_request_id='${newId}');
        delete from private.kip_rate_history where location_id in(select id from public.locations where provision_request_id='${newId}');
        delete from public.locations where provision_request_id='${newId}';`);
    }
  });
  test("an empty ungrouped card persists its policy; removing members applies it with independent revisions", () => {
    let current = state(); const group = current.groups.find(g => g.locationIds.includes(a))!;
    current = save(buildGroupCommand(current, group.id, [a,b,c], group.settings)).state;
    const settings = structuredClone(current.ungrouped.settings); settings.kipSettings.rate = 800;
    current = save(buildGroupCommand(current, UNGROUPED_SETTINGS_ID, [], settings)).state;
    expect(current.ungrouped.settings.kipSettings.rate).toBe(800);
    const before = current.locations.find(l => l.id === c)!;
    current = save(buildGroupCommand(current, group.id, [a,b], group.settings)).state;
    expect(current.locations.find(l => l.id === c)).toMatchObject({ groupId: null, kipSettings: { rate: 800, revision: before.kipSettings.revision + 1 } });
    const next = structuredClone(settings); next.kipSettings.rate = 850;
    const old = state(); const branch = old.locations.find(l => l.id === c)!;
    sql(`insert into private.kip_rate_history(location_id,revision,rate,actor_id) values('${c}',${branch.kipSettings.revision+1},850,'${actor}')`);
    try { fails(buildGroupCommand(old, UNGROUPED_SETTINGS_ID, [c], next), "duplicate key"); expect(state()).toEqual(old); }
    finally { sql(`delete from private.kip_rate_history where location_id='${c}' and revision=${branch.kipSettings.revision+1}`); }
  });
  test("provisioning racing a shared-policy save cannot create a branch with stale settings", async () => {
    const before = state(), settings = structuredClone(before.ungrouped.settings), requestId = crypto.randomUUID();
    settings.kipSettings.rate = 825;
    const command = buildGroupCommand(before, UNGROUPED_SETTINGS_ID, before.locations.filter(l => l.groupId === null).map(l => l.id), settings);
    try {
      const results = await Promise.allSettled([
        execute("docker", [...args,as(statement(command))], { windowsHide: true }),
        execute("docker", [...args,as(`select public.provision_location('${requestId}','Race new branch','V2RACE')`)], { windowsHide: true }),
      ]);
      expect(results[1].status).toBe("fulfilled");
      if (results[0].status === "rejected") expect(String(results[0].reason)).toContain("CONFLICT");
      const current = state();
      for (const location of current.locations.filter(l => l.groupId === null)) {
        expect({ purchaseUi: { ...location.purchaseUi, revision: 0 }, kipSettings: { ...location.kipSettings, revision: 0 }, fscSettings: { ...location.fscSettings, revision: 0 } }).toEqual(current.ungrouped.settings);
      }
    } finally {
      sql(`delete from public.user_locations where location_id in(select id from public.locations where provision_request_id='${requestId}');
        delete from private.kip_rate_history where location_id in(select id from public.locations where provision_request_id='${requestId}');
        delete from public.locations where provision_request_id='${requestId}';`);
    }
  });
});

test("v2 upgrade resets existing ungrouped branches once while preserving groups, history and old receipts", () => {
  const upgradeDatabase = `lanflow_branch_groups_upgrade_${crypto.randomUUID().replaceAll("-", "")}`;
  const upgradeSql = (body: string) => execFileSync("docker", ["exec",container,"psql","-XAtq","-v","ON_ERROR_STOP=1","-U","postgres","-d",upgradeDatabase,"-c",body], { encoding: "utf8", windowsHide: true }).trim();
  try {
    ensureBranchSettingsDatabase(container, upgradeDatabase, false);
    const before = JSON.parse(upgradeSql(`
      insert into auth.users(id,aud,role) values('${actor}','authenticated','authenticated');
      insert into public.profiles(id,name,phone,role,is_active,can_access_super_admin_features) values('${actor}','Upgrade manager','fixture-${actor}','admin',true,true);
      insert into public.locations(id,name,code,show_rubber_ui,show_cassava_ui,show_kip_ui,kip_exchange_rate,kip_ui_revision,rubber_bill_mode)
        values('${a}','Upgrade grouped','UGA',false,true,true,650,4,'choice'),('${b}','Upgrade ungrouped','UGB',true,true,true,650,8,'choice');
      insert into private.kip_rate_history(location_id,revision,rate,actor_id) values('${a}',4,650,'${actor}'),('${b}',8,650,'${actor}');
      select set_config('request.jwt.claim.sub','${actor}',false);
      select public.save_branch_settings_group(jsonb_build_object('requestId','${c}','groupId','${a}','action','save','revision',null,'locationIds',jsonb_build_array('${a}'),
        'settings',private.branch_settings_values(l),'expectedLocations',jsonb_build_array(jsonb_build_object('id',l.id,'groupId',null,'purchase',l.purchase_ui_revision,'kip',l.kip_ui_revision,'fsc',l.fsc_coupon_revision)),
        'expectedGroups','{}'::jsonb)) from public.locations l where id='${a}';
      select jsonb_build_object('group',(select to_jsonb(g) from public.branch_settings_groups g where id='${a}'),
        'branch',(select to_jsonb(l) from public.locations l where id='${a}'),
        'history',(select jsonb_agg(to_jsonb(h) order by location_id) from private.kip_rate_history h));`).split("\n").at(-1)!);
    const migrated = spawnSync("docker", ["exec","-i",container,"psql","-Xq","-1","-v","ON_ERROR_STOP=1","-U","postgres","-d",upgradeDatabase],
      { input: readFileSync("supabase/migrations/20261225030000_shared_ungrouped_branch_settings.sql"), windowsHide: true });
    expect(migrated.status, String(migrated.stderr)).toBe(0);
    const after = JSON.parse(upgradeSql(`select jsonb_build_object('group',(select to_jsonb(g) from public.branch_settings_groups g where id='${a}'),
      'branch',(select to_jsonb(l) from public.locations l where id='${a}'),
      'history',(select jsonb_agg(to_jsonb(h) order by location_id) from private.kip_rate_history h),
      'reset',(select private.branch_settings_values(l) from public.locations l where id='${b}'))`));
    expect(after.group).toEqual(before.group); expect(after.branch).toEqual(before.branch); expect(after.history).toEqual(before.history);
    expect(after.reset).toEqual(defaults);
    const receipt = JSON.parse(upgradeSql(as(`select public.get_branch_settings_group_command('${c}')`)).split("\n").at(-1)!);
    expect(receipt.requestId).toBe(c); expect(receipt.state.ungrouped.settings).toEqual(defaults);
  } finally {
    // This exact random database was created by this test and is never a linked project.
    if (!/^lanflow_branch_groups_upgrade_[a-f0-9]{32}$/.test(upgradeDatabase)) throw Error("Unsafe fixture database name");
    execFileSync("docker", ["exec",container,"psql","-XAtq","-v","ON_ERROR_STOP=1","-U","supabase_admin","-d","postgres","-c",`drop database if exists ${upgradeDatabase} with (force)`], { windowsHide: true });
  }
});
