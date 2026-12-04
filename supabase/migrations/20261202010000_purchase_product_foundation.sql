-- Expand the existing purchasing model. Existing rows and legacy commands remain rubber.
alter table public.rubber_bills add column product_type text not null default 'rubber' check (product_type in ('rubber','cassava'));
alter table public.rubber_exports add column product_type text not null default 'rubber' check (product_type in ('rubber','cassava'));
alter table public.export_vehicle_weigh_bills add column product_type text not null default 'rubber' check (product_type in ('rubber','cassava'));
alter table public.rubber_bill_approval_requests add column product_type text not null default 'rubber' check (product_type in ('rubber','cassava'));
alter table public.rubber_approval_groups add column product_type text not null default 'rubber' check (product_type in ('rubber','cassava'));
alter table public.rubber_approval_group_locations add column product_type text not null default 'rubber' check (product_type in ('rubber','cassava'));
alter table public.rubber_weight_alert_groups add column product_type text not null default 'rubber' check (product_type in ('rubber','cassava'));
alter table public.rubber_weight_alert_group_locations add column product_type text not null default 'rubber' check (product_type in ('rubber','cassava'));
alter table public.rubber_bill_approval_settings
  add column product_type text not null default 'rubber' check (product_type in ('rubber','cassava')),
  add column product_ready boolean not null default true,
  drop constraint rubber_bill_approval_settings_pkey,
  add primary key(id,product_type),
  drop constraint rubber_bill_approval_central_price_check,
  add constraint purchase_central_price_check check (
    scale(central_price)<=2 and (central_price>0 or (product_type='cassava' and not product_ready and central_price=0)));
alter table public.rubber_approval_group_locations drop constraint rubber_approval_group_locations_location_id_key,
  add unique(location_id,product_type);
alter table public.rubber_weight_alert_group_locations drop constraint rubber_weight_alert_group_locations_location_id_key,
  add unique(location_id,product_type);
alter table public.rubber_approval_groups add unique(id,product_type);
alter table public.rubber_weight_alert_groups add unique(id,product_type);
alter table public.rubber_approval_group_locations add foreign key(group_id,product_type) references public.rubber_approval_groups(id,product_type) on delete cascade;
alter table public.rubber_weight_alert_group_locations add foreign key(group_id,product_type) references public.rubber_weight_alert_groups(id,product_type) on delete cascade;

-- Request product is routing context, never authorization. All existing actor/branch checks remain.
-- A worker derives its product from the persisted command/request, never the worker HTTP request.
create function private.purchase_product() returns text
language plpgsql stable security definer set search_path='' as $$
declare p text; j private.rubber_queue_jobs;
begin
  j:=private.rubber_execution_job();
  if j.command_id is not null then
    if j.action in ('approve','cancel') then
      select product_type into p from public.rubber_bill_approval_requests where id=j.target_request_id;
    else p:=j.payload->>'productType'; end if;
  else
    p:=nullif(current_setting('lanflow.purchase_product',true),'');
    if p is null then p:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-lanflow-product'; end if;
  end if;
  p:=coalesce(p,'rubber');
  if p not in ('rubber','cassava') then raise exception 'PURCHASE_PRODUCT_INVALID'; end if;
  return p;
end $$;
revoke all on function private.purchase_product() from public,anon,authenticated;

do $$ declare t text; begin
  foreach t in array array['rubber_bills','rubber_exports','export_vehicle_weigh_bills','rubber_bill_approval_requests',
    'rubber_approval_groups','rubber_approval_group_locations','rubber_weight_alert_groups','rubber_weight_alert_group_locations'] loop
    execute format('alter table public.%I alter column product_type set default private.purchase_product()',t);
  end loop;
end $$;

insert into public.rubber_bill_approval_settings
select (jsonb_populate_record(null::public.rubber_bill_approval_settings,to_jsonb(s)||jsonb_build_object(
  'product_type','cassava','product_ready',false,'central_price',0,'configured_price',0,
  'central_price_revision',1,'ungrouped_price_allowance',0,'ungrouped_revision',1,'max_price_allowance',0,
  'admin_approval_allowance',0,'controls_revision',1,'price_rule_revision',1,
  'central_price_updated_by_user_id',null,'central_price_updated_by_name','ยังไม่ตั้งค่า',
  'central_price_updated_by_phone',null,'central_price_updated_at',clock_timestamp(),
  'ungrouped_updated_by_user_id',null,'ungrouped_updated_by_name','ยังไม่ตั้งค่า',
  'ungrouped_updated_by_phone',null,'ungrouped_updated_at',clock_timestamp()
))).* from public.rubber_bill_approval_settings s where s.id=true and s.product_type='rubber';

create view private.purchase_approval_settings as select * from public.rubber_bill_approval_settings
  where product_type=(select private.purchase_product()) with local check option;
create view private.purchase_approval_groups as select * from public.rubber_approval_groups
  where product_type=(select private.purchase_product()) with local check option;
create view private.purchase_approval_group_locations as select * from public.rubber_approval_group_locations
  where product_type=(select private.purchase_product()) with local check option;
