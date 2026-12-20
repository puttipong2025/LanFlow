-- Only additional callers need a mapping. The initiating request stays on the run.
create table private.history_cleanup_joined_requests (
  request_id uuid primary key,
  run_id uuid not null references public.history_cleanup_runs(id) on delete cascade
);
create index history_cleanup_joined_requests_run_idx on private.history_cleanup_joined_requests(run_id);
alter table private.history_cleanup_joined_requests enable row level security;
revoke all on private.history_cleanup_joined_requests from public, anon, authenticated;

CREATE OR REPLACE FUNCTION "public"."request_history_retention_cleanup"("p_request_id" "uuid", "p_expected_updated_at" timestamp with time zone, "p_expected_cutoff_date" "date") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    SET "lock_timeout" TO '3s'
    AS $$
declare
  v_settings public.history_retention_settings%rowtype;
  v_run public.history_cleanup_runs%rowtype;
begin
  if auth.uid() is null or not private.is_active_user() or not private.can_access_super_admin_features() then
    raise exception 'FORBIDDEN: ไม่มีสิทธิ์สั่งล้างประวัติ';
  end if;
  if p_request_id is null then raise exception 'HISTORY_CLEANUP_REQUEST_INVALID'; end if;
  select * into strict v_settings from public.history_retention_settings where singleton for no key update;
  -- The settings lock serializes both request lookups and job creation with the worker.
  select * into v_run from public.history_cleanup_runs where request_id = p_request_id;
  if not found then
    select r.* into v_run from private.history_cleanup_joined_requests j
    join public.history_cleanup_runs r on r.id = j.run_id
    where j.request_id = p_request_id;
  end if;
  if found then return jsonb_build_object('status', v_run.status, 'runId', v_run.id); end if;
  if p_expected_updated_at is distinct from v_settings.updated_at
    or p_expected_cutoff_date is distinct from private.history_retention_cutoff_date(v_settings.retention_days) then
    raise exception 'HISTORY_RETENTION_CONFLICT';
  end if;
  select * into v_run from public.history_cleanup_runs where status = 'running';
  if found then
    insert into private.history_cleanup_joined_requests(request_id, run_id) values (p_request_id, v_run.id);
    return jsonb_build_object('status', v_run.status, 'runId', v_run.id);
  end if;
  insert into public.history_cleanup_runs(
    request_id, requested_by_user_id, source, retention_days, cutoff_date,
    status, settings_updated_at, remaining_counts, counts_as_of, has_more, completed_at
  ) values (
    p_request_id, auth.uid(), 'manual', v_settings.retention_days,
    private.history_retention_cutoff_date(v_settings.retention_days),
    'running', v_settings.updated_at, '{}'::jsonb, null, true, null
  ) returning * into v_run;
  return jsonb_build_object('status', v_run.status, 'runId', v_run.id);
end
$$;
