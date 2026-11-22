-- State the eligibility boundary outside OR/EXISTS as well, so the existing
-- partial index can exclude durable submitted rounds before candidate traversal.
-- This changes selection cost only; the locked state/dependency rechecks remain.
do $migration$
declare
  body text;
  changed text;
begin
  body := pg_get_functiondef('private.cleanup_abandoned_cash_count_rounds(integer,integer)'::regprocedure);
  changed := replace(body,
    'where not exists (select 1 from public.cash_counts c where c.session_id = s.id)',
    'where s.status in (''active'',''cancelled'',''expired'')
        and not exists (select 1 from public.cash_counts c where c.session_id = s.id)');
  if changed = body then raise exception 'CASH_RETENTION_CANDIDATE_PATCH_FAILED'; end if;
  execute changed;
end $migration$;