create view private.purchase_weight_alert_groups as select * from public.rubber_weight_alert_groups
  where product_type=(select private.purchase_product()) with local check option;
create view private.purchase_weight_alert_group_locations as select * from public.rubber_weight_alert_group_locations
  where product_type=(select private.purchase_product()) with local check option;
revoke all on private.purchase_approval_settings,private.purchase_approval_groups,private.purchase_approval_group_locations,
  private.purchase_weight_alert_groups,private.purchase_weight_alert_group_locations from public,anon,authenticated;

-- Reuse the existing settings contracts and transaction fences through updatable scoped views.
-- Only the explicitly listed policy/group operations change; financial/history callers remain unfiltered.
do $$ declare f record; body text; changed text; table_name text; view_name text;
begin
  for f in select p.oid::regprocedure ident from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private') and p.prokind='f' and p.proname=any(array[
      'effective_rubber_approval_settings','resolve_rubber_bill_price_policy_before_queue','get_effective_rubber_approval_settings',
      'list_rubber_approval_groups','create_rubber_approval_group_v2','update_rubber_approval_group_v2','delete_rubber_approval_group_v2',
      'validate_rubber_approval_group_v2_input','validate_rubber_price_allowance','validate_rubber_effective_price_cap','save_rubber_central_price',
      'save_rubber_max_price_allowance','save_rubber_ungrouped_defaults','save_rubber_ungrouped_defaults_v2',
      'get_rubber_approval_controls','save_rubber_approval_control','get_rubber_approval_price_access','assert_rubber_approval_price',
      'save_rubber_price_allowance_auto_reset_lock','list_rubber_weight_alert_groups','save_rubber_weight_alert_group',
      'create_rubber_weight_alert_group','update_rubber_weight_alert_group','delete_rubber_weight_alert_group'
    ]) loop
    body:=pg_get_functiondef(f.ident); changed:=body;
    foreach table_name in array array['rubber_bill_approval_settings','rubber_approval_group_locations','rubber_approval_groups',
      'rubber_weight_alert_group_locations','rubber_weight_alert_groups'] loop
      view_name:=case table_name when 'rubber_bill_approval_settings' then 'purchase_approval_settings'
        else replace(table_name,'rubber_','purchase_') end;
      changed:=regexp_replace(changed,'((?:from|join|update|into|delete from)\s+)public\.'||table_name||'\y',
        '\1private.'||view_name,'gi');
    end loop;
    if f.ident::text='list_rubber_approval_groups()' then
      changed:=replace(changed,'group by g.id','group by g.id,g.edit_window_minutes,g.price_allowance,g.price_allowance_auto_reset_locked,g.revision_no,g.updated_by_name,g.updated_by_phone,g.created_at,g.updated_at');
    end if;
    if f.ident::text like '%update_rubber_approval_group_v2%' then
      changed:=replace(changed,'insert into private.purchase_approval_group_locations','insert into public.rubber_approval_group_locations');
      changed:=replace(changed,'on conflict (location_id) do nothing','on conflict (location_id,product_type) do nothing');
    end if;
    if f.ident::text like '%save_rubber_max_price_allowance%' then
      changed:=replace(changed,'group by g.id','group by g.id,g.price_allowance');
    end if;
    if changed<>body then execute changed; end if;
  end loop;
end $$;

-- Shared time/date/reset controls have one authoritative rubber row. Price fields stay product-local.
create function private.sync_purchase_global_controls() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.product_type='cassava' then
    select s.edit_window_minutes,s.non_current_date_requires_approval,s.price_allowance_auto_reset_enabled
      into new.edit_window_minutes,new.non_current_date_requires_approval,new.price_allowance_auto_reset_enabled
    from public.rubber_bill_approval_settings s where s.id=true and s.product_type='rubber';
    new.product_ready:=new.central_price>0;
  end if;
  return new;
end $$;
create trigger purchase_global_controls_before before insert or update on public.rubber_bill_approval_settings
  for each row execute function private.sync_purchase_global_controls();
create function private.propagate_purchase_global_controls() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.product_type='rubber' and (new.edit_window_minutes,new.non_current_date_requires_approval,new.price_allowance_auto_reset_enabled)
      is distinct from (old.edit_window_minutes,old.non_current_date_requires_approval,old.price_allowance_auto_reset_enabled) then
    update public.rubber_bill_approval_settings set edit_window_minutes=new.edit_window_minutes,
      non_current_date_requires_approval=new.non_current_date_requires_approval,
      price_allowance_auto_reset_enabled=new.price_allowance_auto_reset_enabled,
      controls_revision=controls_revision+1,price_rule_revision=price_rule_revision+1
    where product_type='cassava';
  end if;
  return new;
end $$;
create trigger purchase_global_controls_after after update on public.rubber_bill_approval_settings
  for each row execute function private.propagate_purchase_global_controls();

