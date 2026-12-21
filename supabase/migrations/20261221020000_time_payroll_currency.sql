
-- Payroll cash allocation stays on the existing business source.
alter table public.financial_transactions add column currency_payment jsonb, add column payment_revision integer not null default 0;
alter table public.payroll_slips add column currency_payment jsonb, add column payment_revision integer not null default 0;
grant select(currency_payment,payment_revision) on public.financial_transactions,public.payroll_slips to authenticated;

create function private.guard_payroll_currency() returns trigger language plpgsql set search_path='' as $$
begin
 if new.currency_payment is distinct from old.currency_payment or new.payment_revision is distinct from old.payment_revision then
  if coalesce(current_setting('app.time_payroll_payment_rpc',true),'false')<>'true' then raise exception 'PAYMENT_USE_ALLOCATION_API'; end if;
 end if;
 if new.currency_payment is distinct from old.currency_payment and new.currency_payment is not null and (new.payment_channel is distinct from 'branch_and_transfer' or new.payment_transfer_amount is distinct from 0 or new.expense_location_id is null) then raise exception 'PAYMENT_INVALID_CURRENCY'; end if;
 return new;
end $$;
create trigger guard_payroll_currency before update on public.financial_transactions for each row execute function private.guard_payroll_currency();
create trigger guard_payroll_currency before update on public.payroll_slips for each row execute function private.guard_payroll_currency();

alter function private.validate_time_payroll_payment(jsonb,numeric) rename to validate_time_payroll_payment_before_currency;
create function private.validate_time_payroll_payment(p_payment jsonb,p_source_amount numeric) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb; cash jsonb:=p_payment->'currencyPayment'; validated jsonb;
begin
 result:=private.validate_time_payroll_payment_before_currency(p_payment,p_source_amount);
 if cash is not null and cash<>'null'::jsonb then
  if result->>'channel'<>'branch_and_transfer' or (result->>'transferAmount')::numeric<>0
    or cash->>'mode' not in ('kip','mixed') or cash->'kipRoundingStep' is distinct from '5000'::jsonb then raise exception 'PAYMENT_INVALID_CURRENCY'; end if;
  validated:=private.validate_purchase_currency_payment(cash,p_source_amount,(result->>'expenseLocationId')::uuid,'expense',true,null,true);
  result:=result||jsonb_build_object('currencyPayment',validated);
 end if;
 return result;
end $$;

