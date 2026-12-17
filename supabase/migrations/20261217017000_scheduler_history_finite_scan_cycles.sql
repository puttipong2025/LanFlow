-- New cron rows must not move the end of an in-progress retention scan.
-- Keep a finite high-water mark for each cycle, including full-batch tails.
alter table private.scheduler_history_cleanup_status add column scan_through_runid bigint;

do $$ begin
  if to_regprocedure('private.cleanup_scheduler_history(integer)') is null then
    raise exception 'Scheduler history worker must exist before fixing its cursor';
  end if;
end $$;

create or replace function private.cleanup_scheduler_history(p_batch_size integer default 1000)
returns integer language plpgsql security definer set search_path='' set lock_timeout='2s'
as $function$
declare
  v_cutoff_at timestamptz;
  v_days integer;
  v_deleted integer := 0;
  v_error_code text;
  v_after bigint;
  v_last bigint;
  v_through bigint;
  v_scanned integer;
  v_previous_days integer;
begin
  if p_batch_size is null or p_batch_size not between 1 and 5000 then
    raise exception 'HISTORY_RETENTION_BATCH_INVALID';
  end if;
  if not pg_try_advisory_xact_lock(hashtextextended('scheduler-history-cleanup',0)) then return 0; end if;
  select retention_days into v_days from public.history_retention_settings where singleton for key share skip locked;
  if not found then return 0; end if;
  v_cutoff_at := private.history_retention_cutoff_date(v_days)::timestamp at time zone 'Asia/Bangkok';
  select scan_after_runid,retention_days,scan_through_runid
  into v_after,v_previous_days,v_through
  from private.scheduler_history_cleanup_status where singleton;
  if v_days < v_previous_days then v_after := null; v_through := null; end if;
  -- Upgrade an existing cursor without losing progress. Future arrivals are
  -- outside this cycle and cannot prevent revisiting older/skipped rows.
  if v_through is null or v_after is null then
    select max(runid) into v_through from cron.job_run_details;
  end if;

  begin
    with scan_window as materialized (
      select runid from cron.job_run_details
      where runid >= coalesce(v_after,'-9223372036854775808'::bigint)
        and runid is distinct from v_after and runid <= v_through
      order by runid limit p_batch_size
    ), doomed as (
      select d.runid from scan_window w cross join lateral (
        select runid from cron.job_run_details
        where runid=w.runid and status in ('succeeded','failed') and start_time<v_cutoff_at
        for update skip locked
      ) d
    ), deleted as (
      delete from cron.job_run_details t using doomed d where t.runid = d.runid returning 1
    )
    select (select max(runid) from scan_window),(select count(*) from deleted),
      (select count(*) from scan_window)
    into v_last,v_deleted,v_scanned;
    -- The high-water row can have been deleted by another maintenance client.
    -- A short/empty window also completes the cycle in that case.
    if v_scanned < p_batch_size or v_last >= v_through then
      v_last := null; v_through := null;
    end if;
  exception when query_canceled or others then
    v_deleted := 0; v_error_code := sqlstate; v_last := v_after;
  end;

  insert into private.scheduler_history_cleanup_status(
    singleton,checked_at,retention_days,deleted_count,error_code,scan_after_runid,scan_through_runid
  ) values(true,clock_timestamp(),v_days,v_deleted,v_error_code,v_last,v_through)
  on conflict(singleton) do update set checked_at=excluded.checked_at,
    retention_days=excluded.retention_days,deleted_count=excluded.deleted_count,
    error_code=excluded.error_code,scan_after_runid=excluded.scan_after_runid,
    scan_through_runid=excluded.scan_through_runid;
  return v_deleted;
end
$function$;
