-- The existing bank-transfer command carries THB only. A confirmed LAK leg
-- cannot be silently replaced by a full-THB transfer of the source bill.
create function private.guard_kip_transfer_source() returns trigger language plpgsql security definer set search_path='' as $$
declare payment jsonb;
begin
 if new.source_type='rubber_bill' then
  select b.currency_payment into payment from public.rubber_bills b where b.id=new.source_id for update;
  if coalesce((payment->>'kip')::numeric,0)>0 then raise exception 'บิลนี้ยืนยันจ่ายกีบแล้ว กรุณาแก้การจ่ายและอนุมัติก่อนนำไปโอนบาท'; end if;
 end if;
 return new;
end $$;
revoke all on function private.guard_kip_transfer_source() from public,anon,authenticated;
create trigger guard_kip_transfer_source before insert or update of source_type,source_id on public.money_transfer_items
 for each row execute function private.guard_kip_transfer_source();
do $$
declare definition text; needle text:='b.net_total::numeric amount,';
begin
 definition:=pg_get_functiondef('public.get_money_transfer_sources(uuid,text,text,timestamptz,uuid,integer,uuid[])'::regprocedure);
 if position(needle in definition)=0 then raise exception 'Transfer source picker contract changed'; end if;
 definition:=replace(definition,needle,needle||' coalesce((b.currency_payment->>''kip'')::numeric,0)>0 has_kip_payment,');
 needle:='when s.report_lock_no is not null then ''REPORT_LOCKED''';
 if position(needle in definition)=0 then raise exception 'Transfer source reason contract changed'; end if;
 execute replace(definition,needle,'when s.has_kip_payment then ''KIP_PAYMENT_CONFIRMED'' '||needle);
end $$;
notify pgrst,'reload schema';
