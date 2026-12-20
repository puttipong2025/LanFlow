-- Apply the saved Bangkok cutoff on reads even while physical cleanup is pending.
alter policy "branch transfer delete requests read" on public.branch_transfer_delete_requests
  using (
    (private.can_access_super_admin_features() or requested_by_user_id = auth.uid())
    and private.history_terminal_row_visible(request_status, coalesce(decided_at, updated_at))
  );

alter policy history_cleanup_runs_manager_read on public.history_cleanup_runs
  using (
    private.can_access_super_admin_features()
    and (status = 'running' or coalesce(completed_at, started_at) >=
      (select private.history_retention_cutoff_date()::timestamp at time zone 'Asia/Bangkok'))
  );

-- The definer RPCs bypass RLS. Use the running-job index first and only look
-- up completed history when idle, without sorting all runs on every poll.
create or replace function private.history_cleanup_summary()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', r.id, 'status', r.status, 'source', r.source,
    'retentionDays', r.retention_days, 'cutoffDate', r.cutoff_date,
    'deletedCounts', r.deleted_counts, 'remainingCounts', r.remaining_counts,
    'countsAsOf', r.counts_as_of, 'batches', r.batches,
    'hasMore', r.has_more, 'errorMessage', r.error_message,
    'startedAt', r.started_at, 'completedAt', r.completed_at
  ) from public.history_cleanup_runs r
  where r.id = coalesce(
    (select id from public.history_cleanup_runs where status = 'running'),
    (select id from public.history_cleanup_runs
     where coalesce(completed_at, started_at) >=
       (select private.history_retention_cutoff_date()::timestamp at time zone 'Asia/Bangkok')
     order by started_at desc, id desc limit 1)
  )
$$;