create function private.assert_purchase_payload(payload jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare p text:=coalesce(payload->>'productType','rubber'); existing text;
begin
  if p not in ('rubber','cassava') or (payload ? 'productType' and jsonb_typeof(payload->'productType')<>'string') then
    raise exception 'PURCHASE_PRODUCT_INVALID'; end if;
  if payload->>'queueAction' in ('approve','cancel') then
    select product_type into existing from public.rubber_bill_approval_requests where id=(assert_purchase_payload.payload->>'targetRequestId')::uuid;
    if existing is not null and existing is distinct from p then raise exception 'PURCHASE_PRODUCT_MISMATCH'; end if;
    return;
  end if;
  select product_type into existing from public.rubber_bills where client_temp_id=assert_purchase_payload.payload->>'clientTempId';
  if existing is not null and existing<>p then raise exception 'PURCHASE_PRODUCT_IMMUTABLE'; end if;
  if p<>private.purchase_product() then raise exception 'PURCHASE_PRODUCT_MISMATCH'; end if;
  if p='cassava' and payload->>'inputMethod'='ocr' then raise exception 'PURCHASE_OCR_NOT_SUPPORTED'; end if;
  if p='cassava' and payload->>'operation'='create' and existing is null
    and not exists(select 1 from private.rubber_queue_jobs where command_id::text=assert_purchase_payload.payload->>'idempotencyKey')
    and not exists(select 1 from public.rubber_bill_approval_settings where product_type=p and product_ready) then
    raise exception 'PURCHASE_PRODUCT_NOT_READY'; end if;
end $$;
revoke all on function private.assert_purchase_payload(jsonb) from public,anon,authenticated;

do $$ declare f text; body text; begin
  foreach f in array array['public.sync_rubber_bill(jsonb)','public.submit_rubber_queue(jsonb)'] loop
    body:=pg_get_functiondef(f::regprocedure);
    if position(E'\nbegin\n' in body)=0 then raise exception 'Purchase command entry seam changed: %',f; end if;
    execute replace(body,E'\nbegin\n',E'\nbegin\n  perform private.assert_purchase_payload(payload);\n');
  end loop;
end $$;

create function private.guard_purchase_product() returns trigger
language plpgsql security definer set search_path='' as $$
declare source_product text; parent_product text;
begin
  if tg_table_name in ('rubber_bills','rubber_exports','export_vehicle_weigh_bills','rubber_approval_groups','rubber_weight_alert_groups') then
    if tg_op='UPDATE' and new.product_type is distinct from old.product_type then raise exception 'PURCHASE_PRODUCT_IMMUTABLE'; end if;
    if tg_table_name='rubber_bills' then
      if new.source_rubber_export_id is not null then
        select product_type into source_product from public.rubber_exports where id=new.source_rubber_export_id;
        if source_product is distinct from new.product_type then raise exception 'PURCHASE_PRODUCT_MISMATCH'; end if;
      end if;
    end if;
  elsif tg_table_name='rubber_export_items' then
    select product_type into source_product from public.rubber_bills where id=new.source_bill_id;
    select product_type into parent_product from public.rubber_exports where id=new.export_id;
    if source_product is distinct from parent_product then raise exception 'PURCHASE_PRODUCT_MISMATCH'; end if;
  elsif tg_table_name='rubber_approval_group_locations' then
    select product_type into new.product_type from public.rubber_approval_groups where id=new.group_id;
  elsif tg_table_name='rubber_weight_alert_group_locations' then
    select product_type into new.product_type from public.rubber_weight_alert_groups where id=new.group_id;
  elsif tg_table_name='rubber_bill_approval_requests' then
    new.product_type:=coalesce(new.proposed_payload->>'productType','rubber');
    if new.bill_id is not null then
      select product_type into source_product from public.rubber_bills where id=new.bill_id;
      if source_product is distinct from new.product_type then raise exception 'PURCHASE_PRODUCT_MISMATCH'; end if;
    end if;
  end if;
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['rubber_bills','rubber_exports','export_vehicle_weigh_bills','rubber_approval_groups',
    'rubber_weight_alert_groups','rubber_export_items','rubber_approval_group_locations',
    'rubber_weight_alert_group_locations','rubber_bill_approval_requests'] loop
    execute format('create trigger purchase_product_guard before insert or update on public.%I for each row execute function private.guard_purchase_product()',t);
  end loop;
end $$;

create index purchase_bill_product_feed on public.rubber_bills(location_id,product_type,client_created_at desc,id) where record_status='active';
create index purchase_request_product_feed on public.rubber_bill_approval_requests(location_id,product_type,requested_at,id) where request_status='pending';
create index purchase_export_product_feed on public.rubber_exports(location_id,product_type,created_at desc,id);

create function public.get_purchase_product_capabilities() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.is_active_user() then raise exception 'FORBIDDEN'; end if;
  return jsonb_build_object('version',1,'products',jsonb_build_array('rubber','cassava'),
    'cassavaReady',coalesce((select product_ready from public.rubber_bill_approval_settings where product_type='cassava'),false));
end $$;
revoke all on function public.get_purchase_product_capabilities() from public,anon;
grant execute on function public.get_purchase_product_capabilities() to authenticated;
notify pgrst,'reload schema';
