import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import postgres from 'postgres';

// Deliberately accepts no credentials, URL or container override. Never loads .env.
assert.match(execFileSync('docker',['port','supabase_db_lanflow-badge-1224','5432/tcp'],{encoding:'utf8',windowsHide:true}),/:59622(?:\r?\n|$)/);
const connect = () => postgres('postgresql://postgres:postgres@127.0.0.1:59622/postgres', { max: 6, prepare: false, onnotice: () => {} });
let sql = connect();
const directory = 'output/actionable-badge-1224';
fs.mkdirSync(directory, { recursive: true });
const actor = 'ba010000-0000-4000-8000-000000000001';
const index = fs.readFileSync('supabase/migrations/20261224030000_actionable_badge_pending_index.sql','utf8');
const report = { machine: { cpu: os.cpus()[0].model, logicalCpus: os.cpus().length, memory: os.totalmem() }, fixtures: [] };
const mode = process.argv[2] ?? 'baseline';
assert.ok(['baseline','index'].includes(mode));
const postgresCold=process.argv.includes('--postgres-cold');
const coldOnly=process.argv.includes('--cold-only');
assert.ok(!coldOnly||postgresCold,'Cold-only requires a PostgreSQL restart');
report.cacheProtocol=postgresCold?'PostgreSQL restarted per fixture; OS cache retained':'No restart; first after ANALYZE is not cold';
const percentile = (xs,p) => [...xs].sort((a,b)=>a-b)[Math.ceil(xs.length*p)-1];
const summary = samples => {
  if(samples.length===0) return {samples:0,failures:0};
  const passed = samples.filter(s=>s.ok).map(s=>s.ms);
  return { samples:samples.length, failures:samples.length-passed.length, p50:percentile(passed,.5), p95:percentile(passed,.95), max:Math.max(...passed) };
};
async function sample(query) {
  const start=performance.now();
  try {
    return await sql.begin(async tx => {
      await tx.unsafe("set local statement_timeout='8s'; set local role authenticated");
      await tx`select set_config('request.jwt.claim.sub',${actor},true)`;
      const [result]=await tx.unsafe(`explain(analyze,buffers,format json) ${query}`);
      const plan=result['QUERY PLAN'][0];
      return {ok:true,ms:plan['Execution Time'],wallMs:performance.now()-start,plan};
    });
  } catch(e) { return {ok:false,ms:performance.now()-start,code:e.code,message:e.message}; }
}
try {
  const [identity]=await sql`select current_database() db, inet_server_addr()::text address, version()`;
  assert.equal(identity.db,'postgres');
  const [marker]=await sql`select count(*)::int n from supabase_migrations.schema_migrations where version='20261224020000'`;
  assert.equal(marker.n,1,'Fresh migrations must be installed');
  report.database=identity;
  report.settings=await sql`select name,setting from pg_settings where name in ('jit','jit_above_cost','work_mem','max_parallel_workers_per_gather','shared_buffers','plan_cache_mode')`;
  if(mode==='baseline') await sql.unsafe(fs.readFileSync('scripts/fixtures/actionable-badge-performance.sql','utf8'));
  if(mode==='baseline') await sql.unsafe('drop index if exists private.rubber_queue_actionable');
  if(mode==='index') {
    const started=performance.now(); await sql.unsafe(index); report.indexBuildMs=performance.now()-started;
  }
  const [definition]=await sql`select prosrc from pg_proc where oid='public.get_actionable_badge_counts_before_rex_payment()'::regprocedure`;
  const helperQuery=definition.prosrc.trim().replace(/;$/,'');
  // EXPLAIN the helper body as the function owner to expose nested loops, not just Function Scan.
  async function helperPlan() {
    return sql.begin(async tx=>{
      await tx.unsafe("set local statement_timeout='8s'");
      await tx`select set_config('request.jwt.claim.sub',${actor},true)`;
      const [r]=await tx.unsafe(`explain(analyze,buffers,format json) ${helperQuery}`);
      return r['QUERY PLAN'][0];
    });
  }
  for(const [done,pending] of [[30000,0],[100000,100],[30000,1000]]) {
    await sql.unsafe('truncate private.rubber_queue_jobs cascade');
    await sql.unsafe(`insert into private.rubber_queue_jobs(command_id,location_id,actor_user_id,client_temp_id,action,fingerprint,payload,policy,state,product_type,next_attempt_at,completed_at)
      select ('ba050000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
      ('ba020000-0000-4000-8000-'||lpad((1+(n-1)%6)::text,12,'0'))::uuid,'${actor}',
      case when n>${done} and (n-${done})%10=0 then 'badge-bill-'||(1+(n-${done}-1)%600) else 'badge-job-'||n end,
      'create','synthetic','{}','{}',case when n<=${done} then 'done' else (array['queued','retry_wait','paused','correction_required'])[1+(n-${done}-1)%4] end,
      (array['rubber','cassava','dried_cassava'])[1+((n-1)/6)%3],now()+interval '1 day',case when n<=${done} then now() end
      from generate_series(1,${done+pending}) n`);
    await sql.unsafe('analyze private.rubber_queue_jobs; analyze public.rubber_bills; analyze public.rubber_bill_items; analyze public.rubber_bill_approval_requests');
    const expected = new Map();
    for(let branch=1;branch<=6;branch++) expected.set(`ba020000-0000-4000-8000-${String(branch).padStart(12,'0')}:rubber`,200);
    for(let n=done+1;n<=done+pending;n++) {
      const p=n-done, branch=1+(n-1)%6, bill=1+(p-1)%600;
      if(p%10===0 && branch===1+(bill-1)%6) continue;
      const product=['rubber','cassava','dried-cassava'][Math.floor((n-1)/6)%3];
      const key=`ba020000-0000-4000-8000-${String(branch).padStart(12,'0')}:${product}`;
      expected.set(key,(expected.get(key)??0)+1);
    }
    const counts = await sql.begin(async tx=>{
      await tx.unsafe("set local role authenticated");
      await tx`select set_config('request.jwt.claim.sub',${actor},true)`;
      return tx`select * from public.get_actionable_badge_counts() order by location_id,module_id`;
    });
    assert.deepEqual(counts.map(r=>[`${r.location_id}:${r.module_id}`,Number(r.item_count)]),[...expected].sort((a,b)=>a[0].localeCompare(b[0])),'Full RPC must match the synthetic business oracle');
    if(postgresCold) {
      await sql.end();
      execFileSync('docker',['restart','supabase_db_lanflow-badge-1224'],{windowsHide:true});
      let ready=false;
      for(let attempt=0;attempt<60;attempt++) {
        try {
          execFileSync('docker',['exec','supabase_db_lanflow-badge-1224','pg_isready','-U','postgres','-d','postgres'],{windowsHide:true,stdio:'ignore'});
          ready=true;break;
        } catch { await new Promise(resolve=>setTimeout(resolve,250)); }
      }
      assert.ok(ready,'Dedicated PostgreSQL did not become ready after restart');
      sql=connect();
    }
    const fixture={done,pending,firstAfterAnalyze:await sample('select * from public.get_actionable_badge_counts()'),postgresCold,single:[],parallel:[]};
    fixture.counts=counts; fixture.businessOraclePassed=true;
    // First sample is not claimed to be disk-cold: shared OS/PostgreSQL caches are retained.
    for(let i=0;i<(coldOnly?0:3);i++) await sample('select * from public.get_actionable_badge_counts()');
    for(let i=0;i<(coldOnly?0:30);i++) fixture.single.push(await sample('select * from public.get_actionable_badge_counts()'));
    for(let i=0;i<(coldOnly?0:8);i++) fixture.parallel.push(...await Promise.all(Array.from({length:4},()=>sample('select * from public.get_actionable_badge_counts()'))));
    try { fixture.helperPlan=await helperPlan(); } catch(e) { fixture.helperError={code:e.code,message:e.message}; }
    fixture.singleSummary=summary(fixture.single); fixture.parallelSummary=summary(fixture.parallel);
    fixture.waits=await sql`select wait_event_type,wait_event,count(*)::int sessions from pg_stat_activity where datname=current_database() and backend_type='client backend' group by wait_event_type,wait_event`;
    fixture.indexBytes=Number((await sql`select coalesce(pg_relation_size(to_regclass('private.rubber_queue_actionable')),0)::text bytes`)[0].bytes);
    report.fixtures.push(fixture);
    fs.writeFileSync(`${directory}/${mode}${coldOnly?'-cold':''}.json`,JSON.stringify(report,null,2));
    console.log(JSON.stringify({mode,done,pending,single:fixture.singleSummary,parallel:fixture.parallelSummary}));
    if(coldOnly) assert.equal(fixture.firstAfterAnalyze.ok,true,'Cold query must run after database readiness');
    if(mode!=='baseline'&&!coldOnly) {
      assert.equal(fixture.singleSummary.failures+fixture.parallelSummary.failures,0,'No failed or timed-out samples');
      if(pending<=100) {
        assert.ok(fixture.singleSummary.p95<=1000 && fixture.singleSummary.max<2000,'Normal fixture single-reader gate');
        assert.ok(fixture.parallelSummary.p95<=1000 && fixture.parallelSummary.max<2000,'Normal fixture four-reader gate');
      }
    }
  }
} finally { await sql.end(); }
