-- Native cash amounts are separate from the source's THB business value.
alter table public.locations add column if not exists show_kip_ui boolean not null default false;
alter table public.locations add column if not exists kip_exchange_rate numeric(14,4);
alter table public.locations add column if not exists kip_ui_revision integer not null default 0;
alter table public.locations add constraint kip_exchange_rate_positive check(kip_exchange_rate > 0 and kip_exchange_rate <= 999999);
alter table public.income_expense add column if not exists currency_payment jsonb;
alter table public.rubber_bills add column if not exists currency_payment jsonb;

create table private.kip_rate_history (
  location_id uuid not null references public.locations(id), revision integer not null,
  rate numeric(14,4) not null check(rate>0), created_at timestamptz not null default now(),
  actor_id uuid references public.profiles(id), primary key(location_id,revision)
);
revoke all on private.kip_rate_history from public,anon,authenticated;
grant select(show_kip_ui,kip_exchange_rate,kip_ui_revision) on public.locations to authenticated;
grant select(currency_payment) on public.income_expense, public.rubber_bills to authenticated;

create function public.save_kip_settings(p_location_id uuid,p_visible boolean,p_rate numeric,p_revision integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare l public.locations;
begin
  if not coalesce(private.is_active_user(),false) or not public.can_access_super_admin_features() then
    raise exception using errcode='42501',message='ไม่มีสิทธิ์ตั้งค่าเงินกีบ'; end if;
  if p_visible is null or p_rate is null or p_rate<=0 or p_rate>999999 or p_rate<>round(p_rate,4) then
    raise exception using errcode='22023',message='อัตราแลกเปลี่ยนไม่ถูกต้อง'; end if;
  select * into l from public.locations where id=p_location_id and is_active for update;
  if not found then raise exception using errcode='P0002',message='ไม่พบสาขา'; end if;
  if l.kip_ui_revision is distinct from p_revision then raise exception using errcode='40001',message='ค่าตั้งเปลี่ยนแล้ว กรุณาโหลดใหม่'; end if;
  update public.locations set show_kip_ui=p_visible,kip_exchange_rate=p_rate,kip_ui_revision=kip_ui_revision+1 where id=p_location_id returning * into l;
  insert into private.kip_rate_history(location_id,revision,rate,actor_id) values(l.id,l.kip_ui_revision,p_rate,auth.uid());
  return jsonb_build_object('visible',l.show_kip_ui,'rate',l.kip_exchange_rate,'revision',l.kip_ui_revision);
end $$;
revoke all on function public.save_kip_settings(uuid,boolean,numeric,integer) from public,anon;
grant execute on function public.save_kip_settings(uuid,boolean,numeric,integer) to authenticated;

create function private.validate_currency_payment(p jsonb,base numeric,loc uuid,tx_type text,is_bill boolean,old_payment jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b numeric; k numeric; r numeric; before_k numeric; expected_k numeric; kind text; mode text; direction text; expected_base numeric;
begin
  if p is null or p='null'::jsonb then return null; end if;
  if jsonb_typeof(p)<>'object' then raise exception 'ข้อมูลสกุลเงินไม่ถูกต้อง'; end if;
  b:=(p->>'baht')::numeric; k:=(p->>'kip')::numeric; r:=(p->>'rate')::numeric;
  kind:=p->>'kind'; mode:=p->>'mode'; direction:=p->>'exchangeDirection';
  if b is null or k is null or r is null or b<0 or b>999999999.99 or k<0 or k>999999999999 or r<=0 or r>999999
    or b<>round(b,2) or k<>round(k) or r<>round(r,4) or b+k<=0
    or kind not in ('direct','bill','exchange') or mode not in ('baht','mixed','kip') or kind is null or mode is null then
    raise exception 'ยอดเงินหรืออัตราไม่ถูกต้อง'; end if;
  if kind<>'exchange' and (direction is not null or (mode='baht' and k<>0) or (mode='kip' and b<>0)) then
    raise exception 'ยอดไม่ตรงกับวิธีรับ–จ่าย'; end if;
  if kind<>'exchange' and not exists(select 1 from private.kip_rate_history h where h.location_id=loc
    and h.revision=(p->>'rateRevision')::integer and h.rate=r) then
    raise exception 'ไม่พบอัตราอ้างอิงของสาขา กรุณาโหลดค่าตั้งใหม่'; end if;
  if old_payment is not null and old_payment->>'kind'<>'exchange' and r is distinct from (old_payment->>'rate')::numeric then
    raise exception 'ต้องคงอัตราประจำรายการเดิม'; end if;
  if is_bill and kind<>'bill' then raise exception 'บิลต้องใช้ยอดเงินตามบิล'; end if;
  if not is_bill and kind='bill' then raise exception 'รูปแบบรับ–จ่ายไม่ถูกต้อง'; end if;
  if kind='direct' then
    expected_base:=round(b+k/r,2); before_k:=k; expected_k:=k;
  elsif kind='bill' then
    if b>base or (mode='baht' and b<>base) then raise exception 'ยอดบาทไม่ตรงกับบิล'; end if;
    before_k:=(base-b)*r; expected_k:=round(before_k/500)*500; expected_base:=base;
    if mode<>'baht' and expected_k<=0 then raise exception 'ยอดกีบหลังปัดต้องมากกว่า 0'; end if;
  else
    if mode<>'mixed' or direction not in ('to_kip','to_baht') or direction is null or b<=0 or k<=0 then raise exception 'รายการแลกไม่ถูกต้อง'; end if;
    if (direction='to_kip' and tx_type<>'expense') or (direction='to_baht' and tx_type<>'income') then raise exception 'ทิศทางแลกไม่ตรงกับขาเงินบาท'; end if;
    expected_base:=b;
    if direction='to_kip' then before_k:=b*r; expected_k:=round(before_k/500)*500;
    else before_k:=k; expected_k:=k; if b<>round(k/r,2) then raise exception 'ยอดบาทจากการแลกไม่ถูกต้อง'; end if; end if;
  end if;
  if base is distinct from expected_base or k<>expected_k or (p->>'kipBeforeRounding')::numeric is distinct from before_k
    or (p->>'roundingDifference')::numeric is distinct from k-before_k then raise exception 'ยอดรับ–จ่ายหรือส่วนต่างไม่ตรงกับการคำนวณ'; end if;
  return p;
end $$;
revoke all on function private.validate_currency_payment(jsonb,numeric,uuid,text,boolean,jsonb) from public,anon,authenticated;

-- Existing sync/approval/numbering remains the owner. A trigger applies payment
-- only when that owner actually writes, never when an approval is merely queued.
create function private.apply_currency_payment() returns trigger language plpgsql security definer set search_path='' as $$
declare payload jsonb; p jsonb; old_p jsonb; base numeric; old_base numeric; is_bill boolean; identity text;
begin
  payload:=nullif(current_setting('app.currency_payment_payload',true),'')::jsonb;
  is_bill:=tg_table_name='rubber_bills';
  if tg_op='UPDATE' then old_p:=old.currency_payment; old_base:=case when is_bill then (to_jsonb(old)->>'net_total')::numeric else (to_jsonb(old)->>'cost')::numeric end; end if;
  base:=case when is_bill then (to_jsonb(new)->>'net_total')::numeric else (to_jsonb(new)->>'cost')::numeric end;
  identity:=new.client_temp_id;
  if payload->>'clientTempId' is not distinct from identity and payload->>'operation'<>'delete' and payload ? 'currencyPayment' then
    p:=private.validate_currency_payment(payload->'currencyPayment',base,new.location_id,
      case when is_bill then 'expense' else to_jsonb(new)->>'type' end,
      is_bill or coalesce(to_jsonb(new)->>'bill_option','')='บิลขาย',old_p);
    new.currency_payment:=p;
  elsif tg_op='UPDATE' and old_p is not null and base is distinct from old_base and new.record_status='active' then
    raise exception 'ยอดบิลเปลี่ยน ต้องตรวจและยืนยันยอดบาท–กีบใหม่';
  elsif tg_op='UPDATE' then new.currency_payment:=old_p;
  else new.currency_payment:=null;
  end if;
  return new;
end $$;
revoke all on function private.apply_currency_payment() from public,anon,authenticated;
create trigger currency_payment before insert or update on public.income_expense for each row execute function private.apply_currency_payment();
create trigger currency_payment before insert or update on public.rubber_bills for each row execute function private.apply_currency_payment();

alter function public.sync_income_expense(jsonb) rename to sync_income_expense_before_currency;
revoke all on function public.sync_income_expense_before_currency(jsonb) from public,anon,authenticated;
create function public.sync_income_expense(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; previous text:=current_setting('app.currency_payment_payload',true);
begin
  perform set_config('app.currency_payment_payload',payload::text,true);
  result:=public.sync_income_expense_before_currency(payload);
  perform set_config('app.currency_payment_payload',coalesce(previous,''),true);
  return result;
exception when others then
  perform set_config('app.currency_payment_payload',coalesce(previous,''),true); raise;
end $$;
revoke all on function public.sync_income_expense(jsonb) from public,anon;
grant execute on function public.sync_income_expense(jsonb) to authenticated,service_role;

alter function public.sync_rubber_bill(jsonb) rename to sync_rubber_bill_before_currency;
revoke all on function public.sync_rubber_bill_before_currency(jsonb) from public,anon,authenticated;
create function public.sync_rubber_bill(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; previous text:=current_setting('app.currency_payment_payload',true);
begin
  perform set_config('app.currency_payment_payload',payload::text,true);
  result:=public.sync_rubber_bill_before_currency(payload);
  perform set_config('app.currency_payment_payload',coalesce(previous,''),true);
  return result;
exception when others then
  perform set_config('app.currency_payment_payload',coalesce(previous,''),true); raise;
end $$;
revoke all on function public.sync_rubber_bill(jsonb) from public,anon;
grant execute on function public.sync_rubber_bill(jsonb) to authenticated,service_role;

create function private.currency_effects(p jsonb,base numeric,tx_type text) returns jsonb language sql immutable set search_path='' as $$
select jsonb_build_object('incomeBaht',case when tx_type='income' then coalesce((p->>'baht')::numeric,base) else 0 end,
 'expenseBaht',case when tx_type='expense' then coalesce((p->>'baht')::numeric,base) else 0 end,
 'incomeKip',case when (p->>'kind'='exchange' and tx_type='expense') or (p->>'kind'<>'exchange' and tx_type='income') then coalesce((p->>'kip')::numeric,0) else 0 end,
 'expenseKip',case when (p->>'kind'='exchange' and tx_type='income') or (p->>'kind'<>'exchange' and tx_type='expense') then coalesce((p->>'kip')::numeric,0) else 0 end);
$$;
revoke all on function private.currency_effects(jsonb,numeric,text) from public,anon,authenticated;

-- Preserve the existing row ordering, pagination, pending and relation guards.
alter function private.income_expense_operational_row(uuid,text,uuid,date) rename to income_expense_operational_row_before_currency;
create function private.income_expense_operational_row(p_location_id uuid,p_source_kind text,p_source_id uuid,p_source_date date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; p jsonb; effects jsonb;
begin
  result:=private.income_expense_operational_row_before_currency(p_location_id,p_source_kind,p_source_id,p_source_date);
  if result is null then return null; end if;
  if p_source_kind='actual' then
    select currency_payment into p from public.income_expense where id=p_source_id and location_id=p_location_id;
    if p is not null then result:=result||jsonb_build_object('currencyPayment',p,'cashEffects',private.currency_effects(p,(result->>'cost')::numeric,result->>'type')); end if;
  elsif p_source_kind in ('rubber_daily','cassava_daily','dried_cassava_daily') then
    select jsonb_build_object('incomeBaht',0,'incomeKip',0,'expenseBaht',coalesce(sum(coalesce((b.currency_payment->>'baht')::numeric,b.net_total)),0),
      'expenseKip',coalesce(sum((b.currency_payment->>'kip')::numeric),0)) into effects
    from public.rubber_bills b where b.location_id=p_location_id and b.bill_date=p_source_date and b.record_status='active'
      and b.product_type=case when p_source_kind='cassava_daily' then 'cassava' when p_source_kind='dried_cassava_daily' then 'dried_cassava' else 'rubber' end
      and private.rubber_bill_is_payable(b.id) and not exists(select 1 from public.money_transfer_items i where i.source_type='rubber_bill' and i.source_id=b.id);
    result:=result||jsonb_build_object('cashEffects',effects);
  end if;
  return result;
end $$;
revoke all on function private.income_expense_operational_row(uuid,text,uuid,date) from public,anon,authenticated;

notify pgrst,'reload schema';
