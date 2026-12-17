-- Materialized bill facts need financial fields, not whole bill rows and their
-- text/JSON snapshots. Preserve every predicate and output calculation.
do $migration$
declare
  signature regprocedure := 'private.calculate_dashboard_summary_before_currency(uuid)'::regprocedure;
  definition text;
  pattern text := '(active_bills\s+as\s*\(\s*select\s+)b\.\*(\s+from\s+public\.rubber_bills\s+b)';
begin
  definition := pg_get_functiondef(signature);
  if (select count(*) from regexp_matches(definition,pattern,'g')) <> 1 then
    raise exception 'Dashboard active bill projection changed; review before narrowing';
  end if;
  definition := regexp_replace(definition,pattern,
    '\1b.id,b.location_id,b.bill_date,b.source_rubber_export_id,b.net_weight,'
    'b.rubber_value,b.deduction_total,b.net_total,b.product_type,b.record_status\2');
  execute definition;
end
$migration$;
