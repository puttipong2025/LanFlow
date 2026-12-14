-- One effective cash representation is used by reports and daily summaries.
do $$
declare definition text;
begin
  definition := pg_get_viewdef('private.currency_cash_sources'::regclass,true);
  definition := replace(definition,'private.rubber_bill_is_payable(b.id)',
    '(private.rubber_bill_is_payable(b.id) or exists(select 1 from private.purchase_cash_baselines frozen where frozen.bill_id=b.id))');
  execute 'create or replace view private.currency_cash_sources with (security_invoker=true) as '||definition;
  definition := pg_get_functiondef('private.report_native_currency_rows(uuid)'::regprocedure);
  definition := replace(definition,'rb.net_total>0',
    '(rb.net_total>0 or exists(select 1 from private.purchase_cash_baselines frozen where frozen.bill_id=rb.id))');
  definition := replace(definition,
    'coalesce((rb.currency_payment->>''baht'')::numeric,rb.net_total)',
    'coalesce((select p.baht from private.purchase_cash_baselines p where p.bill_id=rb.id),(rb.currency_payment->>''baht'')::numeric,rb.net_total)');
  definition := replace(definition,
    'coalesce((rb.currency_payment->>''kip'')::numeric,0)',
    'coalesce((select p.kip from private.purchase_cash_baselines p where p.bill_id=rb.id),(rb.currency_payment->>''kip'')::numeric,0)');
  execute definition;
  definition := pg_get_functiondef('private.income_expense_operational_row(uuid,text,uuid,date)'::regprocedure);
  definition := replace(definition,'coalesce((b.currency_payment->>''baht'')::numeric,b.net_total)',
    'coalesce((select p.baht from private.purchase_cash_baselines p where p.bill_id=b.id),(b.currency_payment->>''baht'')::numeric,b.net_total)');
  definition := replace(definition,'sum((b.currency_payment->>''kip'')::numeric)',
    'sum(coalesce((select p.kip from private.purchase_cash_baselines p where p.bill_id=b.id),(b.currency_payment->>''kip'')::numeric))');
  definition := replace(definition,'private.rubber_bill_is_payable(b.id)',
    '(private.rubber_bill_is_payable(b.id) or exists(select 1 from private.purchase_cash_baselines frozen where frozen.bill_id=b.id))');
  execute definition;
end $$;

-- Keep the report's original cash row even if the approved payable becomes zero.
do $$
declare fn record; definition text;
begin
  for fn in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private') and p.prokind='f'
      and (p.proname like 'report_income_expense_period_rows%'
        or p.proname like 'get_income_expense%'
        or p.proname like 'income_expense_operational_row%')
  loop
    definition := pg_get_functiondef(fn.oid);
    definition := replace(definition,'rb.net_total > 0',
      '(rb.net_total > 0 or exists(select 1 from private.purchase_cash_baselines frozen where frozen.bill_id=rb.id))');
    definition := regexp_replace(definition,'\mb\.net_total > 0',
      '(b.net_total > 0 or exists(select 1 from private.purchase_cash_baselines frozen where frozen.bill_id=b.id))','g');
    definition := replace(definition,'private.rubber_bill_is_payable(rb.id)',
      '(private.rubber_bill_is_payable(rb.id) or exists(select 1 from private.purchase_cash_baselines frozen where frozen.bill_id=rb.id))');
    definition := replace(definition,'private.rubber_bill_is_payable(b.id)',
      '(private.rubber_bill_is_payable(b.id) or exists(select 1 from private.purchase_cash_baselines frozen where frozen.bill_id=b.id))');
    execute definition;
  end loop;
end $$;

-- Purchase cash settlements belong to purchase cost when calculating operating burden.
do $$
declare fn record; definition text;
begin
  for fn in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('private','public') and p.prokind='f'
      and p.prosrc like '%ie.type = ''expense'' as operating_expense%'
  loop
    definition := pg_get_functiondef(fn.oid);
    execute replace(definition,'ie.type = ''expense'' as operating_expense',
      '(ie.type = ''expense'' and not exists(select 1 from private.purchase_correction_settlements settlement
        where settlement.income_expense_id=ie.id)) as operating_expense');
  end loop;
end $$;

-- Settlements are owned by their approved correction and corrected through a new request.
create function private.guard_purchase_settlement() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from private.purchase_correction_settlements where income_expense_id=old.id) then
    raise exception 'PURCHASE_SETTLEMENT_LOCKED: แก้ส่วนต่างผ่านบิลรับซื้อต้นทาง';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
create trigger guard_purchase_settlement before update or delete on public.income_expense
for each row execute function private.guard_purchase_settlement();
revoke all on function private.guard_purchase_settlement() from public,anon,authenticated;

-- Only a correction of a bill already captured by an active report may wait across a new cutoff.
do $$
declare definition text;
begin
  definition := pg_get_functiondef('private.rubber_bill_report_blockers_before_queue(uuid,timestamp with time zone)'::regprocedure);
  definition := replace(definition,'and r.request_status = ''pending''',
    'and r.request_status = ''pending'' and not (r.locked_correction and private.active_report_no(''rubber_bill'',r.bill_id) is not null)');
  execute definition;
end $$;
notify pgrst,'reload schema';
