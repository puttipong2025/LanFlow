-- Stable daily IDs are independent of the shared document-number sequences.
create or replace function private.purchase_daily_source_id(p_product text,p_date date) returns text
language sql immutable strict set search_path='' as $$
  select case p_product when 'cassava' then 'cassava:' when 'dried_cassava' then 'dried_cassava:' else '' end || p_date::text
$$;

-- Expand only the current product-aware read paths. No historical ledger/receipt rewrite.
do $$ declare signature text; body text; match text[]; dried text; begin
  foreach signature in array array[
    'public.get_actionable_badge_counts_before_rex_payment()',
    'public.get_actionable_badge_counts_before_withdrawal_adjustments()',
    'public.get_dashboard_overview(uuid,timestamptz,text,integer)',
    'public.get_income_expense_feed_before_withdrawal_adjustments(uuid,date,date,date,text,integer)',
    'public.get_income_expense_operational_feed_20260907010000_base(uuid,text,text,text)',
    'public.get_income_expense_operational_feed_on_demand(uuid,text,text,text)',
    'private.create_branch_rubber_receipt(uuid,uuid,numeric)',
    'private.dashboard_money_source_entries_before_time_payroll_payment(text,uuid)',
    'private.income_expense_operational_row(uuid,text,uuid,date)',
    'private.report_income_expense_period_rows_before_withdrawal_adjustments(uuid)'
  ] loop
    body:=pg_get_functiondef(signature::regprocedure);
    -- Every existing two-product CASE in these functions has a string result.
    for match in select regexp_matches(body,$re$case when ([a-z_][a-z_.]*)='cassava' then '([^']*)' else '([^']*)' end$re$,'g') loop
      dried:=case match[2] when 'cassava' then 'dried_cassava' when 'cassava-export' then 'dried-cassava-export'
        when 'cassava_daily' then 'dried_cassava_daily' when 'CB-' then 'DCB-' when '21-' then '22-'
        else replace(match[2],'มันสำปะหลัง','มันแห้ง') end;
      body:=replace(body,format('case when %s=''cassava'' then %L else %L end',match[1],match[2],match[3]),
        format('case when %s=''dried_cassava'' then %L when %s=''cassava'' then %L else %L end',match[1],dried,match[1],match[2],match[3]));
    end loop;
    body:=replace(body,'case when coalesce(source_b.product_type,source_r.product_type,''rubber'')=''cassava'' then ''cassava'' else ''rubber'' end',
      'replace(coalesce(source_b.product_type,source_r.product_type,''rubber''),''_'',''-'')');
    body:=replace(body,'then ''dried_cassava'' when j.product_type','then ''dried-cassava'' when j.product_type');
    body:=replace(body,'(''rubber_daily'',''cassava_daily'')','(''rubber_daily'',''cassava_daily'',''dried_cassava_daily'')');
    -- p_source_kind expressions use the daily discriminator, not product_type.
    for match in select regexp_matches(body,$re$case when p_source_kind='cassava_daily' then '([^']*)' else '([^']*)' end$re$,'g') loop
      dried:=case match[1] when 'cassava' then 'dried_cassava' when 'CB-' then 'DCB-'
        else replace(match[1],'มันสำปะหลัง','มันแห้ง') end;
      body:=replace(body,format('case when p_source_kind=''cassava_daily'' then %L else %L end',match[1],match[2]),
        format('case when p_source_kind=''dried_cassava_daily'' then %L when p_source_kind=''cassava_daily'' then %L else %L end',dried,match[1],match[2]));
    end loop;
    execute replace(body,'มันสำปะหลัง','หัวมัน');
  end loop;
end $$;

create or replace function public.get_purchase_pending_approval_counts(p_location_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not private.is_active_user() then raise exception 'FORBIDDEN'; end if;
  with counts as (
    select r.location_id,count(*) filter(where r.product_type='rubber') rubber,
      count(*) filter(where r.product_type='cassava') cassava,count(*) filter(where r.product_type='dried_cassava') dried_cassava
    from public.rubber_bill_approval_requests r join public.locations l on l.id=r.location_id
    where r.location_id=any(p_location_ids) and r.request_status='pending' and l.is_active
      and public.can_access_location(r.location_id) and private.can_approve_rubber_bills(r.location_id)
    group by r.location_id
  ) select jsonb_build_object('rubber',coalesce(sum(rubber),0),'cassava',coalesce(sum(cassava),0),
    'dried_cassava',coalesce(sum(dried_cassava),0),'byLocation',coalesce(jsonb_object_agg(location_id::text,
      jsonb_build_object('rubber',rubber,'cassava',cassava,'dried_cassava',dried_cassava)),'{}')) into result from counts;
  return result;
end $$;

do $$ declare body text; begin
  body:=pg_get_functiondef('private.calculate_dashboard_summary(uuid)'::regprocedure);
  if position('''cassava'', private.purchase_dashboard_metrics' in body)=0 then raise exception 'DRIED_DASHBOARD_SEAM'; end if;
  execute replace(body,'''cassava'', private.purchase_dashboard_metrics(p_location_id,''cassava''),',
    '''dried_cassava'', private.purchase_dashboard_metrics(p_location_id,''dried_cassava''), ''cassava'', private.purchase_dashboard_metrics(p_location_id,''cassava''),');
  body:=pg_get_functiondef('private.get_money_weight_threshold_alert_check()'::regprocedure);
  body:=replace(body,'(''cassava_weight''::text))','(''cassava_weight''::text),(''dried_cassava_weight''::text))');
  body:=replace(body,'when g.kind=''cassava_weight'' then','when g.kind=''dried_cassava_weight'' then s.summary#>''{dried_cassava,rubberRemaining,netWeight}'' when g.kind=''cassava_weight'' then');
  execute replace(body,'in(''weight'',''cassava_weight'')','in(''weight'',''cassava_weight'',''dried_cassava_weight'')');
  body:=pg_get_functiondef('public.get_dashboard_branch_summaries()'::regprocedure);
  body:=replace(body,'''cassava'',case when',
    '''dried_cassava'',case when jsonb_typeof(s.summary#>''{dried_cassava,rubberRemaining,netWeight}'')=''number''
      and jsonb_typeof(s.summary#>''{dried_cassava,purchaseToday}'')=''object'' then jsonb_build_object(
        ''purchaseToday'',s.summary#>''{dried_cassava,purchaseToday}'',''remainingWeight'',s.summary#>''{dried_cassava,rubberRemaining,netWeight}'') else null end,
    ''cassava'',case when');
  execute body;
end $$;

notify pgrst,'reload schema';
