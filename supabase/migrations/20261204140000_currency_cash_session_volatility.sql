-- The original session reader expires stale sessions. PostgREST runs STABLE
-- functions in a read-only transaction, so the wrapper must remain VOLATILE.
alter function public.get_cash_count_session(uuid) volatile;
notify pgrst,'reload schema';
