create view private.currency_cash_sources with (security_invoker=true) as
select ie.id,ie.location_id,ie.tx_date as business_date,'income_expense'::text as entity_type,ie.type::text as direction,
 ie.cost as source_value,ie.currency_payment as payment,
 case when ie.type='income' then 1 else -1 end*(coalesce((ie.currency_payment->>'baht')::numeric,ie.cost)-ie.cost) as baht_delta,
 case when ie.currency_payment->>'kind'='exchange' then case when ie.type='expense' then 1 else -1 end
      else case when ie.type='income' then 1 else -1 end end*coalesce((ie.currency_payment->>'kip')::numeric,0) as kip_delta
from public.income_expense ie where ie.record_status='active'
union all
select b.id,b.location_id,b.bill_date,'rubber_bill','expense',b.net_total,b.currency_payment,
 b.net_total-coalesce((b.currency_payment->>'baht')::numeric,b.net_total),-coalesce((b.currency_payment->>'kip')::numeric,0)
from public.rubber_bills b where b.record_status='active' and private.rubber_bill_is_payable(b.id)
 and not exists(select 1 from public.money_transfer_items i where i.source_type='rubber_bill' and i.source_id=b.id);
revoke all on private.currency_cash_sources from public,anon,authenticated;

alter function private.calculate_dashboard_summary(uuid) rename to calculate_dashboard_summary_before_currency;
create function private.calculate_dashboard_summary(p_location_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; delta numeric; ki numeric; ke numeric; ti numeric; te numeric; tki numeric; tke numeric; ex numeric; op numeric; purchase numeric;
begin
 result:=private.calculate_dashboard_summary_before_currency(p_location_id);
 select coalesce(sum(s.baht_delta),0),coalesce(sum(greatest(s.kip_delta,0)),0),coalesce(sum(greatest(-s.kip_delta,0)),0),
  coalesce(sum(case when s.direction='income' then s.baht_delta else 0 end) filter(where s.business_date=(now() at time zone 'Asia/Bangkok')::date),0),
  coalesce(sum(case when s.direction='expense' then -s.baht_delta else 0 end) filter(where s.business_date=(now() at time zone 'Asia/Bangkok')::date),0),
  coalesce(sum(greatest(s.kip_delta,0)) filter(where s.business_date=(now() at time zone 'Asia/Bangkok')::date),0),
  coalesce(sum(greatest(-s.kip_delta,0)) filter(where s.business_date=(now() at time zone 'Asia/Bangkok')::date),0),
  coalesce(sum(s.source_value) filter(where s.entity_type='income_expense' and s.direction='expense' and s.payment->>'kind'='exchange'),0)
 into delta,ki,ke,ti,te,tki,tke,ex from private.currency_cash_sources s where s.location_id=p_location_id;
 op:=greatest(coalesce((result->>'operatingExpenseAccumulated')::numeric,0)-ex,0);
 purchase:=(result->>'payablePurchaseAccumulated')::numeric;
 result:=result||jsonb_build_object('netCashFlow',coalesce((result->>'netCashFlow')::numeric,0)+delta,
   'netCashFlowKip',ki-ke,'cashTodayKip',jsonb_build_object('income',tki,'expense',tke,'net',tki-tke),
   'operatingExpenseAccumulated',op,'operatingBurdenPercent',case when purchase>0 then round(op/purchase*100,2) else null end);
 result:=jsonb_set(result,'{cashToday,income}',to_jsonb(coalesce((result#>>'{cashToday,income}')::numeric,0)+ti));
 result:=jsonb_set(result,'{cashToday,expense}',to_jsonb(coalesce((result#>>'{cashToday,expense}')::numeric,0)+te));
 result:=jsonb_set(result,'{cashToday,net}',to_jsonb((result#>>'{cashToday,income}')::numeric-(result#>>'{cashToday,expense}')::numeric));
 return result;
end $$;
revoke all on function private.calculate_dashboard_summary(uuid) from public,anon,authenticated;

-- Retain each source sort key; native amounts do not multiply the number of rows.
alter function private.report_income_expense_period_rows(uuid) rename to report_income_expense_period_rows_before_currency;
create function private.report_native_currency_rows(p_report_id uuid)
returns table(tx_date date,number text,entry_type text,title text,income_baht numeric,expense_baht numeric,income_kip numeric,expense_kip numeric,sort_key text)
language sql stable security definer set search_path='' as $$
select r.tx_date,r.number,r.entry_type,r.title,
 case when r.entry_type='income' then coalesce((ie.currency_payment->>'baht')::numeric,r.amount) else 0 end,
 case when r.entry_type='expense' then coalesce((ie.currency_payment->>'baht')::numeric,b.baht,r.amount) else 0 end,
 case when ie.currency_payment->>'kind'='exchange' and r.entry_type='expense' then coalesce((ie.currency_payment->>'kip')::numeric,0)
      when r.entry_type='income' and ie.currency_payment->>'kind'<>'exchange' then coalesce((ie.currency_payment->>'kip')::numeric,0) else 0 end,
 case when ie.currency_payment->>'kind'='exchange' and r.entry_type='income' then coalesce((ie.currency_payment->>'kip')::numeric,0)
      when r.entry_type='expense' and coalesce(ie.currency_payment->>'kind','')<>'exchange' then coalesce((ie.currency_payment->>'kip')::numeric,b.kip,0) else 0 end,
 r.sort_key
from private.report_income_expense_period_rows_before_currency(p_report_id) r
left join public.income_expense ie on r.sort_key='10-'||ie.id::text
left join lateral (
 select sum(coalesce((rb.currency_payment->>'baht')::numeric,rb.net_total)) as baht,sum(coalesce((rb.currency_payment->>'kip')::numeric,0)) as kip
 from public.report_items i join public.rubber_bills rb on rb.id=i.entity_id
 where i.report_id=p_report_id and i.entity_type='rubber_bill' and rb.net_total>0
 and r.sort_key=(case when rb.product_type='dried_cassava' then '22-' when rb.product_type='cassava' then '21-' else '20-' end)||rb.bill_date::text
 and not exists(select 1 from public.money_transfer_items mt where mt.source_type='rubber_bill' and mt.source_id=rb.id)
) b on true;
$$;
revoke all on function private.report_native_currency_rows(uuid) from public,anon,authenticated;
create function private.report_income_expense_period_rows(p_report_id uuid)
returns table(tx_date date,number text,entry_type text,title text,amount numeric,sort_key text)
language sql stable security definer set search_path='' as $$
 select r.tx_date,r.number,r.entry_type,r.title,r.income_baht+r.expense_baht,r.sort_key from private.report_native_currency_rows(p_report_id) r;
$$;
revoke all on function private.report_income_expense_period_rows(uuid) from public,anon,authenticated;

create or replace function public.get_report_income_expense_rows_json(p_report_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare report public.report_batches; result jsonb; opening_kip numeric; prev public.report_batches;
begin
 select * into report from public.report_batches where id=p_report_id;
 if report.id is null or not private.can_manage_reports(report.location_id) then raise exception 'ไม่มีสิทธิ์ดูรายงานนี้'; end if;
 select coalesce(sum(x.income_kip-x.expense_kip),0) into opening_kip
 from public.report_batches b cross join lateral private.report_native_currency_rows(b.id) x
 where b.location_id=report.location_id and b.status='active' and b.cutoff_at<report.cutoff_at;
 select coalesce(jsonb_agg(jsonb_build_object('tx_date',r.tx_date,'number',r.number,'entry_type',r.entry_type,'title',r.title,
  'amount',r.income_baht+r.expense_baht,'income_baht',r.income_baht,'expense_baht',r.expense_baht,'income_kip',r.income_kip,'expense_kip',r.expense_kip)
  order by r.tx_date,r.sort_key),'[]'::jsonb) into result from private.report_native_currency_rows(p_report_id) r;
 if report.previous_report_id is not null then
  select * into prev from public.report_batches where id=report.previous_report_id;
  result:=jsonb_build_array(jsonb_build_object('tx_date',(prev.cutoff_at at time zone 'Asia/Bangkok')::date,'number',prev.report_no,
    'entry_type',case when report.opening_balance>=0 then 'income' else 'expense' end,'title','ยอดยกมา','amount',abs(report.opening_balance),
    'income_baht',greatest(report.opening_balance,0),'expense_baht',greatest(-report.opening_balance,0),
    'income_kip',greatest(opening_kip,0),'expense_kip',greatest(-opening_kip,0)))||result;
 end if;
 return result;
end $$;
revoke all on function public.get_report_income_expense_rows_json(uuid) from public,anon;
grant execute on function public.get_report_income_expense_rows_json(uuid) to authenticated;
notify pgrst,'reload schema';
