-- Preserve deleted state and scope internal move identities to their actor.
create or replace function private.save_master_data(p_kind text,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_id uuid := nullif(payload->>(case when p_kind='customer' then 'customerId' else 'staffId' end),'')::uuid;
v_table text := case when p_kind='customer' then 'customers' else 'transport_staffs' end;
v_location uuid; v_key text := nullif(payload->>'idempotencyKey',''); v_old private.master_data_commands%rowtype; v_result jsonb; v_payload jsonb:=payload; v_member text; v_row jsonb;
begin
  if v_id is not null then
    execute format('select to_jsonb(t) from public.%I t where id=$1 for update',v_table) into v_row using v_id;
    if v_row is null then raise exception 'Master record not found' using errcode='P0002'; end if;
    v_location:=nullif(v_row->>'default_location_id','')::uuid;
  else v_location:=nullif(payload->>'defaultLocationId','')::uuid; end if;
  if not private.can_manage_master_data(v_location) then raise exception 'Master data access denied' using errcode='42501'; end if;
  if v_id is not null and coalesce(v_row->>'record_status','active')<>'active' then
    raise exception 'Master record not found' using errcode='P0002';
  end if;
  v_payload:=jsonb_set(v_payload,'{defaultLocationId}',coalesce(to_jsonb(v_location),'null'::jsonb));
  if v_id is null then
    if v_key is null or length(v_key)>200 then raise exception 'Request identity required' using errcode='22023'; end if;
    perform pg_advisory_xact_lock(hashtextextended('master-request:'||auth.uid()::text||':'||v_key,0));
    select * into v_old from private.master_data_commands where actor_id=auth.uid() and request_key=v_key;
    if found then
      if v_old.kind<>p_kind or v_old.payload_hash<>encode(sha256(convert_to(payload::text,'UTF8')),'hex') then raise exception 'Request identity conflict' using errcode='22023'; end if;
      return v_old.result;
    end if;
    v_member:=private.next_master_member_id(p_kind);
    v_payload:=jsonb_set(v_payload,'{legacyMemberId}',to_jsonb(v_member));
  else
    -- Ordinary edits retain the existing member number and branch.
    v_member:=v_row->>'legacy_member_id';
    v_payload:=jsonb_set(v_payload,'{legacyMemberId}',coalesce(to_jsonb(v_member),'null'::jsonb));
  end if;
  if p_kind='customer' then v_result:=private.save_customer_master_data_base(v_payload);
  else v_result:=private.save_transport_staff_master_data_base(v_payload); end if;
  v_result:=v_result||jsonb_build_object('memberId',v_member);
  if v_id is null then insert into private.master_data_commands(actor_id,request_key,kind,payload_hash,result) values(auth.uid(),v_key,p_kind,encode(sha256(convert_to(payload::text,'UTF8')),'hex'),v_result); end if;
  return v_result;
end $$;
create or replace function public.move_master_data(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_kind text:=payload->>'sourceType'; v_id uuid:=(payload->>'sourceId')::uuid; v_key text:=payload->>'requestId';
v_table text; v_target text; v_row jsonb; v_contact text; v_banks text; v_parent text; v_target_payload jsonb; v_result jsonb; v_old private.master_data_commands%rowtype; v_fk record; v_exists boolean;
begin
  if v_kind not in ('customer','transport') or v_kind is null or v_id is null or nullif(btrim(v_key),'') is null or length(v_key)>200 then raise exception 'Invalid move request' using errcode='22023'; end if;
  if not private.is_active_user() then raise exception 'Master data access denied' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('master-request:'||auth.uid()::text||':'||v_key,0));
  select * into v_old from private.master_data_commands where actor_id=auth.uid() and request_key=v_key;
  if found then
    if v_old.kind<>'move' or v_old.payload_hash<>encode(sha256(convert_to(payload::text,'UTF8')),'hex') then raise exception 'Request identity conflict' using errcode='22023'; end if;
    if not private.can_manage_master_data(nullif(v_old.result->>'locationId','')::uuid) then raise exception 'Master data access denied' using errcode='42501'; end if;
    return v_old.result;
  end if;
  v_table:=case when v_kind='customer' then 'customers' else 'transport_staffs' end;
  v_target:=case when v_kind='customer' then 'transport' else 'customer' end;
  execute format('select to_jsonb(t) from public.%I t where id=$1 for update',v_table) into v_row using v_id;
  if v_row is null then raise exception 'Master record not found' using errcode='P0002'; end if;
  if not private.can_manage_master_data(nullif(v_row->>'default_location_id','')::uuid) then raise exception 'Master data access denied' using errcode='42501'; end if;
  if coalesce(v_row->>'record_status','active')<>'active' then raise exception 'Record is not active' using errcode='22023'; end if;
  if (payload->>'revisionNo')::integer is distinct from (v_row->>'revision_no')::integer then raise exception 'Record changed; reload before moving' using errcode='40001'; end if;
  -- Parent FOR UPDATE serializes with FK KEY SHARE locks for new business references.
  for v_fk in select c.conrelid::regclass as rel,a.attname from pg_catalog.pg_constraint c
    join pg_catalog.pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1]
    where c.contype='f' and c.confrelid=to_regclass('public.'||v_table)
      and c.conrelid not in ('public.customer_contacts'::regclass,'public.customer_bank_accounts'::regclass,'public.customer_farms'::regclass,
        'public.transport_staff_contacts'::regclass,'public.transport_staff_bank_accounts'::regclass,'public.transport_staff_plates'::regclass)
  loop
    execute format('select exists(select 1 from %s where %I=$1)',v_fk.rel,v_fk.attname) into v_exists using v_id;
    if v_exists then raise exception 'Cannot move: business records reference this name' using errcode='23503'; end if;
  end loop;
  v_contact:=case when v_kind='customer' then 'customer_contacts' else 'transport_staff_contacts' end;
  v_banks:=case when v_kind='customer' then 'customer_bank_accounts' else 'transport_staff_bank_accounts' end;
  v_parent:=case when v_kind='customer' then 'customer_id' else 'staff_id' end;
  v_target_payload:=jsonb_build_object('mainName',v_row->>'main_name','defaultLocationId',v_row->'default_location_id',
    'clientTempId','move_'||gen_random_uuid()::text,'idempotencyKey','move-target:'||encode(sha256(convert_to(auth.uid()::text||':'||v_key,'UTF8')),'hex'),'legacyRecId',v_row->>'legacy_rec_id');
  execute format('select coalesce(jsonb_agg(jsonb_build_object(''phone'',phone)),''[]''::jsonb) from public.%I where %I=$1',v_contact,v_parent) into v_result using v_id;
  v_target_payload:=v_target_payload||jsonb_build_object('contacts',v_result);
  execute format('select coalesce(jsonb_agg(jsonb_build_object(''bankName'',bank_name,''accountNumber'',account_number,''accountName'',account_name,''isPrimary'',is_primary)),''[]''::jsonb) from public.%I where %I=$1',v_banks,v_parent) into v_result using v_id;
  v_target_payload:=v_target_payload||jsonb_build_object('bankAccounts',v_result);
  if v_target='customer' then
    if coalesce(payload->>'class','') not in ('สาขานี้จ่าย','สาขาใหญ่จ่าย') or coalesce(payload->>'fscStatus','') not in ('yes','no') then raise exception 'Customer payment class and FSC required' using errcode='22023'; end if;
    v_target_payload:=v_target_payload||jsonb_build_object('class',payload->>'class','fscStatus',payload->>'fscStatus','startingPointsDate',(clock_timestamp() at time zone 'Asia/Bangkok')::date,'farms','[]'::jsonb);
  else v_target_payload:=v_target_payload||jsonb_build_object('plates','[]'::jsonb); end if;
  v_result:=private.save_master_data(v_target,v_target_payload)||jsonb_build_object('locationId',v_row->'default_location_id','targetType',v_target);
  execute format('delete from public.%I where id=$1',v_table) using v_id;
  insert into private.master_data_commands(actor_id,request_key,kind,payload_hash,result) values(auth.uid(),v_key,'move',encode(sha256(convert_to(payload::text,'UTF8')),'hex'),v_result);
  return v_result;
end $$;

notify pgrst,'reload schema';
