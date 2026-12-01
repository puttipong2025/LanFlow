-- Dashboard functions contain both physical-rubber and cash calculations. Only
-- their branch work-expense row uses payment eligibility/time. Stock, receipts,
-- export counts and water-loss statistics always use the original REX snapshot.
do $$ declare f regprocedure; body text; patched text; financial_sources integer;
begin
  foreach f in array array[
    'private.calculate_dashboard_summary(uuid)'::regprocedure,
    'public.get_dashboard_overview(uuid,timestamptz,text,integer)'::regprocedure
  ] loop
    body := pg_get_functiondef(f);
    patched := replace(body,'private.rubber_export_financial_source','public.rubber_exports');
    patched := regexp_replace(patched,
      'from public\.rubber_exports e(\s+where e\.location_id = p_location_id\s+and e\.status = ''verified''\s+and e\.expense_destination = ''branch''\s+and e\.work_total > 0)',
      'from private.rubber_export_financial_source e\1','g');
    select count(*) into financial_sources from regexp_matches(patched,'private\.rubber_export_financial_source','g');
    if patched = body or financial_sources <> 1 then raise exception 'REX_PAYMENT_DASHBOARD_BOUNDARY_PATCH_FAILED'; end if;
    execute patched;
  end loop;
end $$;
notify pgrst,'reload schema';
