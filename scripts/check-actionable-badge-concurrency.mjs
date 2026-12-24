import assert from 'node:assert/strict';
import fs from 'node:fs';
import postgres from 'postgres';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';

// The benchmark's dedicated, disposable local database only; no .env or URL override.
assert.match(execFileSync('docker',['port','supabase_db_lanflow-badge-1224','5432/tcp'],{encoding:'utf8',windowsHide:true}),/:59622(?:\r?\n|$)/);
const sql=postgres('postgresql://postgres:postgres@127.0.0.1:59622/postgres',{max:6,prepare:false,onnotice:()=>{}});
const actor=randomUUID(), branch=randomUUID(), job=randomUUID();
const results={};
async function count(tx) {
  await tx.unsafe('set local role authenticated');
  await tx`select set_config('request.jwt.claim.sub',${actor},true)`;
  const rows=await tx`select item_count from public.get_actionable_badge_counts() where location_id=${branch} and module_id='cassava'`;
  await tx.unsafe('reset role');
  return Number(rows[0]?.item_count??0);
}
async function writes(withIndex) {
  const started=performance.now();
  await sql.begin(async tx=>{
    if(!withIndex) await tx.unsafe('drop index private.rubber_queue_actionable');
    for(let n=0;n<40;n++) {
      const command=randomUUID();
      await tx`insert into private.rubber_queue_jobs(command_id,location_id,actor_user_id,client_temp_id,action,fingerprint,payload,policy,state,product_type)
        values(${command},${branch},${actor},${command},'create','synthetic','{}','{}','queued','cassava')`;
      for(const state of ['retry_wait','paused','correction_required','done']) await tx`update private.rubber_queue_jobs set state=${state} where command_id=${command}`;
    }
    await tx.unsafe('rollback');
  });
  return performance.now()-started;
}
try {
  assert.equal((await sql`select count(*)::int n from public.profiles where phone='badge-benchmark'`)[0].n,1);
  await sql.begin(async tx=>{
    await tx`insert into auth.users(id,aud,role) values(${actor},'authenticated','authenticated')`;
    await tx`insert into public.profiles(id,phone,name,role,is_active) values(${actor},${actor},'Badge concurrency','admin',true)`;
    await tx`insert into public.locations(id,name,code,is_active) values(${branch},'Badge concurrency',${branch},true)`;
    await tx`insert into public.user_locations(user_id,location_id,is_primary) values(${actor},${branch},true)`;
    await tx`insert into private.rubber_queue_jobs(command_id,location_id,actor_user_id,client_temp_id,action,fingerprint,payload,policy,state,product_type)
      values(${job},${branch},${actor},${job},'create','synthetic','{}','{}','correction_required','cassava')`;
  });
  await sql.begin('isolation level repeatable read',async reader=>{
    assert.equal(await count(reader),1);
    await sql`update private.rubber_queue_jobs set state='done' where command_id=${job}`;
    assert.equal(await count(reader),1,'reader keeps its own snapshot after independent writer commits');
  });
  assert.equal(await sql.begin(count),0,'next snapshot sees completed job');
  await sql`update private.rubber_queue_jobs set state='paused' where command_id=${job}`;
  await sql.begin('isolation level repeatable read',async reader=>{
    assert.equal(await count(reader),1);
    await sql`delete from public.user_locations where user_id=${actor}`;
    assert.equal(await count(reader),1,'inflight request uses existing permission snapshot');
  });
  assert.equal(await sql.begin(count),0,'new snapshot sees revoked assignment');
  results.snapshotAndPermissionChecks=6;
  await sql`insert into public.user_locations(user_id,location_id,is_primary) values(${actor},${branch},true)`;
  results.writeWithoutIndexMs=await writes(false);
  results.writeWithIndexMs=await writes(true);
  // Two independent writers update different rows through the real broadcast trigger.
  const started=performance.now();
  await Promise.all([writes(true),writes(true)]);
  results.twoWritersMs=performance.now()-started;
  // Reproduce deployment lock contention. CREATE INDEX must stop on timeout, not wait unbounded.
  let unlock, locked;
  const release=new Promise(resolve=>{unlock=resolve;});
  const ready=new Promise(resolve=>{locked=resolve;});
  const writer=sql.begin(async tx=>{await tx`update private.rubber_queue_jobs set attempts=attempts+1 where command_id=${job}`;locked();await release;});
  await ready;
  try {
    await assert.rejects(sql.begin(async tx=>{
      await tx.unsafe("set local lock_timeout='250ms'");
      await tx.unsafe("create index rubber_queue_actionable_lock_probe on private.rubber_queue_jobs(location_id,product_type) where state<>'done'");
    }),error=>error.code==='55P03');
    results.lockTimeoutVerified=true;
  } finally {unlock();await writer;}
  assert.equal((await sql`select to_regclass('private.rubber_queue_actionable_lock_probe') i`)[0].i,null);
  results.noPartialIndexAfterLockFailure=true;
  fs.writeFileSync('output/actionable-badge-1224/concurrency.json',JSON.stringify(results,null,2));
  console.log(JSON.stringify(results));
} finally {
  await sql.begin(async tx=>{
    await tx`delete from public.user_locations where user_id=${actor}`;
    await tx`delete from public.locations where id=${branch}`;
    await tx`delete from public.profiles where id=${actor}`;
    await tx`delete from auth.users where id=${actor}`;
  });
  await sql.end();
}
