-- Operational metrics are product-local. Shared financial aggregates remain across both products.
create function private.purchase_dashboard_metrics(p_location_id uuid,p_product text) returns jsonb
language sql stable security definer set search_path='' as $metrics$
  with bounds as (
    select
      (current_timestamp at time zone 'Asia/Bangkok')::date as today,
      (current_timestamp at time zone 'Asia/Bangkok')::date - 6 as from_date
  ),
  active_bills as (
    select b.*
    from public.rubber_bills b
    where b.location_id = p_location_id
      and b.product_type=p_product and b.record_status = 'active'
  ),
  customer_bill_facts as (
    select
      b.*,
      (
        exists (
          select 1
          from public.rubber_bill_items i
          where i.bill_id = b.id
            and i.item_type = 'weigh'
        )
        and not exists (
          select 1
          from public.rubber_bill_items i
          where i.bill_id = b.id
            and i.item_type = 'weigh'
            and coalesce(i.price, 0) <= 0
        )
      ) as has_price,
      private.rubber_bill_has_pending_approval(b.id) as has_pending_approval,
      exists (
        select 1
        from public.rubber_export_items i
        join public.rubber_exports e on e.id = i.export_id
        where i.source_bill_id = b.id
          and e.status = 'verified'
      ) as has_verified_export
    from active_bills b
    where b.source_rubber_export_id is null
  ),
  payable_bills as (
    select b.*
    from customer_bill_facts b
    where private.rubber_bill_is_payable(b.id)
      and not b.has_pending_approval
  ),
  today_rubber as (
    select
      count(*) as bill_count,
      coalesce(sum(b.net_weight), 0) as net_weight,
      coalesce(sum(b.net_weight) filter (
        where b.has_price and b.net_weight > 0
      ), 0) as priced_net_weight,
      coalesce(sum(b.rubber_value) filter (where b.has_price), 0) as rubber_value,
      coalesce(sum(b.deduction_total), 0) as deduction_total,
      count(*) filter (where not b.has_price) as unpriced_bill_count,
      count(*) filter (where b.has_pending_approval) as pending_approval_count,
      coalesce(sum(b.net_total) filter (
        where private.rubber_bill_is_payable(b.id)
          and not b.has_pending_approval
      ), 0) as paid_total
    from customer_bill_facts b
    cross join bounds d
    where b.bill_date = d.today
  ),
  branch_receipt_facts as (
    select
      b.net_weight,
      b.rubber_value,
      (
        exists (
          select 1
          from public.rubber_bill_items i
          where i.bill_id = b.id
            and i.item_type = 'weigh'
        )
        and not exists (
          select 1
          from public.rubber_bill_items i
          where i.bill_id = b.id
            and i.item_type = 'weigh'
            and coalesce(i.price, 0) <= 0
        )
      ) as has_price,
      case
        when source.location_id = b.location_id then 'same_branch'
        else 'cross_branch'
      end as receipt_kind,
      exists (
        select 1
        from public.rubber_export_items i
        join public.rubber_exports e on e.id = i.export_id
        where i.source_bill_id = b.id
          and e.status = 'verified'
      ) as has_verified_export
    from active_bills b
    join public.rubber_exports source on source.id = b.source_rubber_export_id
    where b.source_rubber_export_id is not null
  ),
  remaining_rubber_facts as (
    select
      b.net_weight,
      b.rubber_value,
      b.deduction_total,
      b.has_price,
      b.has_pending_approval,
      'customer'::text as receipt_kind,
      b.has_verified_export
    from customer_bill_facts b

    union all

    select
      b.net_weight,
      b.rubber_value,
      0::numeric as deduction_total,
      b.has_price,
      false as has_pending_approval,
      b.receipt_kind,
      b.has_verified_export
    from branch_receipt_facts b
  ),
  remaining_rubber as (
    select
      count(*) as bill_count,
      coalesce(sum(b.net_weight), 0) as net_weight,
      coalesce(sum(b.net_weight) filter (
        where b.has_price and b.net_weight > 0
      ), 0) as priced_net_weight,
      coalesce(sum(b.rubber_value) filter (where b.has_price), 0) as rubber_value,
      coalesce(sum(b.deduction_total), 0) as deduction_total,
      count(*) filter (
        where b.receipt_kind = 'customer' and not b.has_price
      ) as unpriced_bill_count,
      count(*) filter (
        where b.receipt_kind = 'customer' and b.has_pending_approval
      ) as pending_approval_count,
      count(*) filter (where b.receipt_kind = 'cross_branch')
        as cross_branch_bill_count,
      coalesce(sum(b.net_weight) filter (
        where b.receipt_kind = 'cross_branch'
      ), 0) as cross_branch_net_weight,
      coalesce(sum(b.rubber_value) filter (
        where b.receipt_kind = 'cross_branch' and b.has_price
      ), 0) as cross_branch_rubber_value,
      count(*) filter (where b.receipt_kind = 'same_branch')
        as same_branch_bill_count,
      coalesce(sum(b.net_weight) filter (
        where b.receipt_kind = 'same_branch'
      ), 0) as same_branch_net_weight,
      coalesce(sum(b.rubber_value) filter (
        where b.receipt_kind = 'same_branch' and b.has_price
      ), 0) as same_branch_rubber_value
    from remaining_rubber_facts b
    where not b.has_verified_export
  ),
  seven_day_purchase as (
    select
      coalesce(sum(b.net_weight), 0) as net_weight,
      coalesce(sum(b.net_total), 0) as paid_total
    from payable_bills b
    cross join bounds d
    where b.bill_date between d.from_date and d.today
  ),
  inventory_stats as (
    select coalesce(sum(b.net_weight), 0) as accumulated_net_weight
    from active_bills b
  ),
  payable_total as (
    select coalesce(sum(b.net_total), 0) as accumulated_purchase
    from payable_bills b
  ),
  export_stats as (
    select
      coalesce(sum(e.original_weight_total) filter (where e.status = 'verified'), 0)
        as accumulated_original_weight,
      count(*) filter (
        where e.status = 'verified'
          and (e.verified_at at time zone 'Asia/Bangkok')::date
            between d.from_date and d.today
      ) as seven_day_export_count,
      coalesce(sum(e.original_weight_total - e.current_weight) filter (
        where e.status = 'verified'
          and (e.verified_at at time zone 'Asia/Bangkok')::date
            between d.from_date and d.today
      ), 0) as seven_day_loss_weight,
      coalesce(sum(e.original_weight_total) filter (
        where e.status = 'verified'
          and (e.verified_at at time zone 'Asia/Bangkok')::date
            between d.from_date and d.today
      ), 0) as seven_day_original_weight
    from public.rubber_exports e
    cross join bounds d
    where e.product_type=p_product and e.location_id = p_location_id
  )
  select jsonb_build_object(
    'purchaseToday', jsonb_build_object(
      'billCount', td.bill_count,
      'netWeight', round(td.net_weight, 2),
      'paidTotal', round(td.paid_total, 2),
      'averagePrice', case
        when td.priced_net_weight > 0
          then round(td.rubber_value / td.priced_net_weight, 2)
        else null
      end,
      'rubberValue', round(td.rubber_value, 2),
      'deductionTotal', round(td.deduction_total, 2),
      'unpricedBillCount', td.unpriced_bill_count,
      'pendingApprovalCount', td.pending_approval_count
    ),
    'rubberRemaining', jsonb_build_object(
      'billCount', rr.bill_count,
      'netWeight', round(rr.net_weight, 2),
      'averagePrice', case
        when rr.priced_net_weight > 0
          then round(rr.rubber_value / rr.priced_net_weight, 2)
        else null
      end,
      'rubberValue', round(rr.rubber_value, 2),
      'deductionTotal', round(rr.deduction_total, 2),
      'unpricedBillCount', rr.unpriced_bill_count,
      'pendingApprovalCount', rr.pending_approval_count,
      'branchReceipts', jsonb_build_object(
        'crossBranch', jsonb_build_object(
          'billCount', rr.cross_branch_bill_count,
          'netWeight', round(rr.cross_branch_net_weight, 2),
          'rubberValue', round(rr.cross_branch_rubber_value, 2)
        ),
        'sameBranch', jsonb_build_object(
          'billCount', rr.same_branch_bill_count,
          'netWeight', round(rr.same_branch_net_weight, 2),
          'rubberValue', round(rr.same_branch_rubber_value, 2)
        )
      )
    ),
    'purchase7Days', jsonb_build_object(
      'paidTotal', round(sd.paid_total, 2),
      'dailyAverage', round(sd.paid_total / 7, 2),
      'netWeight', round(sd.net_weight, 2),
      'averageCostPerKg', case
        when sd.net_weight > 0
          then round(sd.paid_total / sd.net_weight, 2)
        else null
      end
    ),
    'rubberInventoryWeight', round(
      inventory.accumulated_net_weight - es.accumulated_original_weight,
      2
    ),
    'waterLoss7Days', jsonb_build_object(
      'exportCount', es.seven_day_export_count,
      'weight', round(es.seven_day_loss_weight, 2),
      'percent', case
        when es.seven_day_original_weight > 0
          then round(es.seven_day_loss_weight / es.seven_day_original_weight * 100, 2)
        else null
      end
    )
  )
  from today_rubber td cross join remaining_rubber rr cross join seven_day_purchase sd
  cross join inventory_stats inventory cross join export_stats es
