-- Keep business/replay identities in place; only completed history expires.
alter table private.purchase_correction_results
  add column location_id uuid,
  add column history_purged_at timestamptz,
  alter column actor_id drop not null,
  alter column before_bill drop not null,
  alter column after_bill drop not null,
  alter column audit drop not null;
update private.purchase_correction_results r set location_id=(r.before_bill->>'location_id')::uuid;
alter table private.purchase_correction_results alter column location_id set not null;
alter table private.purchase_cancellations add column history_purged_at timestamptz;
create index purchase_correction_history_expiry on private.purchase_correction_results(created_at,request_id)
  where history_purged_at is null;
create index purchase_cancellation_history_expiry on private.purchase_cancellations(cancelled_at,bill_id)
  where history_purged_at is null;

-- Make the new physical columns explicit for the existing positional writer.
do $$
declare body text; changed text;
begin
  body:=pg_get_functiondef('public.approve_rubber_bill_before_cancellation(uuid)'::regprocedure);
  changed:=replace(body,'insert into private.purchase_correction_results values(p_request_id,after_bill.id,',
    'insert into private.purchase_correction_results(location_id,request_id,bill_id,actor_id,before_bill,after_bill,result,created_at,audit)
     values(after_bill.location_id,p_request_id,after_bill.id,');
  changed:=replace(changed,'(r.before_bill->>''location_id'')::uuid','r.location_id');
  if changed=body or position('values(after_bill.location_id,p_request_id,after_bill.id,' in changed)=0
    or position('r.before_bill->>''location_id''' in changed)>0 then raise exception 'PURCHASE_HISTORY_WRITER_PATCH_FAILED'; end if;
  execute changed;
  body:=pg_get_functiondef('public.approve_rubber_bill_before_commands_20261028010000(uuid)'::regprocedure);
  changed:=replace(body,'approved_at = now()','approved_at = clock_timestamp()');
  if changed=body then raise exception 'PURCHASE_HISTORY_CLOCK_PATCH_FAILED'; end if;
  execute changed;
  body:=pg_get_functiondef('private.complete_purchase_cancellation(uuid)'::regprocedure);
  changed:=replace(body,'approved_at=clock_timestamp()',
    'approved_at=(select cancelled_at from private.purchase_cancellations where request_id=p_request_id)');
  if changed=body then raise exception 'PURCHASE_CANCEL_HISTORY_CLOCK_PATCH_FAILED'; end if;
  execute changed;
  body:=pg_get_functiondef('public.get_purchase_correction_review(uuid)'::regprocedure);
  changed:=replace(body,'if not private.rubber_actor_location(request.location_id) then raise exception ''FORBIDDEN''; end if;',
    'if not private.rubber_actor_location(request.location_id) then raise exception ''FORBIDDEN''; end if;
     if not private.history_terminal_row_visible(request.request_status,request.approved_at) then return null; end if;');
  if changed=body then raise exception 'PURCHASE_HISTORY_REVIEW_PATCH_FAILED'; end if;
  execute changed;
end $$;

create view private.purchase_change_history with (security_invoker=true) as
  select 'correction'::text kind,request_id id,created_at finished_at from private.purchase_correction_results
    where history_purged_at is null
  union all
  select 'cancellation',bill_id,cancelled_at from private.purchase_cancellations
    where history_purged_at is null;
revoke all on private.purchase_change_history from public,anon,authenticated,service_role;

create function private.compact_purchase_change_history(p_days integer,p_batch_size integer) returns bigint
language plpgsql security definer set search_path='' as $$
declare cutoff_at timestamptz; corrections bigint; cancellations bigint;
begin
  if p_days is null or p_days not between 1 and 365 then raise exception 'HISTORY_RETENTION_INVALID'; end if;
  if p_batch_size is null or p_batch_size not between 1 and 5000 then raise exception 'HISTORY_RETENTION_BATCH_INVALID'; end if;
  cutoff_at:=private.history_retention_cutoff_date(p_days)::timestamp at time zone 'Asia/Bangkok';
  -- These rows are terminal results, never the mutable pending request. Only
  -- metadata is changed; business/replay fields are stable, so no branch fence
  -- is required. Row locks serialize compactors without blocking financial work.
  with candidates as (
    select request_id from private.purchase_correction_results
    where history_purged_at is null and created_at<cutoff_at
    order by created_at,request_id limit p_batch_size for update skip locked
  )
  update private.purchase_correction_results r set actor_id=null,before_bill=null,after_bill=null,audit=null,
    history_purged_at=clock_timestamp()
  from candidates c where r.request_id=c.request_id;
  get diagnostics corrections=row_count;
  with candidates as (
    select bill_id from private.purchase_cancellations
    where history_purged_at is null and cancelled_at<cutoff_at
    order by cancelled_at,bill_id limit (p_batch_size-corrections) for update skip locked
  ), compacted as (
    update private.purchase_cancellations r set
      before_bill=(select jsonb_object_agg(key,value) from jsonb_each(r.before_bill)
        where key=any(array['id','bill_date','server_bill_no','local_bill_no','customer_name','customer_class',
          'source_rubber_export_id','bill_type','product_type','net_weight','average_price','net_rubber_value','deduction_total','net_total'])),
      review=jsonb_build_object('inTransfer',r.review->'inTransfer'),history_purged_at=clock_timestamp()
    from candidates c where r.bill_id=c.bill_id returning r.bill_id
  ), transfers as (
    update private.purchase_cancel_transfers t set snapshot='{}' from compacted c where t.bill_id=c.bill_id
  )
  select count(*) into cancellations from compacted;
  return corrections+cancellations;
end $$;
revoke all on function private.compact_purchase_change_history(integer,integer) from public,anon,authenticated,service_role;

-- Extend preview/work checks and the existing resumable worker together. The
-- result table is scanned directly even when its request was already deleted.
do $$
declare body text; changed text;
begin
  body:=pg_get_functiondef('private.history_retention_preview_rows(integer)'::regprocedure);
  changed:=replace(body,'), keys(group_key)', $sql$
    union all
    select 'purchase_change_history', (h.finished_at at time zone 'Asia/Bangkok')::date
    from private.purchase_change_history h,bounds where h.finished_at<cutoff_at
  ), keys(group_key)$sql$);
  changed:=replace(changed,'(''rubber_export_payment_cancel_requests'')',
    '(''rubber_export_payment_cancel_requests''), (''purchase_change_history'')');
  if changed=body or position('(''purchase_change_history'')' in changed)=0 then raise exception 'PURCHASE_HISTORY_PREVIEW_PATCH_FAILED'; end if;
  execute changed;
  body:=pg_get_functiondef('private.history_retention_has_work(integer)'::regprocedure);
  changed:=replace(body,'or private.cash_count_retention_has_work(p_days)',
    'or exists(select 1 from private.purchase_change_history,bounds where finished_at<cutoff_at)
     or private.cash_count_retention_has_work(p_days)');
  if changed=body then raise exception 'PURCHASE_HISTORY_WORK_PATCH_FAILED'; end if;
  execute changed;
  body:=pg_get_functiondef('private.cleanup_history_retention(integer)'::regprocedure);
  changed:=replace(body,'v_count := private.cleanup_rex_payment_cancel_history(v_days,p_batch_size);',
    'v_count := private.compact_purchase_change_history(v_days,p_batch_size);
     v_counts := v_counts || jsonb_build_object(''purchase_change_history'',v_count);
     v_count := private.cleanup_rex_payment_cancel_history(v_days,p_batch_size);');
  if changed=body then raise exception 'PURCHASE_HISTORY_WORKER_PATCH_FAILED'; end if;
  execute changed;
end $$;
notify pgrst,'reload schema';
