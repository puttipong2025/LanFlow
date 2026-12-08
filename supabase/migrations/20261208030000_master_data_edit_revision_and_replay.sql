-- Use existing command receipts for edits and reject stale form revisions.
create or replace function private.save_master_data(p_kind text,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_id uuid := nullif(payload->>(case when p_kind='customer' then 'customerId' else 'staffId' end),'')::uuid;
  v_table text := case when p_kind='customer' then 'customers' else 'transport_staffs' end;
  v_operation text := case when v_id is null then p_kind else p_kind||'-update' end;
  v_key text := nullif(payload->>(case when v_id is null then 'idempotencyKey' else 'requestId' end),'');
  v_location uuid; v_expected integer; v_revision integer;
  v_old private.master_data_commands%rowtype; v_result jsonb; v_payload jsonb:=payload; v_member text; v_row jsonb;
begin
  if not private.is_active_user() then raise exception 'Master data access denied' using errcode='42501'; end if;
  if nullif(btrim(v_key),'') is not null and length(v_key)<=200 then
    -- Match the lock order used by move: request identity before the source row.
    perform pg_advisory_xact_lock(hashtextextended('master-request:'||auth.uid()::text||':'||v_key,0));
    select * into v_old from private.master_data_commands where actor_id=auth.uid() and request_key=v_key;
    if found then
      if v_old.kind<>v_operation or v_old.payload_hash<>encode(sha256(convert_to(payload::text,'UTF8')),'hex') then
        raise exception 'Request identity conflict' using errcode='22023';
      end if;
      v_location:=case when v_old.result ? 'locationId' then nullif(v_old.result->>'locationId','')::uuid
        else nullif(payload->>'defaultLocationId','')::uuid end;
      if not private.can_manage_master_data(v_location) then raise exception 'Master data access denied' using errcode='42501'; end if;
      return v_old.result;
    end if;
  end if;
  if v_id is not null then
    execute format('select to_jsonb(t) from public.%I t where id=$1 for update',v_table) into v_row using v_id;
    if v_row is null then raise exception 'Master record not found' using errcode='P0002'; end if;
    v_location:=nullif(v_row->>'default_location_id','')::uuid;
  else v_location:=nullif(payload->>'defaultLocationId','')::uuid; end if;
  if not private.can_manage_master_data(v_location) then raise exception 'Master data access denied' using errcode='42501'; end if;
  if v_id is not null and coalesce(v_row->>'record_status','active')<>'active' then
    raise exception 'Master record not found' using errcode='P0002';
  end if;
  if nullif(btrim(v_key),'') is null or length(v_key)>200 then raise exception 'Request identity required' using errcode='22023'; end if;
  v_payload:=jsonb_set(v_payload,'{defaultLocationId}',coalesce(to_jsonb(v_location),'null'::jsonb));
  if v_id is null then
    v_member:=private.next_master_member_id(p_kind);
  else
    if jsonb_typeof(payload->'expectedRevisionNo') is distinct from 'number'
      or (payload->>'expectedRevisionNo') !~ '^[0-9]+$' then
      raise exception 'Expected revision required' using errcode='22023';
    end if;
    v_expected:=(payload->>'expectedRevisionNo')::integer;
    if v_expected is distinct from (v_row->>'revision_no')::integer then
      raise exception 'Record changed; reload before saving' using errcode='40001';
    end if;
    v_member:=v_row->>'legacy_member_id';
  end if;
  v_payload:=jsonb_set(v_payload,'{legacyMemberId}',coalesce(to_jsonb(v_member),'null'::jsonb));
  if p_kind='customer' then v_result:=private.save_customer_master_data_base(v_payload);
  else v_result:=private.save_transport_staff_master_data_base(v_payload); end if;
  execute format('select revision_no from public.%I where id=$1',v_table) into v_revision using (v_result->>'id')::uuid;
  v_result:=v_result||jsonb_build_object('memberId',v_member,'revisionNo',v_revision,'locationId',v_location);
  insert into private.master_data_commands(actor_id,request_key,kind,payload_hash,result)
    values(auth.uid(),v_key,v_operation,encode(sha256(convert_to(payload::text,'UTF8')),'hex'),v_result);
  return v_result;
end $$;
notify pgrst,'reload schema';