$metrics$;
revoke all on function private.purchase_dashboard_metrics(uuid,text) from public,anon,authenticated;

do $$ declare body text; begin
  body:=replace(pg_get_functiondef('private.calculate_dashboard_summary(uuid)'::regprocedure),E'\r','');
  -- Keep payable_bills/payable_total shared because they also drive the cash balance.
  body:=replace(body,'where b.bill_date = d.today','where b.product_type=''rubber'' and b.bill_date = d.today');
  body:=replace(body,'      b.net_weight,','      b.product_type, b.net_weight,');
  body:=replace(body,'where not b.has_verified_export','where b.product_type=''rubber'' and not b.has_verified_export');
  body:=replace(body,'where b.bill_date between d.from_date and d.today','where b.product_type=''rubber'' and b.bill_date between d.from_date and d.today');
  body:=replace(body,'from active_bills b
  ),
  payable_total','from active_bills b where b.product_type=''rubber''
  ),
  payable_total');
  body:=replace(body,'where e.location_id = p_location_id
  ),
  stock_balances','where e.product_type=''rubber'' and e.location_id = p_location_id
  ),
  stock_balances');
  body:=replace(body,'''stock'', jsonb_build_object(','''cassava'', private.purchase_dashboard_metrics(p_location_id,''cassava''), ''stock'', jsonb_build_object(');
  execute body;
end $$;

-- Management is scoped by product; the single poller checks every configured group.
do $$ declare f text; body text; begin
  foreach f in array array['public.list_rubber_weight_alert_groups()',
    'private.validate_rubber_weight_alert_group_input(uuid,uuid[],integer)',
    'public.create_rubber_weight_alert_group(uuid[],integer)',
    'public.update_rubber_weight_alert_group(uuid,uuid[],integer)',
    'public.delete_rubber_weight_alert_group(uuid)'] loop
    body:=replace(pg_get_functiondef(f::regprocedure),E'\r','');
    body:=replace(body,'public.rubber_weight_alert_group_locations','private.purchase_weight_alert_group_locations');
    body:=replace(body,'public.rubber_weight_alert_groups','private.purchase_weight_alert_groups');
    body:=replace(body,'group by g.id','group by g.id,g.threshold_kg,g.created_at');
    execute body;
  end loop;
  body:=replace(pg_get_functiondef('private.get_money_weight_threshold_alert_check()'::regprocedure),E'\r','');
  body:=replace(body,$seam$select 'weight', id, threshold_kg,$seam$,$seam$select case when product_type='cassava' then 'cassava_weight' else 'weight' end, id, threshold_kg,$seam$);
  body:=replace(body,$seam$select 'weight', group_id, location_id from public.rubber_weight_alert_group_locations$seam$,
    $seam$select case when product_type='cassava' then 'cassava_weight' else 'weight' end, group_id, location_id from public.rubber_weight_alert_group_locations$seam$);
  body:=replace(body,$seam$else s.summary #> '{rubberRemaining,netWeight}' end$seam$,
    $seam$when g.kind='cassava_weight' then s.summary #> '{cassava,rubberRemaining,netWeight}' else s.summary #> '{rubberRemaining,netWeight}' end$seam$);
  body:=replace(body,$seam$kind = 'weight' and value > threshold$seam$,$seam$kind in ('weight','cassava_weight') and value > threshold$seam$);
  execute body;
end $$;
