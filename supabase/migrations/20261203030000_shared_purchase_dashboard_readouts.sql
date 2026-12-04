-- One existing weight-group source; do not silently discard a legacy cassava setup.
do $$ begin
  if exists(select 1 from public.rubber_weight_alert_groups where product_type='cassava')
    or exists(select 1 from public.rubber_weight_alert_group_locations where product_type='cassava') then
    raise exception 'SHARED_WEIGHT_GROUP_MAPPING_REQUIRED';
  end if;
end $$;

-- Each administrative RPC uses the original rubber groups, regardless of the
-- purchase header. LOCAL configuration ends with this RPC transaction.
do $$ declare signature text; body text; begin
  foreach signature in array array[
    'public.list_rubber_weight_alert_groups()',
    'public.create_rubber_weight_alert_group(uuid[],integer)',
    'public.update_rubber_weight_alert_group(uuid,uuid[],integer)',
    'public.delete_rubber_weight_alert_group(uuid)'
  ] loop
    body:=pg_get_functiondef(signature::regprocedure);
    if position(E'begin\n' in body)=0 then raise exception 'WEIGHT_RPC_SEAM_MISSING: %',signature; end if;
    body:=overlay(body placing E'begin\n  perform set_config(''lanflow.purchase_product'',''rubber'',true);\n'
      from position(E'begin\n' in body) for length(E'begin\n'));
    execute body;
  end loop;
end $$;

create or replace function private.get_money_weight_threshold_alert_check()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not private.can_access_business_modules() then raise exception 'FORBIDDEN: ไม่มีสิทธิ์ตรวจการแจ้งเตือน'; end if;
  with groups as (
    select 'cash'::text kind,id,threshold_amount threshold,
      row_number() over(order by created_at,id)::integer group_order
    from public.cash_alert_groups
    union all
    select kinds.kind,g.id,g.threshold_kg,
      row_number() over(partition by kinds.kind order by g.created_at,g.id)::integer
    from public.rubber_weight_alert_groups g
    cross join (values('weight'::text),('cassava_weight'::text)) kinds(kind)
    where g.product_type='rubber'
  ), members as (
    select 'cash'::text kind,group_id,location_id from public.cash_alert_group_locations
    union all
    select kinds.kind,m.group_id,m.location_id
    from public.rubber_weight_alert_group_locations m
    cross join (values('weight'::text),('cassava_weight'::text)) kinds(kind)
    where m.product_type='rubber'
  ), scope as (
    select g.*,l.id location_id,l.name location_name,s.status,s.calculated_at,
      case when g.kind='cash' then s.summary->'netCashFlow'
        when g.kind='cassava_weight' then s.summary#>'{cassava,rubberRemaining,netWeight}'
        else s.summary#>'{rubberRemaining,netWeight}' end metric
    from groups g join members m on m.kind=g.kind and m.group_id=g.id
    join public.locations l on l.id=m.location_id
    left join public.dashboard_branch_snapshots s on s.location_id=l.id
    where l.is_active and public.can_access_location(l.id)
  ), measured as (
    select *,case when status='ready' and jsonb_typeof(metric)='number' then metric::text::numeric end value from scope
  )
  select jsonb_build_object(
    'config',public.get_rubber_weight_alert_config(),
    'checkedCount',count(value),'configuredCount',count(*),
    'configuredWeightCount',count(*) filter(where kind='weight'),
    'candidates',coalesce(jsonb_agg(jsonb_build_object(
      'kind',kind,'locationId',location_id,'locationName',location_name,
      'groupId',id,'groupOrder',group_order,'threshold',threshold,'value',value,'calculatedAt',calculated_at
    ) order by kind,group_order,case when kind='cash' then value else -value end,location_name,location_id)
      filter(where (kind='cash' and value<threshold) or (kind in('weight','cassava_weight') and value>threshold)),'[]'::jsonb),
    'unavailable',coalesce(jsonb_agg(jsonb_build_object(
      'kind',kind,'locationId',location_id,'locationName',location_name,
      'reason',case when status is null then 'missing_snapshot' when status<>'ready' then 'not_ready' else 'missing_metric' end
    ) order by kind,location_name,location_id) filter(where value is null),'[]'::jsonb)
  ) into result from measured;
  return result;
end $$;
revoke all on function private.get_money_weight_threshold_alert_check() from public,anon,authenticated;

create or replace function public.get_dashboard_branch_summaries()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare payload jsonb;
begin
  if not private.is_active_user() then raise exception 'Access denied'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'locationId',l.id,'snapshotStatus',s.status,'calculatedAt',s.calculated_at,
    'isOverdue',coalesce(s.status<>'ready' and s.pending_since+make_interval(mins=>settings.interval_minutes)<now(),false),
    'cashStatus',case when s.summary is null then 'no_data' when cg.id is null then 'unconfigured'
      when (s.summary->>'netCashFlow')::numeric<cg.threshold_amount then 'low' else 'normal' end,
    'weightThresholdKg',wg.threshold_kg,
    'summary',case when s.summary is null then null else jsonb_build_object(
      'netCashFlow',s.summary->'netCashFlow',
      'rubberInventoryWeight',s.summary->'rubberInventoryWeight','purchaseToday',s.summary->'purchaseToday',
      'products',jsonb_build_object(
        'rubber',case when jsonb_typeof(s.summary#>'{rubberRemaining,netWeight}')='number'
          and jsonb_typeof(s.summary->'purchaseToday')='object' then jsonb_build_object(
            'purchaseToday',s.summary->'purchaseToday','remainingWeight',s.summary#>'{rubberRemaining,netWeight}') else null end,
        'cassava',case when jsonb_typeof(s.summary#>'{cassava,rubberRemaining,netWeight}')='number'
          and jsonb_typeof(s.summary#>'{cassava,purchaseToday}')='object' then jsonb_build_object(
            'purchaseToday',s.summary#>'{cassava,purchaseToday}','remainingWeight',s.summary#>'{cassava,rubberRemaining,netWeight}') else null end
      )
    ) end
  ) order by l.created_at,l.id),'[]'::jsonb) into payload
  from public.locations l cross join public.dashboard_refresh_settings settings
  left join public.dashboard_branch_snapshots s on s.location_id=l.id
  left join public.cash_alert_group_locations cm on cm.location_id=l.id
  left join public.cash_alert_groups cg on cg.id=cm.group_id
  left join public.rubber_weight_alert_group_locations wm on wm.location_id=l.id and wm.product_type='rubber'
  left join public.rubber_weight_alert_groups wg on wg.id=wm.group_id and wg.product_type='rubber'
  where l.is_active and settings.id=true and public.can_access_location(l.id);
  return payload;
end $$;
revoke all on function public.get_dashboard_branch_summaries() from public,anon;
grant execute on function public.get_dashboard_branch_summaries() to authenticated;
