-- A preview expires at Bangkok midnight even when the policy version is unchanged.
-- Use the same transaction clock as the existing policy writer and its cleanup request.
create function public.save_history_retention_settings(
  p_retention_days integer, p_expected_updated_at timestamptz, p_expected_cutoff_date date
)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
begin
  if p_retention_days is null or p_retention_days not between 1 and 365 then
    raise exception 'HISTORY_RETENTION_INVALID';
  end if;
  if p_expected_cutoff_date is distinct from private.history_retention_cutoff_date(p_retention_days) then
    raise exception 'HISTORY_RETENTION_CONFLICT';
  end if;
  return public.save_history_retention_settings(p_retention_days, p_expected_updated_at);
end
$$;

revoke all on function public.save_history_retention_settings(integer,timestamptz,date) from public, anon;
grant execute on function public.save_history_retention_settings(integer,timestamptz,date) to authenticated, service_role;
notify pgrst, 'reload schema';
