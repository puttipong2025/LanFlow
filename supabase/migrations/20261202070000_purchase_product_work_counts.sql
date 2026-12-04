-- Navigation counts and retained deletion records keep their product identity.
alter table public.document_deletion_audits add column product_type text not null default 'rubber'
  check(product_type in ('rubber','cassava'));
create function private.assign_deleted_purchase_product() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.document_kind='rubber_export' then
    select coalesce((select product_type from public.rubber_exports where id=new.source_id),private.purchase_product()) into new.product_type;
  end if;
  return new;
end $$;
create trigger deleted_purchase_product before insert on public.document_deletion_audits
 for each row execute function private.assign_deleted_purchase_product();
revoke all on function private.assign_deleted_purchase_product() from public,anon,authenticated;

do $$ declare body text; f text; begin
  foreach f in array array['public.save_rubber_bill_date_approval_setting(boolean)',
    'public.save_rubber_price_allowance_auto_reset(boolean,boolean)'] loop
    body:=pg_get_functiondef(f::regprocedure);
    body:=replace(body,'where id = true','where id = true and product_type=''rubber''');
    execute body;
  end loop;
  body:=replace(pg_get_functiondef('public.get_actionable_badge_counts_before_withdrawal_adjustments()'::regprocedure),E'\r','');
  body:=replace(body,$seam$select al.location_id, 'rubber'::text module_id$seam$,
    $seam$select al.location_id, case when coalesce(source_b.product_type,source_r.product_type,'rubber')='cassava' then 'cassava' else 'rubber' end module_id$seam$);
  body:=replace(body,'cross join lateral private.rubber_bill_current_work_items(al.location_id) w',
    'cross join lateral private.rubber_bill_current_work_items(al.location_id) w
     left join public.rubber_bills source_b on source_b.id=w.bill_id
     left join public.rubber_bill_approval_requests source_r on ''approval:''||source_r.id::text=w.work_identity');
  body:=regexp_replace(body,'group by al.location_id',
    'group by al.location_id,coalesce(source_b.product_type,source_r.product_type,''rubber'')');
  body:=replace(body,$seam$select e.location_id, 'rubber-export', count(*)$seam$,
    $seam$select e.location_id, case when e.product_type='cassava' then 'cassava-export' else 'rubber-export' end, count(*)$seam$);
  body:=replace(body,'group by e.location_id','group by e.location_id,e.product_type');
  execute body;
  body:=pg_get_functiondef('public.get_actionable_badge_counts_before_rex_payment()'::regprocedure);
  body:=replace(body,$seam$select j.location_id,'rubber'::text,count(*)$seam$,
    $seam$select j.location_id,case when j.product_type='cassava' then 'cassava' else 'rubber' end,count(*)$seam$);
  body:=replace(body,'group by j.location_id','group by j.location_id,j.product_type');
  execute body;
end $$;

-- Extend the current digest/catalog; do not add a second scheduler or send from this migration.
insert into public.telegram_badge_catalog(badge_key,module_name,status_label,sort_order) values
 ('cassava_bill_approval_pending','บิลมันสำปะหลัง','รออนุมัติ',11),
 ('cassava_export_draft','ส่งออกมันสำปะหลัง','ฉบับร่าง',101);
do $$ declare body text; begin
  body:=replace(pg_get_functiondef('public.get_telegram_badge_counts_before_branch_receipt()'::regprocedure),E'\r','');
  body:=replace(body,$seam$select 'rubber_bill_approval_pending'::text badge_key,$seam$,
    $seam$select case when r.product_type='cassava' then 'cassava_bill_approval_pending' else 'rubber_bill_approval_pending' end badge_key,$seam$);
  body:=replace(body,$seam$from public.rubber_bill_approval_requests r
    left join public.locations l on l.id = r.location_id
    where r.request_status = 'pending'
    group by r.location_id, coalesce(l.name, 'ส่วนกลาง')$seam$,
    $seam$from public.rubber_bill_approval_requests r
    left join public.locations l on l.id = r.location_id
    where r.request_status = 'pending'
    group by r.location_id, r.product_type, coalesce(l.name, 'ส่วนกลาง')$seam$);
  body:=replace(body,$seam$select 'rubber_export_draft',$seam$,
    $seam$select case when e.product_type='cassava' then 'cassava_export_draft' else 'rubber_export_draft' end,$seam$);
  body:=replace(body,$seam$group by e.location_id, coalesce(l.name, 'ส่วนกลาง')$seam$,
    $seam$group by e.location_id,e.product_type, coalesce(l.name, 'ส่วนกลาง')$seam$);
  execute body;
end $$;
