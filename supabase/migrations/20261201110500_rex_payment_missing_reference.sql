-- A global manager may access any branch, including a null branch. Check existence
-- explicitly so a missing REX cannot become an invalid, null-filled detail response.
do $$ declare body text;
begin
  body := pg_get_functiondef('public.get_rubber_export_payment_detail(uuid)'::regprocedure);
  body := replace(body,
    'select * into e from public.rubber_exports where id=p_export_id;',
    'select * into e from public.rubber_exports where id=p_export_id;
     if e.id is null then raise exception ''REX_NOT_FOUND: ไม่พบรายการยืนยันจ่าย''; end if;');
  execute body;
end $$;
notify pgrst,'reload schema';
