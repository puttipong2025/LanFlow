-- Preparation rounds are temporary; real count documents and evidence are not.
create view private.abandoned_cash_count_rounds with (security_invoker = true) as
select s.id, s.location_id,
  case when s.status = 'cancelled' then s.ended_at else s.expires_at end as finished_at
from public.cash_count_sessions s
where s.status in ('active', 'cancelled', 'expired')
  and not exists (select 1 from public.cash_counts c where c.session_id = s.id)
  and not exists (select 1 from public.cash_count_bank_evidence e where e.session_id = s.id);
revoke all on private.abandoned_cash_count_rounds from public, anon, authenticated;

create index cash_count_sessions_history_cleanup on public.cash_count_sessions
  ((case when status = 'cancelled' then ended_at else expires_at end), id)
where status in ('active', 'cancelled', 'expired');

-- One bounded traversal cursor, not another job or scheduler. Advancing past
-- locked rows lets later ticks reach other branches, then wrap and retry.
create table private.cash_count_retention_scan (
  singleton boolean primary key default true check (singleton),
  after_id uuid
);
alter table private.cash_count_retention_scan enable row level security;
revoke all on private.cash_count_retention_scan from public, anon, authenticated;

create function private.cash_count_retention_has_work(p_days integer)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.abandoned_cash_count_rounds
      where finished_at < private.history_retention_cutoff_date(p_days)::timestamp at time zone 'Asia/Bangkok')
    or exists (select 1 from public.cash_count_sessions s
      where s.status = 'active' and s.expires_at <= now()
        and not exists (select 1 from public.cash_counts c where c.session_id = s.id))
$$;
revoke all on function private.cash_count_retention_has_work(integer) from public, anon, authenticated;

create function private.cleanup_abandoned_cash_count_rounds(p_days integer, p_batch_size integer)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_after uuid;
  v_last uuid;
  v_cutoff timestamptz;
  v_candidate record;
  v_session public.cash_count_sessions%rowtype;
  v_deleted bigint := 0;
  v_count bigint;
begin
  if p_days is null or p_days not between 1 and 365 then raise exception 'HISTORY_RETENTION_INVALID'; end if;
  if p_batch_size is null or p_batch_size not between 1 and 5000 then raise exception 'HISTORY_RETENTION_BATCH_INVALID'; end if;
  v_cutoff := private.history_retention_cutoff_date(p_days)::timestamp at time zone 'Asia/Bangkok';
  -- The shared app-worker advisory/settings locks serialize this cursor.
  select after_id into v_after from private.cash_count_retention_scan where singleton;
  for v_candidate in
    with candidates as not materialized (
      select s.id, s.location_id from public.cash_count_sessions s
      where not exists (select 1 from public.cash_counts c where c.session_id = s.id)
        and ((s.status = 'active' and s.expires_at <= now())
          or exists (select 1 from private.abandoned_cash_count_rounds r
            where r.id = s.id and r.finished_at < v_cutoff))
    ), scan_window as (
      (select * from candidates where v_after is null or id > v_after order by id limit p_batch_size)
      union all
      (select * from candidates where id <= v_after order by id limit p_batch_size)
    )
    select * from scan_window
    order by case when v_after is null or id > v_after then 0 else 1 end, id
    limit p_batch_size
  loop
    v_last := v_candidate.id;
    -- Same key/order as lock_report_locations: branch before session. A row
    -- SKIP LOCKED cannot by itself skip a busy branch advisory lock.
    if not pg_try_advisory_xact_lock(hashtextextended(v_candidate.location_id::text, 0)) then continue; end if;
    select * into v_session from public.cash_count_sessions
      where id = v_candidate.id for update skip locked;
    if not found or v_session.status = 'submitted' then continue; end if;
    if exists (select 1 from public.cash_counts where session_id = v_session.id) then continue; end if;
    if v_session.status = 'active' and v_session.expires_at <= clock_timestamp() then
      update public.cash_count_sessions set status = 'expired', ended_at = expires_at where id = v_session.id;
    end if;
    -- The parent row lock serializes FK inserts from late OCR/evidence writes.
    -- Recheck dependencies after locking; never delete child evidence.
    delete from public.cash_count_sessions s
    where s.id = v_session.id and s.status in ('cancelled', 'expired')
      and exists (select 1 from private.abandoned_cash_count_rounds r
        where r.id = s.id and r.finished_at < v_cutoff);
    get diagnostics v_count = row_count;
    v_deleted := v_deleted + v_count;
  end loop;
  insert into private.cash_count_retention_scan(singleton, after_id) values(true, v_last)
  on conflict(singleton) do update set after_id = excluded.after_id;
  return v_deleted;
end $$;
revoke all on function private.cleanup_abandoned_cash_count_rounds(integer,integer) from public, anon, authenticated;

-- Extend current contracts without replacing their Scheduler isolation or
-- nullable preview. Fail rather than silently patch an unexpected definition.
do $migration$
declare body text; changed text;
begin
  body := pg_get_functiondef('private.history_retention_preview_rows(integer)'::regprocedure);
  changed := replace(body, '), keys(group_key)', $sql$
    union all
    select 'abandoned_cash_count_rounds', (r.finished_at at time zone 'Asia/Bangkok')::date
    from private.abandoned_cash_count_rounds r, bounds where r.finished_at < cutoff_at
  ), keys(group_key)$sql$);
  changed := replace(changed, '(''scheduler_run_history''), (''cleanup_run_history''), (''sync_queue_history'')',
    '(''scheduler_run_history''), (''cleanup_run_history''), (''sync_queue_history''), (''abandoned_cash_count_rounds'')');
  if changed = body or strpos(changed, 'select ''abandoned_cash_count_rounds'',') = 0
    or strpos(changed, '(''abandoned_cash_count_rounds'')') = 0 then raise exception 'CASH_RETENTION_PREVIEW_PATCH_FAILED'; end if;
  execute changed;

  body := pg_get_functiondef('private.history_retention_has_work(integer)'::regprocedure);
  changed := replace(body, 'or exists (select 1 from public.admin_account_audit_logs where status',
    'or private.cash_count_retention_has_work(p_days)
    or exists (select 1 from public.admin_account_audit_logs where status');
  if changed = body then raise exception 'CASH_RETENTION_WORK_PATCH_FAILED'; end if;
  execute changed;

  body := pg_get_functiondef('private.cleanup_history_retention(integer)'::regprocedure);
  changed := replace(body, 'v_count := private.compact_rubber_queue_history(v_days,p_batch_size);',
    'v_count := private.cleanup_abandoned_cash_count_rounds(v_days,p_batch_size);
    v_counts := v_counts || jsonb_build_object(''abandoned_cash_count_rounds'',v_count);
    v_count := private.compact_rubber_queue_history(v_days,p_batch_size);');
  if changed = body then raise exception 'CASH_RETENTION_WORKER_PATCH_FAILED'; end if;
  execute changed;
end $migration$;
