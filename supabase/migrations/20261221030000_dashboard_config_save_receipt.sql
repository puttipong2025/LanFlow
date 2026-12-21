-- Return the saved configuration and its dependent reads in one transaction.
-- The existing save RPC still performs manager authorization and all writes.
create function public.save_dashboard_manager_config_with_snapshot(
  p_location_id uuid,
  p_interval_minutes integer,
  p_purchase_average_min numeric,
  p_net_cash_min numeric,
  p_stock_items jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved jsonb;
  locations jsonb;
begin
  saved := public.save_dashboard_manager_config(
    p_location_id, p_interval_minutes, p_purchase_average_min,
    p_net_cash_min, p_stock_items
  );

  select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name)
    order by l.name, l.id), '[]'::jsonb)
  into locations
  from public.locations l
  where l.is_active;

  return saved || jsonb_build_object(
    'locations', locations,
    'snapshot', public.get_dashboard_snapshot(p_location_id)
  );
end;
$$;

revoke all on function public.save_dashboard_manager_config_with_snapshot(uuid, integer, numeric, numeric, jsonb)
  from public, anon;
grant execute on function public.save_dashboard_manager_config_with_snapshot(uuid, integer, numeric, numeric, jsonb)
  to authenticated;

notify pgrst, 'reload schema';
