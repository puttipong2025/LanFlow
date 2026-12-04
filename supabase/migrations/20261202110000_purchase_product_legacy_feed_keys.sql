-- Preserve the legacy receive/pay cursor convention while giving cassava a distinct daily source identity.
-- Older clients derive a daily sort key as 'rubber:' || relationSourceId; keep that valid for both products.
create function private.purchase_daily_source_id(p_product text,p_date date) returns text
language sql immutable strict set search_path='' as $$
  select case when p_product='cassava' then 'cassava:' else '' end || p_date::text
$$;
revoke all on function private.purchase_daily_source_id(text,date) from public,anon,authenticated;
do $$ declare f text; body text; begin
  foreach f in array array[
    'public.get_income_expense_feed_before_withdrawal_adjustments(uuid,date,date,date,text,integer)',
    'public.get_income_expense_operational_feed_on_demand(uuid,text,text,text)',
    'public.get_income_expense_operational_feed_20260907010000_base(uuid,text,text,text)',
    'private.income_expense_operational_row(uuid,text,uuid,date)'
  ] loop
    body:=pg_get_functiondef(f::regprocedure);
    body:=replace(body,$s$rb.product_type || ':' || rb.bill_date::text$s$,
      $s$'rubber:' || private.purchase_daily_source_id(rb.product_type,rb.bill_date)$s$);
    body:=replace(body,$s$b.product_type || ':' || b.bill_date::text$s$,
      $s$'rubber:' || private.purchase_daily_source_id(b.product_type,b.bill_date)$s$);
    body:=replace(body,$s$'relationSourceId', rb.bill_date$s$,
      $s$'relationSourceId', private.purchase_daily_source_id(rb.product_type,rb.bill_date)$s$);
    body:=replace(body,$s$'relationSourceId', p_source_date$s$,
      $s$'relationSourceId', private.purchase_daily_source_id(case when p_source_kind='cassava_daily' then 'cassava' else 'rubber' end,p_source_date)$s$);
    execute body;
  end loop;
  body:=pg_get_functiondef('private.income_expense_feed_row_sort_key(jsonb)'::regprocedure);
  body:=replace(body,$s$coalesce(p_row->>'productType','rubber') || ':' || (p_row ->> 'relationSourceId')$s$,
    $s$'rubber:' || (p_row ->> 'relationSourceId')$s$);
  execute body;
end $$;
