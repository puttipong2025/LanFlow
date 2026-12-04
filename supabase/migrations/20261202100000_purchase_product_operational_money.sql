-- Both the bounded latest path and search path must split daily source identities before pagination.
do $$ declare body text; begin
  body:=pg_get_functiondef('public.get_income_expense_operational_feed_20260907010000_base(uuid,text,text,text)'::regprocedure);
  body:=replace(body,$s$select 'rubber_daily', null::uuid, b.bill_date$s$,
    $s$select case when b.product_type='cassava' then 'cassava_daily' else 'rubber_daily' end, null::uuid, b.bill_date$s$);
  body:=replace(body,$s$'rubber:' || b.bill_date::text$s$,$s$b.product_type || ':' || b.bill_date::text$s$);
  body:=replace(body,'group by b.bill_date','group by b.bill_date,b.product_type');
  execute body;

  body:=pg_get_functiondef('private.income_expense_operational_row(uuid,text,uuid,date)'::regprocedure);
  body:=replace(body,$s$elsif p_source_kind = 'rubber_daily' then$s$,$s$elsif p_source_kind in ('rubber_daily','cassava_daily') then$s$);
  body:=replace(body,$s$'rubber-bill-daily-expense:' || p_location_id$s$,
    $s$(case when p_source_kind='cassava_daily' then 'cassava' else 'rubber' end) || '-bill-daily-expense:' || p_location_id$s$);
  body:=replace(body,$s$'RB-' || to_char(p_source_date$s$,$s$(case when p_source_kind='cassava_daily' then 'CB-' else 'RB-' end) || to_char(p_source_date$s$);
  body:=replace(body,$s$'title', 'จ่ายค่ายางจากบิลยาง ' || count(*)$s$,
    $s$'productType',case when p_source_kind='cassava_daily' then 'cassava' else 'rubber' end,
     'title', (case when p_source_kind='cassava_daily' then 'จ่ายค่ามันสำปะหลังจากบิล ' else 'จ่ายค่ายางจากบิลยาง ' end) || count(*)$s$);
  body:=replace(body,$s$'relationLabel', 'บิลยางรวมรายวัน'$s$,
    $s$'relationLabel',case when p_source_kind='cassava_daily' then 'บิลมันสำปะหลังรวมรายวัน' else 'บิลยางรวมรายวัน' end$s$);
  body:=replace(body,$s$where b.location_id = p_location_id and b.bill_date = p_source_date$s$,
    $s$where b.product_type=case when p_source_kind='cassava_daily' then 'cassava' else 'rubber' end and b.location_id = p_location_id and b.bill_date = p_source_date$s$);
  body:=replace(body,$s$'relationLockReason', 'รายการนี้มาจากบิลยาง ต้องแก้ไขหรือลบที่โมดูลบิลยางต้นทาง'$s$,
    $s$'relationLockReason', 'แก้ไขหรือลบที่บิลรับซื้อต้นทาง'$s$);
  execute body;

  body:=pg_get_functiondef('public.get_income_expense_operational_feed_on_demand(uuid,text,text,text)'::regprocedure);
  body:=replace(body,$s$'rubber:' || rb.bill_date::text$s$,$s$rb.product_type || ':' || rb.bill_date::text$s$);
  body:=replace(body,$s$'rubber-bill-daily-expense:' || p_location_id$s$,$s$rb.product_type || '-bill-daily-expense:' || p_location_id$s$);
  body:=replace(body,$s$'RB-' || to_char(rb.bill_date$s$,$s$(case when rb.product_type='cassava' then 'CB-' else 'RB-' end) || to_char(rb.bill_date$s$);
  body:=replace(body,$s$'title', 'จ่ายค่ายางจากบิลยาง ' || rb.bill_count$s$,
    $s$'productType',rb.product_type,'title',(case when rb.product_type='cassava' then 'จ่ายค่ามันสำปะหลังจากบิล ' else 'จ่ายค่ายางจากบิลยาง ' end) || rb.bill_count$s$);
  body:=replace(body,$s$rb.bill_date::text, 'จ่ายค่ายางจากบิลยาง'$s$,
    $s$rb.bill_date::text, case when rb.product_type='cassava' then 'มันสำปะหลัง' else 'จ่ายค่ายางจากบิลยาง' end$s$);
  body:=replace(body,$s$'relationLabel', 'บิลยางรวมรายวัน'$s$,
    $s$'relationLabel',case when rb.product_type='cassava' then 'บิลมันสำปะหลังรวมรายวัน' else 'บิลยางรวมรายวัน' end$s$);
  body:=replace(body,'select b.bill_date, sum(b.net_total)','select b.bill_date,b.product_type, sum(b.net_total)');
  body:=replace(body,'group by b.bill_date','group by b.bill_date,b.product_type');
  execute body;

  body:=pg_get_functiondef('private.report_income_expense_period_rows_before_withdrawal_adjustments(uuid)'::regprocedure);
  body:=replace(body,$s$'RB-' || to_char(b.bill_date$s$,$s$(case when b.product_type='cassava' then 'CB-' else 'RB-' end) || to_char(b.bill_date$s$);
  body:=replace(body,$s$'จ่ายค่ายางจากบิลยาง ' || count(*)$s$,
    $s$(case when b.product_type='cassava' then 'จ่ายค่ามันสำปะหลังจากบิล ' else 'จ่ายค่ายางจากบิลยาง ' end) || count(*)$s$);
  body:=replace(body,$s$'20-' || b.bill_date::text$s$,$s$(case when b.product_type='cassava' then '21-' else '20-' end) || b.bill_date::text$s$);
  body:=replace(body,'group by b.bill_date','group by b.bill_date,b.product_type');
  execute body;
end $$;

-- Future events name their actual product. Historical event amounts and stored receipts remain frozen.
do $$ declare f text; body text; begin
  foreach f in array array['private.dashboard_money_source_entries_before_time_payroll_payment(text,uuid)',
    'private.income_expense_operational_row(uuid,text,uuid,date)',
    'private.report_income_expense_period_rows_before_withdrawal_adjustments(uuid)',
    'public.get_dashboard_overview(uuid,timestamptz,text,integer)',
    'public.get_income_expense_feed_before_withdrawal_adjustments(uuid,date,date,date,text,integer)',
    'public.get_income_expense_operational_feed_on_demand(uuid,text,text,text)'] loop
    body:=pg_get_functiondef(f::regprocedure);
    body:=replace(body,$s$'รับซื้อยาง — ' || coalesce(nullif(v_row.customer_name$s$,
      $s$(case when v_row.product_type='cassava' then 'รับซื้อมันสำปะหลัง — ' else 'รับซื้อยาง — ' end) || coalesce(nullif(v_row.customer_name$s$);
    body:=replace(body,$s$'รับซื้อยาง — ' || coalesce(nullif(b.customer_name$s$,
      $s$(case when b.product_type='cassava' then 'รับซื้อมันสำปะหลัง — ' else 'รับซื้อยาง — ' end) || coalesce(nullif(b.customer_name$s$);
    body:=replace(body,$s$'ค่าทำงานส่งออกยาง — ' || v_row.export_no$s$,
      $s$(case when v_row.product_type='cassava' then 'ค่าทำงานส่งออกมันสำปะหลัง — ' else 'ค่าทำงานส่งออกยาง — ' end) || v_row.export_no$s$);
    body:=replace(body,$s$'ค่าทำงานส่งออกยาง — ' || e.export_no$s$,
      $s$(case when e.product_type='cassava' then 'ค่าทำงานส่งออกมันสำปะหลัง — ' else 'ค่าทำงานส่งออกยาง — ' end) || e.export_no$s$);
    body:=replace(body,$s$'ค่าทำงานส่งออก — ' || e.export_no$s$,
      $s$(case when e.product_type='cassava' then 'ค่าทำงานส่งออกมันสำปะหลัง — ' else 'ค่าทำงานส่งออกยาง — ' end) || e.export_no$s$);
    body:=replace(body,$s$'ค่าทำงานส่งออกยาง', 'ค่าใช้จ่าย', e.created_by_name$s$,
      $s$case when e.product_type='cassava' then 'ค่าทำงานส่งออกมันสำปะหลัง' else 'ค่าทำงานส่งออกยาง' end, 'ค่าใช้จ่าย', e.created_by_name$s$);
    body:=replace(body,$s$'relationLabel', 'ส่งออกยาง'$s$,
      $s$'productType',e.product_type,'relationLabel',case when e.product_type='cassava' then 'ส่งออกมันสำปะหลัง' else 'ส่งออกยาง' end$s$);
    if f like '%dashboard_money_source_entries%' then
      body:=replace(body,$s$'billType', v_row.bill_type,$s$,$s$'billType', v_row.bill_type,'productType',v_row.product_type,$s$);
    end if;
    execute body;
  end loop;
end $$;
notify pgrst,'reload schema';
