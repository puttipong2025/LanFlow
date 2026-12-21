-- Admin authorization always uses the request's current product and location.
-- The admission snapshot still governs purchase rules, never this permission.
do $$
begin
  if exists (
    select 1 from public.rubber_bill_approval_settings s
    left join public.rubber_approval_groups g using (product_type)
    where s.central_price + s.admin_approval_allowance
      + greatest(s.ungrouped_price_allowance,g.price_allowance) > 9999999999.99
  ) then raise exception 'RUBBER_EFFECTIVE_PRICE_CAP_INVALID: เพดานอนุมัติเกินขอบเขตที่รองรับ'; end if;
end $$;

create function private.rubber_request_price_access(r public.rubber_bill_approval_requests)
returns table(max_price numeric, price_cap numeric, reason text)
language plpgsql stable set search_path='' as $$
begin
  select case when s.product_ready and s.central_price>0 then
    s.central_price + coalesce(g.price_allowance,s.ungrouped_price_allowance) + s.admin_approval_allowance end
  into strict price_cap
  from public.rubber_bill_approval_settings s
  left join public.rubber_approval_group_locations gl
    on gl.product_type=s.product_type and gl.location_id=r.location_id
  left join public.rubber_approval_groups g on g.product_type=gl.product_type and g.id=gl.group_id
  where s.id and s.product_type=r.product_type;
  max_price:=private.rubber_request_max_price(r);
  reason:=case when price_cap is null then 'NOT_READY'
               when max_price is null then 'MISSING_PRICE'
               when max_price>price_cap then 'OVER_LIMIT' end;
  return next;
end $$;
revoke all on function private.rubber_request_price_access(public.rubber_bill_approval_requests) from public,anon,authenticated;

