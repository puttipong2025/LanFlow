-- Completed cancellation details are temporary; their decision identities are not.
create table private.rex_payment_cancel_results (
  request_id uuid primary key,
  location_id uuid not null,
  request_status text not null check (request_status in ('approved','rejected'))
);
alter table private.rex_payment_cancel_results enable row level security;
revoke all on private.rex_payment_cancel_results from public, anon, authenticated, service_role;

create index rex_payment_cancel_history_cleanup
  on public.rubber_export_payment_cancel_requests(decided_at,id)
  where request_status in ('approved','rejected');

-- A small traversal cursor lets bounded ticks pass busy branches, then retry.
create table private.rex_payment_cancel_retention_scan (
  singleton boolean primary key default true check (singleton),
  after_decided_at timestamptz,
  after_id uuid,
  check ((after_decided_at is null) = (after_id is null))
);
alter table private.rex_payment_cancel_retention_scan enable row level security;
revoke all on private.rex_payment_cancel_retention_scan from public, anon, authenticated, service_role;

create view private.expired_rex_payment_cancels with (security_invoker = true) as
select id, location_id, decided_at from public.rubber_export_payment_cancel_requests
where request_status in ('approved','rejected');
revoke all on private.expired_rex_payment_cancels from public, anon, authenticated, service_role;

create function private.cleanup_rex_payment_cancel_history(p_days integer,p_batch_size integer)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  cutoff_at timestamptz;
  after_at timestamptz;
  after_id uuid;
  last_at timestamptz;
  last_id uuid;
  candidate record;
  locked public.rubber_export_payment_cancel_requests;
  deleted bigint := 0;
  affected bigint;
  previous text := current_setting('app.rex_cancel_history_cleanup',true);
begin
  if p_days is null or p_days not between 1 and 365 then raise exception 'HISTORY_RETENTION_INVALID'; end if;
  if p_batch_size is null or p_batch_size not between 1 and 5000 then raise exception 'HISTORY_RETENTION_BATCH_INVALID'; end if;
  cutoff_at := private.history_retention_cutoff_date(p_days)::timestamp at time zone 'Asia/Bangkok';
  select s.after_decided_at,s.after_id into after_at,after_id
    from private.rex_payment_cancel_retention_scan s where singleton;
  for candidate in
    with candidates as not materialized (
      select * from private.expired_rex_payment_cancels where decided_at < cutoff_at
    ), scan_window as (
      (select * from candidates where after_id is null or (decided_at,id) > (after_at,after_id)
        order by decided_at,id limit p_batch_size)
      union all
      (select * from candidates where (decided_at,id) <= (after_at,after_id)
        order by decided_at,id limit p_batch_size)
    )
    select * from scan_window
    order by case when after_id is null or (decided_at,id) > (after_at,after_id) then 0 else 1 end,
      decided_at,id limit p_batch_size
  loop
    -- Advance even if contested, so a later tick can reach another branch.
    last_at:=candidate.decided_at;
    last_id:=candidate.id;
    if not pg_try_advisory_xact_lock(hashtextextended(candidate.location_id::text,0)) then continue; end if;
    select * into locked from public.rubber_export_payment_cancel_requests
      where id=candidate.id for update skip locked;
    if not found or locked.location_id<>candidate.location_id then continue; end if;
    if not exists(select 1 from private.expired_rex_payment_cancels
      where id=locked.id and decided_at<cutoff_at) then continue; end if;
    insert into private.rex_payment_cancel_results values(locked.id,locked.location_id,locked.request_status);
    perform set_config('app.rex_cancel_history_cleanup','on',true);
    delete from public.rubber_export_payment_cancel_requests where id=locked.id;
    get diagnostics affected = row_count;
    deleted := deleted+affected;
    perform set_config('app.rex_cancel_history_cleanup',coalesce(previous,''),true);
  end loop;
  if last_id is not null then
    insert into private.rex_payment_cancel_retention_scan values(true,last_at,last_id)
      on conflict(singleton) do update set after_decided_at=excluded.after_decided_at,after_id=excluded.after_id;
  end if;
  return deleted;
end $$;
revoke all on function private.cleanup_rex_payment_cancel_history(integer,integer)
  from public, anon, authenticated, service_role;

