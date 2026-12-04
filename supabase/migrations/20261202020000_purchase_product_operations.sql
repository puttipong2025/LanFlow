-- Product filtering belongs before paging. Financial/history reads intentionally retain both products.
do $$ declare f text; body text; revised text; begin
  foreach f in array array[
    'public.get_rubber_bill_operational_feed_v2(uuid,text,text,text,timestamptz,text,integer)',
    'private.rubber_export_candidates(uuid,uuid[],uuid)',
    'public.get_rubber_export_page_ids(uuid,text,timestamptz,uuid,integer,text,text)',
    'public.get_export_vehicle_weigh_bill_options(uuid,uuid)',
    'public.get_receivable_rubber_exports_page(uuid,text,boolean,timestamptz,uuid,integer)',
    'public.get_receivable_rubber_exports(uuid)',
    'private.create_branch_rubber_receipt(uuid,uuid,numeric)',
    'private.validate_wex_rubber_exports(uuid,uuid,uuid[])'
  ] loop
    body:=pg_get_functiondef(f::regprocedure); revised:=body;
    if f like '%get_rubber_bill_operational_feed%' then
      revised:=replace(revised,'where b.location_id = p_location_id','where b.product_type=(select private.purchase_product()) and b.location_id = p_location_id');
      revised:=replace(revised,'where r.location_id = p_location_id','where r.product_type=(select private.purchase_product()) and r.location_id = p_location_id');
      revised:=replace(revised,'''row_kind'', ''approval_create'',','''row_kind'', ''approval_create'', ''product_type'', r.product_type,');
    elsif f like '%rubber_export_candidates%' then
      revised:=replace(revised,'and b.location_id = p_location_id','and b.product_type=(select private.purchase_product()) and b.location_id = p_location_id');
    elsif f like '%get_rubber_export_page_ids%' or f like '%get_export_vehicle_weigh_bill_options%' then
      revised:=replace(revised,'where e.location_id = p_location_id','where e.product_type=(select private.purchase_product()) and e.location_id = p_location_id');
    elsif f like '%get_receivable_rubber_exports%' then
      revised:=replace(revised,'where e.status = ''verified''','where e.product_type=(select private.purchase_product()) and e.status = ''verified''');
    elsif f like '%create_branch_rubber_receipt%' then
      revised:=replace(revised,'where e.id = p_source_rubber_export_id','where e.product_type=(select private.purchase_product()) and e.id = p_source_rubber_export_id');
    elsif f like '%validate_wex%' then
      revised:=replace(revised,'where e.id = any(v_ids)','where e.product_type=(select private.purchase_product()) and e.id = any(v_ids)');
    end if;
    if revised=body then raise exception 'Purchase product read seam changed: %',f; end if;
    execute revised;
  end loop;
end $$;

do $$ declare body text; begin
  body:=pg_get_functiondef('public.get_rubber_bill_work_counts(uuid)'::regprocedure);
  body:=replace(body,'from private.rubber_bill_current_work_items(p_location_id) w;',
    'from private.rubber_bill_current_work_items(p_location_id) w
     where coalesce((select b.product_type from public.rubber_bills b where b.id=w.bill_id),
       (select r.product_type from public.rubber_bill_approval_requests r where ''approval:''||r.id::text=w.work_identity))
       =(select private.purchase_product());');
  execute body;
end $$;

create function private.guard_wex_purchase_product() returns trigger
language plpgsql security definer set search_path='' as $$
declare a text; b text;
begin
  select product_type into a from public.export_vehicle_weigh_bills where id=new.wex_id;
  select product_type into b from public.rubber_exports where id=new.rubber_export_id;
  if a is distinct from b then raise exception 'PURCHASE_PRODUCT_MISMATCH'; end if;
  return new;
end $$;
create trigger purchase_product_guard before insert or update on public.export_vehicle_weigh_bill_reservations
  for each row execute function private.guard_wex_purchase_product();

-- An approval always checks its own product's current price, even through a legacy direct RPC.
do $$ declare body text; revised text; begin
  body:=pg_get_functiondef('private.assert_rubber_approval_price(uuid)'::regprocedure);
  revised:=replace(body,'from private.purchase_approval_settings where id=true for share',
    'from public.rubber_bill_approval_settings where id=true and product_type=r.product_type for share');
  if revised=body then raise exception 'Purchase approval price seam changed'; end if;
  execute revised;
  body:=pg_get_functiondef('public.get_rubber_approval_price_access(uuid[])'::regprocedure);
  body:=replace(body,'cross join private.purchase_approval_settings s','join public.rubber_bill_approval_settings s on s.product_type=r.product_type');
  execute body;
end $$;

create function private.set_purchase_approval_context(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare p text;
begin
  select product_type into p from public.rubber_bill_approval_requests where id=p_id;
  if p is not null then perform set_config('lanflow.purchase_product',p,true); end if;
end $$;
revoke all on function private.set_purchase_approval_context(uuid) from public,anon,authenticated;
do $$ declare f text; body text; begin
  foreach f in array array['public.approve_rubber_bill_approval_request(uuid)','public.approve_rubber_bill_before_commands_20261028010000(uuid)'] loop
    body:=replace(pg_get_functiondef(f::regprocedure),E'\r','');
    if position(E'\nbegin\n' in body)>0 then
      execute replace(body,E'\nbegin\n',E'\nbegin\n  perform private.set_purchase_approval_context(p_request_id);\n');
    else raise exception 'Purchase approval entry seam changed: %',f; end if;
  end loop;
end $$;

-- One global edit window, with product-specific price controls/revisions.
alter function public.save_rubber_approval_control(text,numeric,bigint) rename to save_rubber_approval_control_before_products;
revoke all on function public.save_rubber_approval_control_before_products(text,numeric,bigint) from public,anon,authenticated;
create function public.save_rubber_approval_control(p_kind text,p_value numeric,p_expected_revision bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare prior text:=current_setting('lanflow.purchase_product',true); product text:=private.purchase_product(); rev bigint; root_rev bigint; result jsonb;
begin
  if p_kind is distinct from 'editWindowMinutes' then
    return public.save_rubber_approval_control_before_products(p_kind,p_value,p_expected_revision);
  end if;
  perform pg_advisory_xact_lock(hashtextextended('rubber-approval-policy', 0));
  select controls_revision into rev from public.rubber_bill_approval_settings where id=true and product_type=product;
  if rev is distinct from p_expected_revision then raise exception 'RUBBER_CONTROL_STALE: กติกาเปลี่ยนแล้ว กรุณาโหลดใหม่'; end if;
  select controls_revision into root_rev from public.rubber_bill_approval_settings where id=true and product_type='rubber';
  perform set_config('lanflow.purchase_product','rubber',true);
  perform public.save_rubber_approval_control_before_products(p_kind,p_value,root_rev);
  perform set_config('lanflow.purchase_product',coalesce(prior,''),true);
  return public.get_rubber_approval_controls();
exception when others then
  perform set_config('lanflow.purchase_product',coalesce(prior,''),true); raise;
end $$;
revoke all on function public.save_rubber_approval_control(text,numeric,bigint) from public,anon;
grant execute on function public.save_rubber_approval_control(text,numeric,bigint) to authenticated;

create or replace function private.reset_rubber_price_allowances(p_now timestamptz default clock_timestamp()) returns jsonb
language plpgsql security definer set search_path='' as $$
declare n timestamptz:=coalesce(p_now,clock_timestamp()); groups integer:=0; ungrouped integer:=0;
begin
  perform pg_advisory_xact_lock(hashtextextended('rubber-approval-policy', 0));
  if not coalesce((select price_allowance_auto_reset_enabled from public.rubber_bill_approval_settings where id=true and product_type='rubber'),false) then
    return jsonb_build_object('groupCount',0,'ungroupedCount',0); end if;
  update public.rubber_approval_groups g set configured_price=s.central_price,price_allowance=0,revision_no=g.revision_no+1,
    updated_by_user_id=null,updated_by_name='ระบบ',updated_by_phone=null,updated_at=n
  from public.rubber_bill_approval_settings s where s.id=true and s.product_type=g.product_type
    and g.price_allowance<>0 and not g.price_allowance_auto_reset_locked and g.updated_at<=n-interval '24 hours';
  get diagnostics groups=row_count;
  update public.rubber_bill_approval_settings set ungrouped_price_allowance=0,ungrouped_revision=ungrouped_revision+1,
    ungrouped_updated_by_user_id=null,ungrouped_updated_by_name='ระบบ',ungrouped_updated_by_phone=null,ungrouped_updated_at=n
  where id=true and ungrouped_price_allowance<>0 and not ungrouped_price_allowance_auto_reset_locked
    and ungrouped_updated_at<=n-interval '24 hours';
  get diagnostics ungrouped=row_count;
  if groups+ungrouped>0 then update public.rubber_bill_approval_settings set price_rule_revision=price_rule_revision+1 where id=true; end if;
  return jsonb_build_object('groupCount',groups,'ungroupedCount',ungrouped);
end $$;

-- Refresh the additive financial projection after the source composite gained product_type.
do $$ declare cols text; begin
  select string_agg(case when a.attname='verified_at'
    then 'case when p.export_id is null then e.verified_at else p.paid_at end as verified_at'
    else format('e.%I',a.attname) end,',' order by a.attnum) into cols
  from pg_attribute a where a.attrelid='public.rubber_exports'::regclass and a.attnum>0 and not a.attisdropped;
  execute 'create or replace view private.rubber_export_financial_source as select '||cols||
    ' from public.rubber_exports e left join public.rubber_export_payments p on p.export_id=e.id
      where p.export_id is null or p.payment_status=''paid''';
end $$;
notify pgrst,'reload schema';
