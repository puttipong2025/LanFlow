-- Materialize metadata only. Read proposal JSON for at most the detail page.
do $$ declare body text; revised text; begin
  body:=pg_get_functiondef('public.get_rubber_approver_history(integer,uuid,uuid,date,text,text)'::regprocedure);
  revised:=replace(body,'r.bill_id,r.created_bill_id,r.proposed_payload','r.bill_id,r.created_bill_id');
  revised:=replace(revised,'r.proposed_payload->>''localBillNo''','source.proposed_payload->>''localBillNo''');
  revised:=replace(revised,'from page_rows r left join public.rubber_bills',
    'from page_rows r join public.rubber_bill_approval_requests source on source.id=r.id left join public.rubber_bills');
  if revised=body then raise exception 'History page seam changed'; end if;
  execute revised;
  -- Keep central-price errors actionable even when the admin cap is the larger allowance.
  body:=pg_get_functiondef('public.save_rubber_central_price(numeric,bigint)'::regprocedure);
  revised:=replace(body,'perform private.validate_rubber_effective_price_cap(p_central_price, v_max_allowance);',
    'perform private.validate_rubber_effective_price_cap(p_central_price, greatest(v_max_allowance,v_settings.admin_approval_allowance));');
  if revised=body then raise exception 'Central price validation seam changed'; end if;
  execute revised;
end $$;
notify pgrst,'reload schema';
