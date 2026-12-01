create function private.rubber_request_max_price(r public.rubber_bill_approval_requests) returns numeric
language plpgsql stable security definer set search_path='' as $$
declare result numeric; item jsonb; price numeric; payload jsonb;
begin
  if r.operation='delete' then
    select max(i.price) into result from public.rubber_bill_items i where i.bill_id=r.bill_id and i.item_type='weigh';
    return result;
  end if;
  payload:=r.proposed_payload;
  if jsonb_typeof(payload->'items') is distinct from 'array' then return null; end if;
  for item in select value from jsonb_array_elements(payload->'items') loop
    if item->>'itemType'='weigh' then
      if jsonb_typeof(item->'unitPrice') is distinct from 'number' then return null; end if;
      price:=(item->>'unitPrice')::numeric;
      if price<0 then return null; end if;
      result:=greatest(result,price);
    end if;
  end loop;
  return result;
end $$;

create function private.assert_rubber_approval_price(p_request_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare r public.rubber_bill_approval_requests%rowtype; s public.rubber_bill_approval_settings%rowtype; maximum numeric;
begin
  -- Keep permission/setting changes from committing between authorization and mutation.
  perform 1 from public.profiles where id=private.rubber_execution_actor() for share;
  select * into r from public.rubber_bill_approval_requests where id=p_request_id;
  if r.id is null or not private.rubber_actor_can_approve(r.location_id) then
    raise exception 'FORBIDDEN: ไม่มีสิทธิ์อนุมัติคำขอนี้';
  end if;
  if private.rubber_actor_manager() then return; end if;
  if r.bill_id is not null then perform 1 from public.rubber_bills where id=r.bill_id for share; end if;
  select * into strict s from public.rubber_bill_approval_settings where id=true for share;
  maximum:=private.rubber_request_max_price(r);
  if maximum is null or maximum>s.central_price+s.admin_approval_allowance then
    raise exception 'APPROVAL_PRICE_LIMIT_EXCEEDED: ราคาสูงกว่าเพดานหรือข้อมูลราคาไม่พร้อม ต้องให้ System Manager หรือ Super Admin อนุมัติ';
  end if;
end $$;

-- Read only the visible page of request prices; no raw proposal payload is exposed.
create function public.get_rubber_approval_price_access(p_request_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.is_active_user() or p_request_ids is null or cardinality(p_request_ids)>100 then
    raise exception 'FORBIDDEN: คำขออ่านราคาไม่ถูกต้อง';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('requestId',r.id,
    'maxPrice',private.rubber_request_max_price(r),'priceCap',s.central_price+s.admin_approval_allowance,
    'allowed',private.can_access_super_admin_features() or coalesce(private.rubber_request_max_price(r)<=s.central_price+s.admin_approval_allowance,false)))
    from public.rubber_bill_approval_requests r cross join public.rubber_bill_approval_settings s
    where r.id=any(p_request_ids) and r.request_status='pending' and s.id=true and private.can_approve_rubber_bills(r.location_id)), '[]'::jsonb);
end $$;

do $$ declare body text; revised text; begin
  body:=pg_get_functiondef('public.approve_rubber_bill_before_commands_20261028010000(uuid)'::regprocedure);
  revised:=replace(body,'  if v_request.operation = ''create'' and',
    E'  perform private.assert_rubber_approval_price(p_request_id);\n\n  if v_request.operation = ''create'' and');
  if revised=body then raise exception 'Approval price seam changed'; end if;
  execute revised;
  body:=pg_get_functiondef('public.submit_rubber_queue(jsonb)'::regprocedure);
  revised:=replace(body,'if req.id is null then stale:=true; end if;',
    'if req.id is null then stale:=true; end if;
     if action=''approve'' and not stale then perform private.assert_rubber_approval_price(target); end if;');
  if revised=body then raise exception 'Admission price seam changed'; end if;
  execute revised;
  body:=pg_get_functiondef('private.process_rubber_queue_batch(integer,uuid)'::regprocedure);
  -- Preserve existing classifications; the domain rejection must never fall through to generic retry.
  revised:=replace(body,'else code:=''RETRY_REQUIRED''; end if;',
    'elsif message like ''APPROVAL_PRICE_LIMIT_EXCEEDED:%'' then terminal:=true; code:=''APPROVAL_PRICE_LIMIT_EXCEEDED'';
     else code:=''RETRY_REQUIRED''; end if;');
  if revised=body then raise exception 'Worker price seam changed'; end if;
  execute revised;
end $$;
revoke all on function private.rubber_request_max_price(public.rubber_bill_approval_requests),
  private.assert_rubber_approval_price(uuid) from public,anon,authenticated;
revoke all on function public.get_rubber_approval_price_access(uuid[]) from public,anon;
grant execute on function public.get_rubber_approval_price_access(uuid[]) to authenticated;
notify pgrst,'reload schema';
