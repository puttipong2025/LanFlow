-- Extend the existing purchasing model; never rename or rewrite legacy rows/commands.
do $$ declare c record; begin
  for c in select n.nspname,t.relname,k.conname,pg_get_constraintdef(k.oid) def
    from pg_constraint k join pg_class t on t.oid=k.conrelid join pg_namespace n on n.oid=t.relnamespace
    where n.nspname in ('public','private') and k.contype='c'
      and pg_get_constraintdef(k.oid) like '%product_type%' and pg_get_constraintdef(k.oid) like '%cassava%'
  loop
    execute format('alter table %I.%I drop constraint %I',c.nspname,c.relname,c.conname);
    execute format('alter table %I.%I add constraint %I %s',c.nspname,c.relname,c.conname,
      replace(replace(c.def,'''cassava''::text]', '''cassava''::text, ''dried_cassava''::text]'),
        'product_type = ''cassava''::text','product_type = any(array[''cassava''::text,''dried_cassava''::text])'));
  end loop;
end $$;

do $$ declare signature text; body text; begin
  foreach signature in array array['private.purchase_product()','private.assert_purchase_payload(jsonb)'] loop
    body:=pg_get_functiondef(signature::regprocedure);
    if position('''rubber'',''cassava''' in body)=0 then raise exception 'DRIED_PRODUCT_SEAM: %',signature; end if;
    body:=replace(body,'''rubber'',''cassava''','''rubber'',''cassava'',''dried_cassava''');
    if signature like '%assert_purchase_payload%' then body:=replace(body,'p=''cassava'' and','p<>''rubber'' and'); end if;
    execute body;
  end loop;
  body:=pg_get_functiondef('private.sync_purchase_global_controls()'::regprocedure);
  execute replace(body,'new.product_type=''cassava''','new.product_type<>''rubber''');
  body:=pg_get_functiondef('private.propagate_purchase_global_controls()'::regprocedure);
  execute replace(body,'where product_type=''cassava''','where product_type<>''rubber''');
  body:=pg_get_functiondef('private.rubber_queue_view(private.rubber_queue_jobs)'::regprocedure);
  body:=replace(body,'j.product_type=''cassava''','j.product_type<>''rubber''');
  execute replace(body,'''productType'',''cassava''','''productType'',j.product_type');
end $$;

insert into public.rubber_bill_approval_settings
select (jsonb_populate_record(null::public.rubber_bill_approval_settings,to_jsonb(s)||jsonb_build_object(
  'product_type','dried_cassava','product_ready',false,'central_price',0,'configured_price',0,
  'central_price_revision',1,'ungrouped_price_allowance',0,'ungrouped_revision',1,'max_price_allowance',0,
  'admin_approval_allowance',0,'controls_revision',1,'price_rule_revision',1,
  'central_price_updated_by_user_id',null,'central_price_updated_by_name','ยังไม่ตั้งค่า',
  'central_price_updated_by_phone',null,'central_price_updated_at',clock_timestamp(),
  'ungrouped_updated_by_user_id',null,'ungrouped_updated_by_name','ยังไม่ตั้งค่า',
  'ungrouped_updated_by_phone',null,'ungrouped_updated_at',clock_timestamp()
))).* from public.rubber_bill_approval_settings s where s.id=true and s.product_type='rubber';

create or replace function public.get_purchase_product_capabilities() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.is_active_user() then raise exception 'FORBIDDEN'; end if;
  -- Additive v1 response keeps older cassava consumers valid.
  return jsonb_build_object('version',1,'products',jsonb_build_array('rubber','cassava','dried_cassava'),
    'cassavaReady',coalesce((select product_ready from public.rubber_bill_approval_settings where product_type='cassava'),false),
    'driedCassavaReady',coalesce((select product_ready from public.rubber_bill_approval_settings where product_type='dried_cassava'),false));
end $$;

alter table public.locations add column show_dried_cassava_ui boolean not null default false;
grant select(show_dried_cassava_ui) on public.locations to authenticated;

create or replace function private.guard_purchase_ui_fields() returns trigger
language plpgsql set search_path='' as $$
begin
  if current_user not in ('postgres','supabase_admin') then
    if (tg_op='INSERT' and (not new.show_rubber_ui or not new.show_cassava_ui or new.show_dried_cassava_ui or new.purchase_ui_revision<>0))
      or (tg_op='UPDATE' and (new.show_rubber_ui,new.show_cassava_ui,new.show_dried_cassava_ui,new.purchase_ui_revision)
        is distinct from (old.show_rubber_ui,old.show_cassava_ui,old.show_dried_cassava_ui,old.purchase_ui_revision)) then
      raise exception 'PURCHASE_UI_RPC_REQUIRED' using errcode='42501';
    end if;
  end if;
  return new;
end $$;

-- Keep the existing four-argument RPC unchanged: old clients cannot overwrite the new flag.
create function public.save_purchase_ui_visibility(
  p_location_id uuid,p_rubber boolean,p_cassava boolean,p_expected_revision integer,p_dried_cassava boolean
) returns jsonb language plpgsql security definer set search_path='' as $$
declare result public.locations%rowtype;
begin
  perform 1 from public.profiles where id=auth.uid() for share;
  if not private.is_active_user() or not private.can_access_super_admin_features() then
    raise exception 'PURCHASE_UI_FORBIDDEN' using errcode='42501'; end if;
  if p_rubber is null or p_cassava is null or p_dried_cassava is null or p_expected_revision is null or p_expected_revision<0 then
    raise exception 'PURCHASE_UI_INVALID' using errcode='22023'; end if;
  update public.locations set show_rubber_ui=p_rubber,show_cassava_ui=p_cassava,show_dried_cassava_ui=p_dried_cassava,
    purchase_ui_revision=purchase_ui_revision+1
  where id=p_location_id and is_active and purchase_ui_revision=p_expected_revision returning * into result;
  if not found then
    if not exists(select 1 from public.locations where id=p_location_id and is_active) then
      raise exception 'PURCHASE_UI_NOT_FOUND' using errcode='P0002'; end if;
    raise exception 'PURCHASE_UI_CONFLICT' using errcode='40001';
  end if;
  return jsonb_build_object('rubber',result.show_rubber_ui,'cassava',result.show_cassava_ui,
    'dried_cassava',result.show_dried_cassava_ui,'revision',result.purchase_ui_revision);
end $$;
revoke all on function public.save_purchase_ui_visibility(uuid,boolean,boolean,integer,boolean) from public,anon;
grant execute on function public.save_purchase_ui_visibility(uuid,boolean,boolean,integer,boolean) to authenticated;

notify pgrst,'reload schema';
