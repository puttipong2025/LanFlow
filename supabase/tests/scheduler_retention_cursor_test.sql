begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();

-- A real worker call against the extension table. Isolate history inside this
-- rolled-back fixture so both seeded Local and fresh CI exercise the same tail.
delete from cron.job_run_details;
insert into public.history_retention_settings(singleton,retention_days) values(true,10)
on conflict(singleton) do update set retention_days=excluded.retention_days;
delete from private.scheduler_history_cleanup_status;
insert into private.scheduler_history_cleanup_status(
  singleton,checked_at,retention_days,deleted_count,scan_after_runid
) values(true,now(),10,0,100);
insert into cron.job_run_details(runid,status,start_time,end_time,username) values
  (1,'succeeded',now()-interval '40 days',now()-interval '40 days','postgres'),
  (2,'failed',now()-interval '40 days',now()-interval '40 days','postgres'),
  (3,'running',now()-interval '40 days',null,'postgres'),
  (4,'succeeded',private.history_retention_cutoff_date(10)::timestamp at time zone 'Asia/Bangkok',now(),'postgres'),
  (100,'succeeded',now(),now(),'postgres');

-- At least one full batch arrives before every tick. Wrapping only on an empty
-- or short scan still starves old rows when incoming batches are always full.
do $$ begin
  for tick in 1..8 loop
    insert into cron.job_run_details(runid,status,start_time,end_time,username)
      select 100+2*tick-offset_id,'succeeded',now(),now(),'postgres'
      from generate_series(0,1) offset_id;
    perform private.cleanup_scheduler_history(2);
  end loop;
end $$;
select extensions.is((select count(*)::int from cron.job_run_details where runid in (1,2)),0,
  'expired rows are revisited while a full batch of new cron rows arrives every tick');
select extensions.ok(exists(select 1 from cron.job_run_details where runid=3),
  'a nonterminal old run is preserved');
select extensions.ok(exists(select 1 from cron.job_run_details where runid=4),
  'the strict Bangkok retention boundary is preserved');
select extensions.is((select count(*)::int from cron.job_run_details where runid>=100),17,
  'recent terminal rows are preserved');
select extensions.is((select error_code from private.scheduler_history_cleanup_status),null,
  'normal cursor rollover has no error');

delete from cron.job_run_details;
delete from private.scheduler_history_cleanup_status;
insert into cron.job_run_details(runid,status,start_time,end_time,username)
select i,'succeeded',now()-interval '40 days',now()-interval '40 days','postgres'
from generate_series(1,5) i;
select extensions.is(private.cleanup_scheduler_history(2),2,'one tick deletes at most its row budget');
select extensions.is((select count(*)::int from cron.job_run_details),3,'the remaining backlog waits for later ticks');
select extensions.is(private.cleanup_scheduler_history(2),2,'the next tick advances through the same cycle');
select extensions.is(private.cleanup_scheduler_history(2),1,'the short tail completes the cycle');
select extensions.is(private.cleanup_scheduler_history(2),0,'an empty history is a successful no-op');
select extensions.is((select scan_after_runid from private.scheduler_history_cleanup_status),null::bigint,
  'an exhausted cursor is reset');
select extensions.throws_ok('select private.cleanup_scheduler_history(0)',
  'P0001','HISTORY_RETENTION_BATCH_INVALID','invalid scan budgets remain rejected');

-- A shortened retention policy must revisit rows behind a live cursor.
insert into cron.job_run_details(runid,status,start_time,end_time,username) values
  (1,'succeeded',now()-interval '20 days',now()-interval '20 days','postgres'),
  (100,'succeeded',now(),now(),'postgres');
update private.scheduler_history_cleanup_status set retention_days=30,scan_after_runid=100;
select extensions.is(private.cleanup_scheduler_history(2),1,
  'shortening retention revisits newly eligible history behind the cursor');
select extensions.ok(not exists(select 1 from cron.job_run_details where runid=1),
  'the newly expired run is deleted');
select extensions.ok(not has_function_privilege('authenticated','private.cleanup_scheduler_history(integer)','execute'),
  'browser callers cannot invoke the private worker');

-- A missing high-water row cannot keep the scanner on an exhausted tail.
delete from cron.job_run_details;
insert into cron.job_run_details(runid,status,start_time,end_time,username) values
  (1,'succeeded',now()-interval '40 days',now()-interval '40 days','postgres'),
  (100,'succeeded',now(),now(),'postgres'),(102,'succeeded',now(),now(),'postgres');
update private.scheduler_history_cleanup_status set retention_days=10,scan_after_runid=100,scan_through_runid=101;
select extensions.is(private.cleanup_scheduler_history(2),0,'a concurrently removed cycle boundary completes without a deletion');
select extensions.is((select scan_through_runid from private.scheduler_history_cleanup_status),null::bigint,
  'an empty tail clears the vanished high-water mark');
select extensions.is(private.cleanup_scheduler_history(2),1,'the next cycle revisits old history after a boundary disappears');
select extensions.ok(not exists(select 1 from cron.job_run_details where runid=1),'the expired run is not stranded behind the missing boundary');
select * from extensions.finish();
rollback;
