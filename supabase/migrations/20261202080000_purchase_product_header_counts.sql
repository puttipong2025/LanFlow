-- One header query for both products, using the existing approval capability and branch scope.
create function public.get_purchase_pending_approval_counts(p_location_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.is_active_user() then raise exception 'FORBIDDEN'; end if;
  return (select jsonb_build_object('rubber',count(*) filter(where r.product_type='rubber'),
    'cassava',count(*) filter(where r.product_type='cassava'))
    from public.rubber_bill_approval_requests r join public.locations l on l.id=r.location_id
    where r.location_id=any(p_location_ids) and r.request_status='pending' and l.is_active
      and public.can_access_location(r.location_id) and private.can_approve_rubber_bills(r.location_id));
end $$;
revoke all on function public.get_purchase_pending_approval_counts(uuid[]) from public,anon;
grant execute on function public.get_purchase_pending_approval_counts(uuid[]) to authenticated;

do $$ declare body text; begin
  body:=pg_get_functiondef('private.create_branch_rubber_receipt(uuid,uuid,numeric)'::regprocedure);
  body:=replace(body,'''ยางคงเหลือภายในสาขา''',
    'case when private.purchase_product()=''cassava'' then ''มันสำปะหลังคงเหลือภายในสาขา'' else ''ยางคงเหลือภายในสาขา'' end');
  body:=replace(body,'''หักมูลค่ายางคงเหลือภายในสาขา''',
    'case when private.purchase_product()=''cassava'' then ''หักมูลค่ามันสำปะหลังคงเหลือภายในสาขา'' else ''หักมูลค่ายางคงเหลือภายในสาขา'' end');
  body:=replace(body,'''รับยางจากสาขา ''',
    'case when private.purchase_product()=''cassava'' then ''รับมันสำปะหลังจากสาขา '' else ''รับยางจากสาขา '' end');
  body:=replace(body,'''หักมูลค่ายางรับจากสาขา ''',
    'case when private.purchase_product()=''cassava'' then ''หักมูลค่ามันสำปะหลังรับจากสาขา '' else ''หักมูลค่ายางรับจากสาขา '' end');
  execute body;
end $$;
