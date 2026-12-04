-- Existing ready snapshots predate the additive dried metrics; let the existing worker refresh them.
do $$ begin
  perform private.mark_dashboard_dirty(id) from public.locations where is_active;
end $$;
