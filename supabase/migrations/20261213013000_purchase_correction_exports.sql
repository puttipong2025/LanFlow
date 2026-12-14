create function private.restate_purchase_exports(source_bill uuid) returns void
language plpgsql security definer set search_path='' as $$
declare affected record; export public.rubber_exports; receipt public.rubber_bills;
  weight numeric; value numeric; payable numeric; carried numeric; receipt_age numeric; ages record;
  processed_exports uuid[] := '{}';
begin
  for affected in
    with recursive chain(bill_id,depth,path) as (
      select source_bill,0,array[source_bill]
      union all
      select next_bill.id,chain.depth+1,chain.path||next_bill.id
      from chain join public.rubber_export_items item on item.source_bill_id=chain.bill_id and item.active
      join public.rubber_bills next_bill on next_bill.source_rubber_export_id=item.export_id and next_bill.record_status='active'
      where not next_bill.id=any(chain.path)
    )
    select item.export_id,max(chain.depth) depth
    from chain join public.rubber_export_items item on item.source_bill_id=chain.bill_id and item.active
    group by item.export_id order by max(chain.depth),item.export_id
  loop
    select * into export from public.rubber_exports where id=affected.export_id for update nowait;
    processed_exports := array_append(processed_exports,export.id);
    if not pg_try_advisory_xact_lock(hashtextextended(export.location_id::text,0)) then
      raise exception using errcode='55P03',message='PURCHASE_CORRECTION_BUSY: สาขากำลังทำงาน กรุณาลองใหม่';
    end if;
    insert into private.purchase_correction_context values(pg_backend_pid(),txid_current(),'rubber_export',export.id)
      on conflict do nothing;
    update public.rubber_export_items item set net_weight=b.net_weight,
      rubber_value_amount=case when b.source_rubber_export_id is not null then b.rubber_value else b.net_rubber_value end,
      paid_amount=case when b.source_rubber_export_id is not null then b.rubber_value else b.net_total end,
      bill_date=b.bill_date,customer_name=b.customer_name,
      age_source_at=case when b.source_rubber_export_id is not null then b.received_at else coalesce(b.client_created_at,b.created_at) end,
      carried_age_hours=case when b.source_rubber_export_id is not null then b.received_age_hours end,
      age_is_estimated=case when b.source_rubber_export_id is not null then b.received_age_is_estimated
        else b.client_created_at is null end
    from public.rubber_bills b where item.export_id=export.id and item.source_bill_id=b.id and item.active;
    select sum(net_weight),sum(rubber_value_amount),sum(paid_amount) into weight,value,payable
    from public.rubber_export_items where export_id=export.id and active;
    if weight<=0 or value<=0 or export.current_weight>weight then
      raise exception 'PURCHASE_CORRECTION_WEIGHT: % ต้นทาง % กก. ชั่งจริง % กก.',export.export_no,weight,export.current_weight;
    end if;
    if export.age_cutoff_at is not null then
      select * into ages from private.rubber_export_age_summary(export.id,export.age_cutoff_at);
    end if;
    update public.rubber_exports set original_weight_total=weight,rubber_value_total=value,paid_total=payable,
      average_price=round(value/weight,2),
      weight_loss_percent=case when current_weight is not null then round((weight-current_weight)/weight*100,2) end,
      average_age_hours=case when age_cutoff_at is not null then ages.average_age_hours end,
      oldest_age_hours=case when age_cutoff_at is not null then ages.oldest_age_hours end,
      estimated_age_item_count=case when age_cutoff_at is not null then ages.estimated_age_item_count end
    where id=export.id;
    for receipt in select * from public.rubber_bills
      where source_rubber_export_id=export.id and record_status='active' for update nowait
    loop
      if not pg_try_advisory_xact_lock(hashtextextended(receipt.location_id::text,0)) then
        raise exception using errcode='55P03',message='PURCHASE_CORRECTION_BUSY: สาขาปลายทางกำลังทำงาน';
      end if;
      insert into private.purchase_correction_context values(pg_backend_pid(),txid_current(),'rubber_bill',receipt.id)
        on conflict do nothing;
      carried := round((value+export.work_total)*case when receipt.location_id=export.location_id
        then receipt.net_weight/export.current_weight else 1 end,2);
      select average_age_hours into receipt_age from private.rubber_export_raw_age_summary(export.id,receipt.received_at);
      update public.rubber_bills set rubber_value=carried,deduction_total=carried,
        average_price=round(carried/net_weight,2),revision_no=revision_no+1,received_age_hours=receipt_age
      where id=receipt.id;
      update public.rubber_bill_items set price=round(carried/receipt.net_weight,2),total=carried
      where bill_id=receipt.id and item_type='weigh';
      update public.rubber_bill_items set total=carried
      where bill_id=receipt.id and item_type='debt';
    end loop;
  end loop;
  -- A destination could publish a new onward export before its branch lock was acquired.
  -- Re-read after acquiring the affected branch locks; retry the whole transaction if the graph grew.
  if exists (
    with recursive chain(bill_id,path) as (
      select source_bill,array[source_bill]
      union all
      select b.id,c.path||b.id from chain c
      join public.rubber_export_items i on i.source_bill_id=c.bill_id and i.active
      join public.rubber_bills b on b.source_rubber_export_id=i.export_id and b.record_status='active'
      where not b.id=any(c.path)
    )
    select 1 from chain c join public.rubber_export_items i on i.source_bill_id=c.bill_id and i.active
    where not i.export_id=any(processed_exports)
  ) then
    raise exception using errcode='55P03',message='PURCHASE_CORRECTION_BUSY: เอกสารปลายทางเปลี่ยน กรุณาลองใหม่';
  end if;
end $$;
revoke all on function private.restate_purchase_exports(uuid) from public,anon,authenticated;
do $$
declare definition text;
begin
  definition := pg_get_functiondef('public.approve_rubber_bill_approval_request(uuid)'::regprocedure);
  definition := replace(definition,'insert into private.purchase_correction_results values',
    'perform private.restate_purchase_exports(after_bill.id);
     result := result||jsonb_build_object(''affectedLocationIds'',(
       select jsonb_agg(distinct b.location_id order by b.location_id)
       from private.purchase_correction_context c join public.rubber_bills b on b.id=c.entity_id
       where c.backend_pid=pg_backend_pid() and c.transaction_id=txid_current()
         and c.entity_type=''rubber_bill''));
     insert into private.purchase_correction_results values');
  execute definition;
end $$;
notify pgrst,'reload schema';
