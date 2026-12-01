-- Legacy reference details remain readable; mutation RPCs still require a v1 payment row.
do $$ declare body text;
begin
  body:=pg_get_functiondef('public.get_rubber_export_payment_detail(uuid)'::regprocedure);
  body:=replace(body, 'or p.payment_status not in (''pending'',''paid'') or p.export_id is null',
    'or (p.export_id is not null and p.payment_status not in (''pending'',''paid''))');
  body:=replace(body, '''paymentStatus'',p.payment_status,''revision'',p.revision',
    '''paymentStatus'',coalesce(p.payment_status,''legacy''),''revision'',coalesce(p.revision,0)');
  execute body;
end $$;

-- Existing sale/receipt callers may own the REX row before requesting the branch fence.
-- Do not wait on that row while holding the branch fence.
do $$ declare f regprocedure; body text;
begin
  foreach f in array array[
    'private.lock_rubber_export_payment(uuid)'::regprocedure,
    'public.verify_rubber_export_atomic(uuid,numeric,numeric,numeric,text,integer)'::regprocedure
  ] loop
    body:=pg_get_functiondef(f);
    body:=replace(body, 'select * into e from public.rubber_exports where id=p_export_id for update;',
      'begin select * into e from public.rubber_exports where id=p_export_id for update nowait;
       exception when lock_not_available then raise exception ''REX_CONFLICT: รายการกำลังถูกใช้งาน กรุณาลองใหม่''; end;');
    body:=replace(body, 'ไม่มีสิทธิ์ยืนยันข้อมูลส่งออก', 'ไม่มีสิทธิ์ตรวจสอบรายการส่งออกของสาขานี้');
    execute body;
  end loop;
end $$;

alter function public.get_actionable_badge_counts() rename to get_actionable_badge_counts_before_rex_payment;
create function public.get_actionable_badge_counts() returns table(location_id uuid,module_id text,item_count bigint)
language sql stable security definer set search_path='' as $$
  with counts as (
    select * from public.get_actionable_badge_counts_before_rex_payment()
    union all
    select p.location_id,'cash',count(*) from public.rubber_export_payments p
    join public.locations l on l.id=p.location_id and l.is_active
    where p.payment_status='pending' and private.is_active_user() and private.can_access_location(p.location_id)
    group by p.location_id
    union all
    select r.location_id,'cash',count(*) from public.rubber_export_payment_cancel_requests r
    join public.locations l on l.id=r.location_id and l.is_active
    where r.request_status='pending' and private.can_delete_reports() and private.can_access_location(r.location_id)
    group by r.location_id
  ) select counts.location_id,counts.module_id,sum(counts.item_count)::bigint from counts
    group by counts.location_id,counts.module_id;
$$;
revoke all on function public.get_actionable_badge_counts_before_rex_payment() from public,anon,authenticated;
revoke all on function public.get_actionable_badge_counts() from public,anon;
grant execute on function public.get_actionable_badge_counts() to authenticated;
notify pgrst,'reload schema';
