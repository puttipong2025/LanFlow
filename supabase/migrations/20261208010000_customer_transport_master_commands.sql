-- Browser writes go through guarded commands; read policies remain unchanged.
alter table public.profiles add column can_manage_master_data boolean not null default false,
  add constraint profiles_admin_only_master_data check (role='admin' or not can_manage_master_data);
grant select(can_manage_master_data) on public.profiles to authenticated;
create function private.can_manage_master_data(p_location uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select private.is_active_user() and (private.can_access_super_admin_features()
    or (p_location is not null and private.can_access_location(p_location) and exists
      (select 1 from public.profiles where id=auth.uid() and role='admin' and can_manage_master_data)))
$$;
revoke all on function private.can_manage_master_data(uuid) from public, anon;
grant execute on function private.can_manage_master_data(uuid) to authenticated;
revoke insert,update,delete on public.customers,public.customer_contacts,public.customer_bank_accounts,public.customer_farms,
  public.transport_staffs,public.transport_staff_contacts,public.transport_staff_bank_accounts,public.transport_staff_plates from authenticated;
create table private.master_data_sequences(kind text not null,year_prefix text not null,last_value bigint not null,primary key(kind,year_prefix));
create table private.master_data_commands(actor_id uuid not null,request_key text not null,kind text not null,payload_hash text not null,result jsonb not null,created_at timestamptz not null default now(),primary key(actor_id,request_key));
alter table private.master_data_sequences enable row level security;
alter table private.master_data_commands enable row level security;
revoke all on private.master_data_sequences,private.master_data_commands from public,anon,authenticated;
create function private.next_master_member_id(p_kind text) returns text
language plpgsql security definer set search_path='' as $$
declare v_prefix text := right((extract(year from clock_timestamp() at time zone 'Asia/Bangkok')::integer+543)::text,2); v_max bigint; v_next bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended('master-number:'||p_kind||':'||v_prefix,0));
  if p_kind='customer' then select coalesce(max(substring(legacy_member_id from 3)::bigint),0) into v_max from public.customers where legacy_member_id ~ ('^'||v_prefix||'[0-9]{4,10}$');
  elsif p_kind='transport' then select coalesce(max(substring(legacy_member_id from 3)::bigint),0) into v_max from public.transport_staffs where legacy_member_id ~ ('^'||v_prefix||'[0-9]{4,10}$');
  else raise exception 'Invalid master type' using errcode='22023'; end if;
  insert into private.master_data_sequences values(p_kind,v_prefix,v_max+1)
    on conflict(kind,year_prefix) do update set last_value=greatest(private.master_data_sequences.last_value,v_max)+1 returning last_value into v_next;
  return v_prefix||lpad(v_next::text,greatest(4,length(v_next::text)),'0');