-- The existing apply function owns report locks, transfers and source access checks.
alter function private.apply_time_payroll_payment(text,uuid,jsonb,boolean,text) rename to apply_time_payroll_payment_before_currency;
create function private.apply_time_payroll_payment(p_source_type text,p_source_id uuid,p_payment jsonb,p_require_unlocked boolean default true,p_comment text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; old_cash jsonb; rev integer; loc uuid; l public.locations%rowtype;
begin
 if p_source_type='transaction' then select currency_payment,payment_revision into old_cash,rev from public.financial_transactions where id=p_source_id for update;
 elsif p_source_type='payroll_slip' then select currency_payment,payment_revision into old_cash,rev from public.payroll_slips where id=p_source_id for update;
 else raise exception 'PAYMENT_INVALID_SOURCE'; end if;
 if p_require_unlocked and ((p_payment->>'expectedPaymentRevision')::integer is distinct from rev)
   and p_payment ? 'expectedPaymentRevision' then raise exception 'PAYMENT_REVISION_CHANGED'; end if;
 if old_cash is not null and p_require_unlocked and not p_payment ? 'expectedPaymentRevision' then raise exception 'PAYMENT_REVISION_CHANGED'; end if;
 if p_payment->'currencyPayment' is not null and p_payment->'currencyPayment'<>'null'::jsonb then
  loc:=(p_payment->>'expenseLocationId')::uuid;
  select * into l from public.locations where id=loc for share;
  if not l.show_kip_ui or l.kip_exchange_rate is distinct from (p_payment#>>'{currencyPayment,rate}')::numeric
    or l.kip_ui_revision is distinct from (p_payment#>>'{currencyPayment,rateRevision}')::integer then raise exception 'PAYMENT_RATE_CHANGED'; end if;
 end if;
 result:=private.apply_time_payroll_payment_before_currency(p_source_type,p_source_id,p_payment,p_require_unlocked,p_comment);
 if p_source_type='transaction' then update public.financial_transactions set currency_payment=result->'currencyPayment',payment_revision=payment_revision+1 where id=p_source_id;
 else update public.payroll_slips set currency_payment=result->'currencyPayment',payment_revision=payment_revision+1 where id=p_source_id; end if;
 update public.time_tracking_audit_logs set old_data=old_data||jsonb_build_object('currencyPayment',old_cash,'paymentRevision',rev),
 new_data=new_data||jsonb_build_object('currencyPayment',result->'currencyPayment','paymentRevision',rev+1)
 where record_id=p_source_id and id=(select a.id from public.time_tracking_audit_logs a where a.record_id=p_source_id order by a.created_at desc limit 1);
 return result;
end $$;

-- Replay compares native allocation as well as branch and transfer totals.
do $m$
declare definition text:=pg_get_functiondef('public.decide_time_tracking_approval_with_payment(text,uuid,text,text,jsonb)'::regprocedure);
 needle text:='and source.payment_transfer_amount = (v_allocation ->> ''transferAmount'')::numeric';
begin
 if position(needle in definition)=0 then raise exception 'approval definition drift'; end if;
 execute replace(definition,needle,needle||' and source.currency_payment is not distinct from (v_allocation->''currencyPayment'')');
end $m$;

-- Existing callers retain the original columns; API maps additional branch settings.
drop function public.get_time_payroll_payment_locations();
create function public.get_time_payroll_payment_locations()
returns table(id uuid,name text,code text,active boolean,show_kip_ui boolean,kip_exchange_rate numeric,kip_ui_revision integer)
language sql stable security definer set search_path='' as $$
 select l.id,l.name,l.code,l.is_active,l.show_kip_ui,l.kip_exchange_rate,l.kip_ui_revision
 from public.locations l where l.is_active and private.can_assign_time_tracking_expense_location(l.id) order by l.created_at,l.id;
$$;
grant execute on function public.get_time_payroll_payment_locations() to authenticated,service_role;


-- Withdrawal adjustments retain the existing baht-only adjustment dialog.
-- Add their actual cash delta and signed operating cost to the canonical reader.
do $m$
declare definition text:=pg_get_functiondef('private.calculate_dashboard_summary_before_currency(uuid)'::regprocedure);
 needle text:=$needle$    select 'expense', portion.amount, portion.affects_balance, portion.operating_expense,
      (ft.approved_at at time zone 'Asia/Bangkok')::date$needle$;
 addition text:=$addition$    select p.direction,p.amount,p.affects_balance,p.operating_expense,
      (a.approved_at at time zone 'Asia/Bangkok')::date
    from public.financial_transactions a
    cross join lateral (values
      (case when a.amount>a.adjustment_base_amount then 'expense' else 'income' end,
       abs(a.amount-a.adjustment_base_amount),true,false),
      ('expense',a.amount-a.adjustment_base_amount,false,true)
    ) p(direction,amount,affects_balance,operating_expense)
    where a.type='ADJUSTMENT' and a.status='APPROVED' and a.cancelled_at is null
      and a.expense_location_id=p_location_id
    union all
$addition$;
begin
 definition:=replace(definition,chr(13),'');
 needle:=replace(needle,chr(13),'');
 addition:=replace(addition,chr(13),'');
 if position(needle in definition)=0 then raise exception 'payroll summary definition drift'; end if;
 execute replace(definition,needle,addition||needle);
end $m$;

-- The legacy overview keeps its rows and pagination and reads canonical balances.
alter function public.get_dashboard_overview(uuid,timestamptz,text,integer) rename to get_dashboard_overview_before_payroll_currency;
create function public.get_dashboard_overview(p_location_id uuid,p_cursor_at timestamptz default null,p_cursor_key text default null,p_page_size integer default 10)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; canonical jsonb;
begin
 result:=public.get_dashboard_overview_before_payroll_currency(p_location_id,p_cursor_at,p_cursor_key,p_page_size);
 canonical:=private.calculate_dashboard_summary(p_location_id);
 return jsonb_set(result,'{summary}',(result->'summary')||jsonb_build_object(
 'netCashFlow',canonical->'netCashFlow','netCashFlowKip',canonical->'netCashFlowKip',
 'operatingExpenseAccumulated',canonical->'operatingExpenseAccumulated'));
end $$;
revoke all on function public.get_dashboard_overview(uuid,timestamptz,text,integer),
 public.get_dashboard_overview_before_payroll_currency(uuid,timestamptz,text,integer) from public,anon;
revoke all on function public.get_dashboard_overview_before_payroll_currency(uuid,timestamptz,text,integer) from authenticated;
grant execute on function public.get_dashboard_overview(uuid,timestamptz,text,integer) to authenticated,service_role;

-- Durable create receipts protect retries after the transaction committed.
create table private.payroll_create_receipts(actor_id uuid not null,request_id uuid not null,payload jsonb not null,result jsonb not null,primary key(actor_id,request_id));
alter function public.create_time_tracking_withdrawal_with_payment(uuid,numeric,date,text,jsonb,text) rename to create_time_tracking_withdrawal_before_currency;
create function public.create_time_tracking_withdrawal_with_payment(p_profile_id uuid,p_amount numeric,p_effective_date date,p_description text,p_payment jsonb,p_comment text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare rid uuid:=(p_payment->>'requestId')::uuid; payload jsonb; receipt private.payroll_create_receipts%rowtype; result jsonb;
begin
 if auth.uid() is null or not private.has_time_payroll_manager_access() or not private.can_manage_time_payroll_profile(p_profile_id) then raise exception 'Forbidden'; end if;
 if rid is null then return public.create_time_tracking_withdrawal_before_currency(p_profile_id,p_amount,p_effective_date,p_description,p_payment,p_comment); end if;
 payload:=jsonb_build_object('profile',p_profile_id,'amount',p_amount,'date',p_effective_date,'description',p_description,'payment',p_payment,'comment',p_comment);
 perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||rid::text,0));
 select * into receipt from private.payroll_create_receipts where actor_id=auth.uid() and request_id=rid;
 if found then
  if p_payment->>'expenseLocationId' is not null and not private.can_assign_time_tracking_expense_location((p_payment->>'expenseLocationId')::uuid) then raise exception 'PAYMENT_BRANCH_DENIED'; end if;
  if receipt.payload is distinct from payload then raise exception 'PAYMENT_REQUEST_CHANGED'; end if;
  return receipt.result;
 end if;
 result:=public.create_time_tracking_withdrawal_before_currency(p_profile_id,p_amount,p_effective_date,p_description,p_payment,p_comment);
 insert into private.payroll_create_receipts values(auth.uid(),rid,payload,result);
 return result;
end $$;
grant execute on function public.create_time_tracking_withdrawal_with_payment(uuid,numeric,date,text,jsonb,text) to authenticated;

-- Preserve current purchase and exchange branches and append payroll deltas.
do $m$
declare definition text:=pg_get_viewdef('private.currency_cash_sources'::regclass,true);
begin
 execute 'create or replace view private.currency_cash_sources with (security_invoker=true) as '||rtrim(definition,E';\n ')||$append$
 union all select s.id,s.expense_location_id,(s.approved_at at time zone 'Asia/Bangkok')::date,
 'withdrawal','expense',s.amount::numeric(12,2),s.currency_payment,
 s.amount-(s.currency_payment->>'baht')::numeric,-(s.currency_payment->>'kip')::numeric
 from public.financial_transactions s where s.type='WITHDRAWAL' and s.status='APPROVED' and s.cancelled_at is null and s.currency_payment is not null
 union all select s.id,s.expense_location_id,(s.approved_at at time zone 'Asia/Bangkok')::date,
 'payroll','expense',s.net_pay::numeric(12,2),s.currency_payment,
 s.net_pay-(s.currency_payment->>'baht')::numeric,-(s.currency_payment->>'kip')::numeric
 from public.payroll_slips s where s.status='APPROVED' and s.cancelled_at is null and s.currency_payment is not null
 $append$;
end $m$;

alter function private.report_native_currency_rows(uuid) rename to report_native_currency_rows_before_payroll_currency;
create function private.report_native_currency_rows(p_report_id uuid)
returns table(tx_date date,number text,entry_type text,title text,income_baht numeric,expense_baht numeric,income_kip numeric,expense_kip numeric,sort_key text)
language sql stable security definer set search_path='' as $$
 select r.tx_date,r.number,r.entry_type,r.title,r.income_baht,
 coalesce((s.cash->>'baht')::numeric,r.expense_baht),r.income_kip,coalesce((s.cash->>'kip')::numeric,r.expense_kip),r.sort_key
 from private.report_native_currency_rows_before_payroll_currency(p_report_id) r
 left join lateral (
 select ft.currency_payment cash from public.financial_transactions ft where r.sort_key='60-'||ft.id::text
 union all select ps.currency_payment from public.payroll_slips ps where r.sort_key='61-'||ps.id::text
 ) s on true;
$$;

alter function private.income_expense_operational_row(uuid,text,uuid,date) rename to income_expense_operational_row_before_payroll_currency;
create function private.income_expense_operational_row(p_location_id uuid,p_source_kind text,p_source_id uuid,p_source_date date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; cash jsonb;
begin
 result:=private.income_expense_operational_row_before_payroll_currency(p_location_id,p_source_kind,p_source_id,p_source_date);
 if result is null then return null; end if;
 if result->>'relationSourceType'='time_tracking_withdrawal' then select currency_payment into cash from public.financial_transactions where id=p_source_id;
 elsif result->>'relationSourceType'='payroll_slip' then select currency_payment into cash from public.payroll_slips where id=p_source_id; end if;
 if cash is not null then result:=result||jsonb_build_object('currencyPayment',cash,'cashEffects',private.currency_effects(cash,(result->>'cost')::numeric,'expense')); end if;
 return result;
end $$;

revoke all on private.payroll_create_receipts from public,anon,authenticated;
revoke all on function private.guard_payroll_currency(),private.validate_time_payroll_payment(jsonb,numeric),
 private.apply_time_payroll_payment(text,uuid,jsonb,boolean,text),private.validate_time_payroll_payment_before_currency(jsonb,numeric),
 private.apply_time_payroll_payment_before_currency(text,uuid,jsonb,boolean,text),
 private.report_native_currency_rows(uuid),private.report_native_currency_rows_before_payroll_currency(uuid),
 private.income_expense_operational_row(uuid,text,uuid,date),private.income_expense_operational_row_before_payroll_currency(uuid,text,uuid,date)
 from public,anon,authenticated;
revoke all on function public.create_time_tracking_withdrawal_before_currency(uuid,numeric,date,text,jsonb,text) from public,anon,authenticated;
revoke all on function public.get_time_payroll_payment_locations(),public.create_time_tracking_withdrawal_with_payment(uuid,numeric,date,text,jsonb,text) from public,anon;
notify pgrst,'reload schema';
