-- All unfinished states contribute to badges, including correction_required.
-- Ordinary CREATE INDEX works inside the migration transaction. Bound lock
-- acquisition instead of waiting behind writers; do not change role timeouts.
do $$
begin
  perform set_config('lock_timeout', '2s', true);
  execute 'create index rubber_queue_actionable
    on private.rubber_queue_jobs (location_id, product_type)
    where state <> ''done''';
end;
$$;
