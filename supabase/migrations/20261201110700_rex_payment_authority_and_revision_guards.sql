-- Authority may change while waiting for the branch fence. Re-evaluate it before
-- using the request, including an already-decided idempotent result.
do $$ declare body text; patched text;
begin
  body := pg_get_functiondef('public.decide_rubber_export_payment_cancel(uuid,text)'::regprocedure);
  patched := replace(body,
    'perform private.lock_report_locations(array[r.location_id]);',
    'perform private.lock_report_locations(array[r.location_id]);
     if not private.can_delete_reports() then raise exception ''REX_FORBIDDEN: ไม่มีสิทธิ์อนุมัติ''; end if;');
  if patched = body then raise exception 'REX_PAYMENT_AUTHORITY_PATCH_FAILED'; end if;
  execute patched;
end $$;

-- Comparing a supplied integer-max revision must return conflict, not overflow.
do $$ declare f regprocedure; body text; patched text;
begin
  foreach f in array array[
    'public.confirm_rubber_export_payment(uuid,integer)'::regprocedure,
    'public.request_rubber_export_payment_cancel(uuid,integer)'::regprocedure
  ] loop
    body := pg_get_functiondef(f);
    patched := replace(body,'p.revision=p_expected_revision+1','p.revision::bigint=p_expected_revision::bigint+1');
    if patched = body then raise exception 'REX_PAYMENT_REVISION_PATCH_FAILED'; end if;
    execute patched;
  end loop;
end $$;
notify pgrst,'reload schema';
