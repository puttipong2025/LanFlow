-- The branch fence may wait for another caller that has already decided this
-- request. Inspect its committed state, not the record captured before waiting.
-- Identical decisions replay; opposing decisions still return a conflict.
do $$ declare body text; patched text;
begin
  body := pg_get_functiondef('public.decide_rubber_export_payment_cancel(uuid,text)'::regprocedure);
  patched := replace(body, 'if r.request_status<>''pending'' then',
    'select * into r from public.rubber_export_payment_cancel_requests where id=p_request_id;
     if r.id is null then raise exception ''REX_NOT_FOUND: ไม่พบคำขอ''; end if;
     if r.request_status<>''pending'' then');
  if patched = body then raise exception 'REX_PAYMENT_DECISION_RETRY_PATCH_FAILED'; end if;
  execute patched;
end $$;
notify pgrst,'reload schema';
