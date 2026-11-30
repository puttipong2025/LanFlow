-- Replacing weigh lines during a protected worker correction is not source loss.
-- Keep JWT behavior and unauthenticated physical-purge detection unchanged.
do $migration$
declare
  definition text;
  old_guard text := 'if auth.uid() is not null then return old; end if;';
  new_guard text := 'if auth.uid() is not null then return old; end if;
  if tg_table_name in (''rubber_bills'',''rubber_bill_items'')
    and (private.rubber_execution_job()).command_id is not null
    and (private.rubber_execution_job()).location_id=(j->>''location_id'')::uuid then
    return old;
  end if;';
begin
  definition := pg_get_functiondef('private.capture_branch_bonus_source_loss()'::regprocedure);
  if strpos(definition,old_guard)=0 then
    raise exception 'Unexpected source-loss guard definition';
  end if;
  execute replace(definition,old_guard,new_guard);
end
$migration$;