create or replace function public.get_rubber_approval_price_access(p_request_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not private.is_active_user() or p_request_ids is null or cardinality(p_request_ids)>100 then
    raise exception 'FORBIDDEN: คำขออ่านราคาไม่ถูกต้อง';
  end if;
  -- Keep priceCap numeric for older clients. Zero is not a usable ceiling when NOT_READY.
  return coalesce((select jsonb_agg(jsonb_build_object(
      'requestId',r.id,'maxPrice',a.max_price,'priceCap',coalesce(a.price_cap,0),
      'reason',a.reason,'allowed',private.can_access_super_admin_features() or a.reason is null))
    from public.rubber_bill_approval_requests r
    cross join lateral private.rubber_request_price_access(r) a
    where r.id=any(p_request_ids) and r.request_status='pending'
      and private.can_approve_rubber_bills(r.location_id)), '[]'::jsonb);
end $$;

create or replace function private.assert_rubber_approval_price(p_request_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare r public.rubber_bill_approval_requests%rowtype; rejection text;
begin
  perform 1 from public.profiles where id=private.rubber_execution_actor() for share;
  select * into r from public.rubber_bill_approval_requests where id=p_request_id;
  if r.id is null or not private.rubber_actor_can_approve(r.location_id) then
    raise exception 'FORBIDDEN: ไม่มีสิทธิ์อนุมัติคำขอนี้';
  end if;
  perform 1 from public.locations where id=r.location_id and is_active for share;
  if not found then raise exception 'FORBIDDEN: สาขาปิดใช้งานแล้ว'; end if;
  if private.rubber_actor_manager() then return; end if;
  perform 1 from public.user_locations where user_id=private.rubber_execution_actor() and location_id=r.location_id for share;
  if not found then raise exception 'FORBIDDEN: สิทธิ์สาขาเปลี่ยนแล้ว'; end if;
  if r.bill_id is not null then perform 1 from public.rubber_bills where id=r.bill_id for share; end if;
  -- Pair with all policy writers, including insertion of a previously absent membership.
  perform pg_advisory_xact_lock_shared(hashtextextended('rubber-approval-policy',0));
  perform 1 from public.rubber_bill_approval_settings where id and product_type=r.product_type for share;
  select a.reason into strict rejection from private.rubber_request_price_access(r) a;
  if rejection='NOT_READY' then
    raise exception 'APPROVAL_PRICE_LIMIT_EXCEEDED: ยังไม่ตั้งราคากลาง' using detail='NOT_READY';
  elsif rejection='MISSING_PRICE' then
    raise exception 'APPROVAL_PRICE_LIMIT_EXCEEDED: ข้อมูลราคารายการชั่งไม่ครบ' using detail='MISSING_PRICE';
  elsif rejection is not null then
    raise exception 'APPROVAL_PRICE_LIMIT_EXCEEDED: ราคาสูงกว่าเพดาน ต้องให้ System Manager หรือ Super Admin อนุมัติ';
  end if;
end $$;

-- Keep the terminal rejection class for older devices. Carry its reason in the receipt.
do $$
declare body text; revised text;
begin
  body:=pg_get_functiondef('private.process_rubber_queue_batch(integer,uuid)'::regprocedure);
  revised:=replace(body,$old$elsif message like 'APPROVAL_PRICE_LIMIT_EXCEEDED:%' then terminal:=true; code:='APPROVAL_PRICE_LIMIT_EXCEEDED';$old$,
    $new$elsif message like 'APPROVAL_PRICE_LIMIT_EXCEEDED:%' then
          get stacked diagnostics message = pg_exception_detail;
          terminal:=true;
          code:=case message when 'NOT_READY' then 'APPROVAL_PRICE_NOT_READY'
                             when 'MISSING_PRICE' then 'APPROVAL_PRICE_MISSING'
                             else 'APPROVAL_PRICE_LIMIT_EXCEEDED' end;$new$);
  if revised=body then raise exception 'Worker rejection handler changed'; end if;
  execute revised;
end $$;

-- The purchase allowance limit does not constrain the separate Admin allowance.
create or replace function private.validate_rubber_effective_price_cap(p_central_price numeric,p_price_allowance numeric)
returns numeric language plpgsql stable set search_path='' as $$
declare maximum numeric; admin_allowance numeric;
begin
  select s.max_price_allowance, s.admin_approval_allowance into strict maximum, admin_allowance
  from private.purchase_approval_settings s where s.id;
  if p_price_allowance>maximum then
    raise exception 'RUBBER_ALLOWANCE_LIMIT_EXCEEDED: ราคายางที่กำหนดเกินค่าสูงสุด กรุณาเพิ่มเพดานส่วนต่างราคายางก่อน';
  end if;
  if p_central_price+maximum>9999999999.99 or p_central_price+p_price_allowance+admin_allowance>9999999999.99 then
    raise exception 'RUBBER_EFFECTIVE_PRICE_CAP_INVALID: เพดานราคารวมส่วนต่างต้องไม่เกิน 9,999,999,999.99 บาท';
  end if;
  return p_central_price+p_price_allowance;
end $$;

do $$
declare body text; revised text;
begin
  body:=pg_get_functiondef('public.save_rubber_central_price(numeric,bigint)'::regprocedure);
  revised:=replace(body,'greatest(v_max_allowance,v_settings.admin_approval_allowance)','v_max_allowance');
  if revised=body then raise exception 'Central price validation changed'; end if;
  execute revised;
  body:=pg_get_functiondef('public.save_rubber_approval_control_before_products(text,numeric,bigint)'::regprocedure);
  revised:=replace(body,'s.central_price+p_value>9999999999.99',
    's.central_price+p_value+greatest(s.ungrouped_price_allowance,
      (select max(g.price_allowance) from public.rubber_approval_groups g where g.product_type=s.product_type))>9999999999.99');
  if revised=body then raise exception 'Admin allowance validation changed'; end if;
  execute revised;
  body:=pg_get_functiondef('public.get_rubber_approval_controls()'::regprocedure);
  revised:=replace(body,'''revision'',s.controls_revision','''priceRuleRevision'',s.price_rule_revision,''revision'',s.controls_revision');
  if revised=body then raise exception 'Controls revision changed'; end if;
  execute revised;
end $$;

-- Read group membership and its version in one snapshot. Leave the strict legacy DTO unchanged.
create function public.list_rubber_approval_groups_with_revision() returns jsonb
language sql stable security definer set search_path='' as $$
  select public.list_rubber_approval_groups() || jsonb_build_object('priceRuleRevision',s.price_rule_revision)
  from private.purchase_approval_settings s where s.id
$$;
revoke all on function public.list_rubber_approval_groups_with_revision() from public,anon;
grant execute on function public.list_rubber_approval_groups_with_revision() to authenticated;
notify pgrst,'reload schema';