end $$;
create or replace function private.save_customer_master_data_base(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := auth.uid();
  v_actor_name text;
  v_actor_phone text;
  v_customer_id uuid := nullif(payload->>'customerId', '')::uuid;
  v_location_id uuid := nullif(payload->>'defaultLocationId', '')::uuid;
  v_existing public.customers%rowtype;
begin
  select p.name, p.phone
    into v_actor_name, v_actor_phone
  from public.profiles p
  where p.id = v_actor_id
    and p.is_active = true;

  if not found then
    raise exception 'Active authenticated user required' using errcode = '42501';
  end if;

  if not private.can_manage_master_data(v_location_id) then
    raise exception 'Location access denied' using errcode = '42501';
  end if;

  if nullif(btrim(payload->>'mainName'), '') is null then
    raise exception 'Customer name is required' using errcode = '22023';
  end if;

  if v_customer_id is null then
    insert into public.customers (
      client_temp_id,
      legacy_rec_id,
      legacy_member_id,
      class,
      main_name,
      fsc_status,
      starting_points_date,
      default_location_id,
      created_by_user_id,
      created_by_name,
      created_by_phone,
      sync_status,
      idempotency_key,
      revision_no,
      record_status,
      server_received_at
    ) values (
      nullif(payload->>'clientTempId', ''),
      nullif(payload->>'legacyRecId', ''),
      nullif(payload->>'legacyMemberId', ''),
      nullif(payload->>'class', ''),
      btrim(payload->>'mainName'),
      nullif(payload->>'fscStatus', ''),
      nullif(payload->>'startingPointsDate', '')::date,
      v_location_id,
      v_actor_id,
      coalesce(v_actor_name, ''),
      coalesce(v_actor_phone, ''),
      'synced',
      nullif(payload->>'idempotencyKey', ''),
      0,
      'active',
      now()
    )
    returning id into v_customer_id;
  else
    select *
      into v_existing
    from public.customers
    where id = v_customer_id
    for update;

    if not found then
      raise exception 'Customer not found' using errcode = 'P0002';
    end if;

    if not private.can_manage_master_data(v_existing.default_location_id) then
      raise exception 'Customer access denied' using errcode = '42501';
    end if;

    update public.customers
    set legacy_rec_id = nullif(payload->>'legacyRecId', ''),
        legacy_member_id = nullif(payload->>'legacyMemberId', ''),
        class = nullif(payload->>'class', ''),
        main_name = btrim(payload->>'mainName'),
        fsc_status = nullif(payload->>'fscStatus', ''),
        starting_points_date = nullif(payload->>'startingPointsDate', '')::date,
        default_location_id = v_location_id,
        sync_status = 'synced',
        record_status = 'active',
        revision_no = revision_no + 1,
        updated_by_user_id = v_actor_id,
        updated_by_name = coalesce(v_actor_name, ''),
        updated_by_phone = coalesce(v_actor_phone, ''),
        updated_at = now(),
        server_received_at = now()
    where id = v_customer_id;
  end if;

  delete from public.customer_contacts where customer_id = v_customer_id;
  insert into public.customer_contacts (customer_id, phone)
  select v_customer_id, btrim(item.value->>'phone')
  from jsonb_array_elements(coalesce(payload->'contacts', '[]'::jsonb)) as item(value)
  where nullif(btrim(item.value->>'phone'), '') is not null;

  delete from public.customer_bank_accounts where customer_id = v_customer_id;
  insert into public.customer_bank_accounts (
    customer_id,
    bank_name,
    account_number,
    account_name,
    is_primary
  )
  select
    v_customer_id,
    btrim(item.value->>'bankName'),
    btrim(item.value->>'accountNumber'),
    btrim(item.value->>'accountName'),
    coalesce((item.value->>'isPrimary')::boolean, false)
  from jsonb_array_elements(coalesce(payload->'bankAccounts', '[]'::jsonb)) as item(value)
  where nullif(btrim(item.value->>'accountNumber'), '') is not null;

  delete from public.customer_farms where customer_id = v_customer_id;
  insert into public.customer_farms (customer_id, owner_name, address, card_number)
  select
    v_customer_id,
    nullif(btrim(item.value->>'ownerName'), ''),
    nullif(btrim(item.value->>'address'), ''),
    nullif(btrim(item.value->>'cardNumber'), '')
  from jsonb_array_elements(coalesce(payload->'farms', '[]'::jsonb)) as item(value)
  where nullif(btrim(item.value->>'ownerName'), '') is not null
     or nullif(btrim(item.value->>'address'), '') is not null
     or nullif(btrim(item.value->>'cardNumber'), '') is not null;

  return jsonb_build_object('id', v_customer_id);
end;
$$;

create or replace function private.save_transport_staff_master_data_base(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := auth.uid();
  v_actor_name text;
  v_actor_phone text;
  v_staff_id uuid := nullif(payload->>'staffId', '')::uuid;
  v_location_id uuid := nullif(payload->>'defaultLocationId', '')::uuid;
  v_existing public.transport_staffs%rowtype;
begin
  select p.name, p.phone
    into v_actor_name, v_actor_phone
  from public.profiles p
  where p.id = v_actor_id
    and p.is_active = true;

  if not found then
    raise exception 'Active authenticated user required' using errcode = '42501';
  end if;

  if not private.can_manage_master_data(v_location_id) then
    raise exception 'Location access denied' using errcode = '42501';
  end if;

  if nullif(btrim(payload->>'mainName'), '') is null then
    raise exception 'Transport staff name is required' using errcode = '22023';
  end if;

  if v_staff_id is null then
    insert into public.transport_staffs (
      client_temp_id,
      idempotency_key,
      legacy_rec_id,
      legacy_member_id,
      main_name,
      sync_status,
      record_status,
      revision_no,
      default_location_id,
      created_by_user_id,
      created_by_name,
      created_by_phone,
      server_received_at
    ) values (
      nullif(payload->>'clientTempId', ''),
      nullif(payload->>'idempotencyKey', ''),
      nullif(payload->>'legacyRecId', ''),
      nullif(payload->>'legacyMemberId', ''),
      btrim(payload->>'mainName'),
      'synced',
      'active',
      0,
      v_location_id,
      v_actor_id,
      coalesce(v_actor_name, ''),
      coalesce(v_actor_phone, ''),
      now()
    )
    returning id into v_staff_id;
  else
    select *
      into v_existing
    from public.transport_staffs
    where id = v_staff_id
    for update;

    if not found then
      raise exception 'Transport staff not found' using errcode = 'P0002';
    end if;

    if not private.can_manage_master_data(v_existing.default_location_id) then
      raise exception 'Transport staff access denied' using errcode = '42501';
    end if;

    update public.transport_staffs
    set legacy_rec_id = nullif(payload->>'legacyRecId', ''),
        legacy_member_id = nullif(payload->>'legacyMemberId', ''),
        main_name = btrim(payload->>'mainName'),
        sync_status = 'synced',
        record_status = 'active',
        revision_no = revision_no + 1,
        default_location_id = v_location_id,
        updated_by_user_id = v_actor_id,
        updated_by_name = coalesce(v_actor_name, ''),
        updated_by_phone = coalesce(v_actor_phone, ''),
        updated_at = now(),
        server_received_at = now()
    where id = v_staff_id;
  end if;

  delete from public.transport_staff_contacts where staff_id = v_staff_id;
  insert into public.transport_staff_contacts (staff_id, phone)
  select v_staff_id, btrim(item.value->>'phone')
  from jsonb_array_elements(coalesce(payload->'contacts', '[]'::jsonb)) as item(value)
  where nullif(btrim(item.value->>'phone'), '') is not null;

  delete from public.transport_staff_bank_accounts where staff_id = v_staff_id;
  insert into public.transport_staff_bank_accounts (
    staff_id,
    bank_name,
    account_number,
    account_name,
    is_primary
  )
  select
    v_staff_id,
    btrim(item.value->>'bankName'),
    btrim(item.value->>'accountNumber'),
    btrim(item.value->>'accountName'),
    coalesce((item.value->>'isPrimary')::boolean, false)
  from jsonb_array_elements(coalesce(payload->'bankAccounts', '[]'::jsonb)) as item(value)
  where nullif(btrim(item.value->>'accountNumber'), '') is not null;

  delete from public.transport_staff_plates where staff_id = v_staff_id;
  insert into public.transport_staff_plates (staff_id, plate_number)
  select v_staff_id, btrim(item.value->>'plateNumber')
  from jsonb_array_elements(coalesce(payload->'plates', '[]'::jsonb)) as item(value)
  where nullif(btrim(item.value->>'plateNumber'), '') is not null;

  return jsonb_build_object('id', v_staff_id);
end;
$$;


revoke all on function private.save_customer_master_data_base(jsonb),private.save_transport_staff_master_data_base(jsonb),private.next_master_member_id(text) from public,anon,authenticated;

create function private.save_master_data(p_kind text,payload jsonb) returns jsonb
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
    execute format('select legacy_member_id from public.%I where id=$1',v_table) into v_member using v_id;
    v_payload:=jsonb_set(v_payload,'{legacyMemberId}',coalesce(to_jsonb(v_member),'null'::jsonb));
  end if;
  if p_kind='customer' then v_result:=private.save_customer_master_data_base(v_payload);
  else v_result:=private.save_transport_staff_master_data_base(v_payload); end if;
  v_result:=v_result||jsonb_build_object('memberId',v_member);
  if v_id is null then insert into private.master_data_commands(actor_id,request_key,kind,payload_hash,result) values(auth.uid(),v_key,p_kind,encode(sha256(convert_to(payload::text,'UTF8')),'hex'),v_result); end if;
  return v_result;
end $$;
create or replace function public.save_customer_master_data(payload jsonb) returns jsonb
language sql security definer set search_path='' as $$ select private.save_master_data('customer',payload) $$;
create or replace function public.save_transport_staff_master_data(payload jsonb) returns jsonb
language sql security definer set search_path='' as $$ select private.save_master_data('transport',payload) $$;

create function public.move_master_data(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_kind text:=payload->>'sourceType'; v_id uuid:=(payload->>'sourceId')::uuid; v_key text:=payload->>'requestId';
v_table text; v_target text; v_row jsonb; v_contact text; v_banks text; v_parent text; v_target_payload jsonb; v_result jsonb; v_old private.master_data_commands%rowtype; v_fk record; v_exists boolean;
begin
  if v_kind not in ('customer','transport') or v_kind is null or v_id is null or v_key is null or length(v_key)>200 then raise exception 'Invalid move request' using errcode='22023'; end if;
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
    'clientTempId','move_'||gen_random_uuid()::text,'idempotencyKey','move-target:'||v_key,'legacyRecId',v_row->>'legacy_rec_id');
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

create function public.delete_master_data(p_kind text,p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_table text; v_location uuid; v_row jsonb;
begin
  if p_kind not in ('customer','transport') or p_kind is null then raise exception 'Invalid master type' using errcode='22023'; end if;
  v_table:=case when p_kind='customer' then 'customers' else 'transport_staffs' end;
  execute format('select to_jsonb(t) from public.%I t where id=$1 for update',v_table) into v_row using p_id;
  if v_row is null or v_row->>'record_status'='deleted' then raise exception 'Master record not found' using errcode='P0002'; end if;
  v_location:=nullif(v_row->>'default_location_id','')::uuid;
  if not private.can_manage_master_data(v_location) then raise exception 'Master data access denied' using errcode='42501'; end if;
  if p_kind='customer' then delete from public.customers where id=p_id;
  else update public.transport_staffs set record_status='deleted',updated_at=now(),revision_no=revision_no+1,updated_by_user_id=auth.uid() where id=p_id; end if;
  return jsonb_build_object('id',p_id);
end $$;

create function public.set_master_data_access(p_user uuid,p_enabled boolean) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if not private.is_active_user() or not private.can_access_super_admin_features() then raise exception 'Master data access denied' using errcode='42501'; end if;
  if p_enabled is null then raise exception 'Access flag required' using errcode='22023'; end if;
  update public.profiles set can_manage_master_data=p_enabled,updated_at=now() where id=p_user and role='admin' and is_active and not can_access_super_admin_features;
  if not found then raise exception 'Active ordinary Admin required' using errcode='22023'; end if;
  return p_enabled;
end $$;
revoke all on function private.save_master_data(text,jsonb) from public,anon,authenticated;
revoke all on function public.save_customer_master_data(jsonb),public.save_transport_staff_master_data(jsonb),public.move_master_data(jsonb),public.delete_master_data(text,uuid),public.set_master_data_access(uuid,boolean) from public,anon;
grant execute on function public.save_customer_master_data(jsonb),public.save_transport_staff_master_data(jsonb),public.move_master_data(jsonb),public.delete_master_data(text,uuid),public.set_master_data_access(uuid,boolean) to authenticated;
notify pgrst,'reload schema';
