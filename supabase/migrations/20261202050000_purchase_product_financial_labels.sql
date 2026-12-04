-- Financial identity remains the original source table; only display and daily grouping separate products.
do $$ declare body text; begin
  body:=replace(pg_get_functiondef('public.get_income_expense_feed_before_withdrawal_adjustments(uuid,date,date,date,text,integer)'::regprocedure),E'\r','');
  body:=replace(body,$seam$'rubber:' || rb.bill_date::text$seam$,$seam$rb.product_type || ':' || rb.bill_date::text$seam$);
  body:=replace(body,$seam$'rubber-bill-daily-expense:' || p_location_id$seam$,$seam$rb.product_type || '-bill-daily-expense:' || p_location_id$seam$);
  body:=replace(body,$seam$'RB-' || to_char(rb.bill_date$seam$, $seam$case when rb.product_type='cassava' then 'CB-' else 'RB-' end || to_char(rb.bill_date$seam$);
  body:=replace(body,$seam$'title', 'จ่ายค่ายางจากบิลยาง ' || rb.bill_count$seam$, $seam$'productType', rb.product_type, 'title', 'จ่ายค่า'||case when rb.product_type='cassava' then 'มันสำปะหลัง' else 'ยาง' end||'จากบิล ' || rb.bill_count$seam$);
  body:=replace(body,$seam$'relationLabel', 'บิลยางรวมรายวัน'$seam$, $seam$'relationLabel', case when rb.product_type='cassava' then 'บิลมันสำปะหลังรวมรายวัน' else 'บิลยางรวมรายวัน' end$seam$);
  body:=replace(body,$seam$'relationLockReason', 'รายการนี้มาจากบิลยาง ต้องแก้ไขหรือลบที่โมดูลบิลยางต้นทาง'$seam$, $seam$'relationLockReason', 'แก้ไขหรือลบที่บิลรับซื้อต้นทาง'$seam$);
  body:=replace(body,'select bill_date, sum(net_total)','select bill_date, product_type, sum(net_total)');
  body:=replace(body,'group by bill_date','group by bill_date, product_type');
  body:=replace(body,$seam$'title', 'ค่าทำงานส่งออกยาง — ' || e.export_no$seam$,
    $seam$'productType',e.product_type,'title',(case when e.product_type='cassava' then 'ค่าทำงานส่งออกมันสำปะหลัง — ' else 'ค่าทำงานส่งออกยาง — ' end) || e.export_no$seam$);
  execute body;
  body:=pg_get_functiondef('private.income_expense_feed_row_sort_key(jsonb)'::regprocedure);
  body:=replace(body,$seam$then 'rubber:' || (p_row ->> 'relationSourceId')$seam$,$seam$then coalesce(p_row->>'productType','rubber') || ':' || (p_row ->> 'relationSourceId')$seam$);
  execute body;
  body:=pg_get_functiondef('public.get_money_transfer_sources(uuid,text,text,timestamptz,uuid,integer,uuid[])'::regprocedure);
  body:=replace(body,'b.id source_id,','b.id source_id, b.product_type,');
  body:=replace(body,$seam$'sourceType', v.source_type,$seam$,$seam$'sourceType', v.source_type, 'productType', v.product_type,$seam$);
  execute body;
end $$;
