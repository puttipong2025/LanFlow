-- Reject an explicit null allocation and validate currency snapshots before
-- creating pending requests, rather than reserving an unapprovable source.
do $$
declare definition text; needle text:='if p is null or p=''null''::jsonb then return null; end if;';
begin
 definition:=pg_get_functiondef('private.validate_currency_payment(jsonb,numeric,uuid,text,boolean,jsonb)'::regprocedure);
 if position(needle in definition)=0 then raise exception 'Currency null contract changed'; end if;
 execute replace(definition,needle,'if p is null or p=''null''::jsonb then raise exception ''ข้อมูลสกุลเงินไม่ถูกต้อง''; end if;');
end $$;
create function private.validate_currency_approval_payload() returns trigger language plpgsql security definer set search_path='' as $$
declare payload jsonb; prior jsonb; base numeric; direction text; is_bill boolean;
begin
 if tg_table_name='rubber_bill_approval_requests' then
  payload:=new.proposed_payload;
  if new.operation='delete' or not payload ? 'currencyPayment' then return new; end if;
  select currency_payment into prior from public.rubber_bills where id=new.bill_id;
  base:=(payload->>'netTotal')::numeric; direction:='expense'; is_bill:=true;
 else
  payload:=new.requested_payload;
  if new.requested_operation='delete' or not payload ? 'currencyPayment' then return new; end if;
  select currency_payment into prior from public.income_expense where id=new.source_income_expense_id;
  base:=new.cost; direction:=new.tx_type; is_bill:=payload->>'billOption'='บิลขาย';
 end if;
 perform private.validate_currency_payment(payload->'currencyPayment',base,new.location_id,direction,coalesce(is_bill,false),prior);
 return new;
end $$;
revoke all on function private.validate_currency_approval_payload() from public,anon,authenticated;
create trigger validate_currency_approval_payload before insert on public.income_expense_approval_requests
 for each row execute function private.validate_currency_approval_payload();
create trigger validate_currency_approval_payload before insert on public.rubber_bill_approval_requests
 for each row execute function private.validate_currency_approval_payload();
notify pgrst,'reload schema';
