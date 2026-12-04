-- ALTER FUNCTION preserves PL/pgSQL source text. References qualified by the
-- original function's implicit block label must follow the new function name.
do $$
declare entry record; definition text;
begin
 for entry in select * from (values
  ('public.sync_income_expense_before_currency(jsonb)','sync_income_expense','sync_income_expense_before_currency'),
  ('public.sync_rubber_bill_before_currency(jsonb)','sync_rubber_bill','sync_rubber_bill_before_currency'),
  ('private.income_expense_operational_row_before_currency(uuid,text,uuid,date)','income_expense_operational_row','income_expense_operational_row_before_currency'),
  ('private.calculate_dashboard_summary_before_currency(uuid)','calculate_dashboard_summary','calculate_dashboard_summary_before_currency'),
  ('private.report_income_expense_period_rows_before_currency(uuid)','report_income_expense_period_rows','report_income_expense_period_rows_before_currency'),
  ('public.create_income_expense_approval_before_currency(jsonb)','create_income_expense_approval_request','create_income_expense_approval_before_currency'),
  ('public.approve_rubber_bill_before_currency(uuid)','approve_rubber_bill_approval_request','approve_rubber_bill_before_currency'),
  ('public.get_rubber_bill_feed_before_currency(uuid,text,text,text,timestamptz,text,integer)','get_rubber_bill_operational_feed_v2','get_rubber_bill_feed_before_currency'),
  ('public.start_cash_count_session_before_currency(uuid)','start_cash_count_session','start_cash_count_session_before_currency'),
  ('public.get_cash_count_session_before_currency(uuid)','get_cash_count_session','get_cash_count_session_before_currency'),
  ('public.submit_cash_count_v3_before_currency(uuid,jsonb,uuid[])','submit_cash_count_v3','submit_cash_count_v3_before_currency')
 ) as entries(signature,old_label,new_label)
 loop
  definition:=pg_get_functiondef(entry.signature::regprocedure);
  if position(entry.old_label||'.' in definition)>0 then
   execute replace(definition,entry.old_label||'.',entry.new_label||'.');
  end if;
 end loop;
end $$;
notify pgrst,'reload schema';