-- Same authorization and branch fence for live requests and compact results.
create or replace function public.decide_rubber_export_payment_cancel(p_request_id uuid,p_decision text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.rubber_export_payment_cancel_requests; p public.rubber_export_payments;
  actor text; loc uuid; outcome text;
begin
  if not private.can_delete_reports() then raise exception 'REX_FORBIDDEN: ไม่มีสิทธิ์อนุมัติ'; end if;
  if p_decision is null or p_decision not in ('approved','rejected') then raise exception 'REX_INVALID: คำตัดสินไม่ถูกต้อง'; end if;
  select location_id into loc from public.rubber_export_payment_cancel_requests where id=p_request_id;
  if loc is null then select location_id into loc from private.rex_payment_cancel_results where request_id=p_request_id; end if;
  if loc is null then raise exception 'REX_NOT_FOUND: ไม่พบคำขอ'; end if;
  perform private.lock_report_locations(array[loc]);
  if not private.can_delete_reports() then raise exception 'REX_FORBIDDEN: ไม่มีสิทธิ์อนุมัติ'; end if;
  -- Cleanup may have committed while this caller was waiting for the branch.
  select * into r from public.rubber_export_payment_cancel_requests where id=p_request_id;
  if r.id is null then
    select request_status into outcome from private.rex_payment_cancel_results where request_id=p_request_id;
    if outcome is null then raise exception 'REX_NOT_FOUND: ไม่พบคำขอ'; end if;
  elsif r.request_status<>'pending' then outcome:=r.request_status;
  end if;
  if outcome is not null then
    if outcome=p_decision then return jsonb_build_object('id',p_request_id,'status',outcome); end if;
    raise exception 'REX_CONFLICT: คำขอสิ้นสุดแล้ว';
  end if;
  p:=private.lock_rubber_export_payment(r.export_id);
  select * into r from public.rubber_export_payment_cancel_requests where id=p_request_id for update;
  if r.request_status<>'pending' or p.payment_status<>'paid' or p.revision<>r.payment_revision then
    raise exception 'REX_CONFLICT: รายการเปลี่ยนแล้ว กรุณาโหลดใหม่'; end if;
  if private.active_report_no('rubber_export',r.export_id) is not null then
    perform private.raise_report_lock(private.active_report_no('rubber_export',r.export_id)); end if;
  select name into actor from public.profiles where id=auth.uid();
  update public.rubber_export_payment_cancel_requests set request_status=p_decision,decided_by_user_id=auth.uid(),
    decided_by_name=actor,decided_at=clock_timestamp() where id=r.id;
  if p_decision='approved' then
    update public.rubber_export_payments set payment_status='pending',revision=revision+1,pending_at=clock_timestamp(),
      paid_at=null,paid_by_user_id=null,paid_by_name=null where export_id=r.export_id;
  end if;
  return jsonb_build_object('id',r.id,'status',p_decision);
end $$;

-- Only the private worker's deletion of expired terminal details is maintenance.
-- Pending deletes and every financial INSERT/UPDATE still use the full guard.
do $migration$
declare body text; changed text;
begin
  body:=pg_get_functiondef('private.guard_cash_count_movement()'::regprocedure);
  changed:=replace(body,'begin'||chr(10)||'  for j in', $sql$begin
  if tg_table_name='rubber_export_payment_cancel_requests' and tg_op='DELETE'
    and current_setting('app.rex_cancel_history_cleanup',true)='on' then
    if old.request_status in ('approved','rejected') and old.decided_at <
      private.history_retention_cutoff_date()::timestamp at time zone 'Asia/Bangkok'
      and exists(select 1 from private.rex_payment_cancel_results where request_id=old.id
        and location_id=old.location_id and request_status=old.request_status) then
      perform private.lock_report_locations(array[old.location_id]);
      return old;
    end if;
  end if;
  for j in$sql$);
  if changed=body then raise exception 'REX_RETENTION_MOVEMENT_PATCH_FAILED'; end if;
  execute changed;

  body:=pg_get_functiondef('private.history_retention_preview_rows(integer)'::regprocedure);
  changed:=replace(body,'), keys(group_key)', $sql$
    union all
    select 'rubber_export_payment_cancel_requests', (r.decided_at at time zone 'Asia/Bangkok')::date
    from private.expired_rex_payment_cancels r, bounds where r.decided_at<cutoff_at
  ), keys(group_key)$sql$);
  changed:=replace(changed,'(''abandoned_cash_count_rounds'')',
    '(''abandoned_cash_count_rounds''), (''rubber_export_payment_cancel_requests'')');
  if changed=body or strpos(changed,'select ''rubber_export_payment_cancel_requests'',')=0
    or strpos(changed,'(''rubber_export_payment_cancel_requests'')')=0 then raise exception 'REX_RETENTION_PREVIEW_PATCH_FAILED'; end if;
  execute changed;

  body:=pg_get_functiondef('private.history_retention_has_work(integer)'::regprocedure);
  changed:=replace(body,'or private.cash_count_retention_has_work(p_days)',
    'or exists(select 1 from private.expired_rex_payment_cancels,bounds where decided_at<cutoff_at)
    or private.cash_count_retention_has_work(p_days)');
  if changed=body then raise exception 'REX_RETENTION_WORK_PATCH_FAILED'; end if;
  execute changed;

  body:=pg_get_functiondef('private.cleanup_history_retention(integer)'::regprocedure);
  changed:=replace(body,'v_count := private.cleanup_abandoned_cash_count_rounds(v_days,p_batch_size);',
    'v_count := private.cleanup_rex_payment_cancel_history(v_days,p_batch_size);
    v_counts := v_counts || jsonb_build_object(''rubber_export_payment_cancel_requests'',v_count);
    v_count := private.cleanup_abandoned_cash_count_rounds(v_days,p_batch_size);');
  if changed=body then raise exception 'REX_RETENTION_WORKER_PATCH_FAILED'; end if;
  execute changed;
end $migration$;

alter policy rex_payment_cancel_read on public.rubber_export_payment_cancel_requests
  using (private.is_active_user() and private.can_access_location(location_id)
    and private.history_terminal_row_visible(request_status,decided_at));
notify pgrst,'reload schema';
