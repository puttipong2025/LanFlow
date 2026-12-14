do $$
declare definition text;
begin
  definition := pg_get_functiondef('private.guard_payment_bundle_transfer()'::regprocedure);
  execute regexp_replace(definition,E'begin\n',E'begin\n if tg_op=''UPDATE'' and private.purchase_correction_allowed(''money_transfer'',old.id) then return new; end if;','i');
  definition := pg_get_functiondef('private.guard_rubber_export_work_transfer()'::regprocedure);
  execute regexp_replace(definition,E'begin\n',E'begin\n if tg_op=''UPDATE'' and old.transfer_type=''customer'' and private.purchase_correction_allowed(''money_transfer'',old.id) then return new; end if;','i');
  definition := pg_get_functiondef('private.guard_reported_transfer_child()'::regprocedure);
  execute replace(definition,'if v_report_no is not null then',
    'if v_report_no is not null and not (tg_op=''INSERT'' and private.purchase_correction_allowed(''money_transfer'',v_transfer_id)) then');
  definition := pg_get_functiondef('private.guard_payment_bundle_slip()'::regprocedure);
  execute regexp_replace(definition,E'begin\n',E'begin\n if tg_op=''INSERT'' and private.purchase_correction_allowed(''money_transfer'',new.transfer_id) then return new; end if;','i');
end $$;
create function public.append_purchase_transfer_slip(p_transfer_id uuid,p_expected_revision integer,p_slip jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare transfer public.money_transfers; new_slip_id uuid; paid numeric; amount numeric; summary jsonb;
begin
  if not private.is_active_user() or not private.can_access_money_transfer_module() then raise exception 'FORBIDDEN'; end if;
  select * into transfer from public.money_transfers where id=p_transfer_id;
  if transfer.id is null or not private.can_access_location(transfer.location_id) then raise exception 'FORBIDDEN'; end if;
  perform private.lock_report_locations(array[transfer.location_id]);
  select * into transfer from public.money_transfers where id=p_transfer_id for update;
  new_slip_id := (p_slip->>'id')::uuid;
  if exists(select 1 from private.purchase_transfer_supplements saved where saved.slip_id=new_slip_id
    and saved.transfer_id=p_transfer_id) then
    if exists(select 1 from public.money_transfer_slips saved where saved.id=new_slip_id
      and saved.amount=(p_slip->>'amount')::numeric and saved.fee=coalesce((p_slip->>'fee')::numeric,0)
      and saved.transaction_date=(p_slip->>'transactionDate')::timestamptz) then
      return jsonb_build_object('slipId',new_slip_id,'transferId',p_transfer_id);
    end if;
    raise exception 'MT_SLIP_CONFLICT';
  end if;
  if transfer.record_status<>'active' or transfer.transfer_type<>'customer' or transfer.bundle_parent_id is not null
    or transfer.revision_no is distinct from p_expected_revision or transfer.transfer_status<>'partial' then raise exception 'MT_REVISION_CONFLICT'; end if;
  if not exists(select 1 from private.purchase_correction_results r join public.money_transfer_items i on i.source_id=r.bill_id
    join public.money_transfers t on t.id=i.transfer_id where t.id=p_transfer_id or t.bundle_parent_id=p_transfer_id) then
    raise exception 'PURCHASE_CORRECTION_REQUIRED';
  end if;
  amount := (p_slip->>'amount')::numeric;
  if amount is null or amount<=0 or amount<>round(amount,2) or amount>999999999.99
    or (p_slip->>'transactionDate')::timestamptz>clock_timestamp()
    or not isfinite((p_slip->>'transactionDate')::timestamptz)
    or nullif(p_slip->>'transactionDate','') is null or coalesce((p_slip->>'fee')::numeric,0)<0
    or coalesce((p_slip->>'fee')::numeric,0)>999999999.99
    or coalesce((p_slip->>'fee')::numeric,0)<>round(coalesce((p_slip->>'fee')::numeric,0),2)
    or new_slip_id is null then raise exception 'MT_INVALID_SLIP'; end if;
  insert into private.purchase_correction_context values(pg_backend_pid(),txid_current(),'money_transfer',transfer.id);
  insert into public.money_transfer_slips(id,transfer_id,amount,fee,transaction_date,input_method,sort_order)
  values(new_slip_id,p_transfer_id,amount,coalesce((p_slip->>'fee')::numeric,0),(p_slip->>'transactionDate')::timestamptz,'manual',
    coalesce((select max(sort_order)+1 from public.money_transfer_slips where transfer_id=p_transfer_id),0));
  insert into private.purchase_transfer_supplements values(new_slip_id,p_transfer_id,clock_timestamp());
  select coalesce(sum(s.amount),0) into paid from public.money_transfer_slips s where s.transfer_id=p_transfer_id;
  if transfer.is_payment_bundle then
    summary := private.payment_bundle_summary(p_transfer_id);
    update public.money_transfers set transfer_status=summary->>'status',revision_no=revision_no+1 where id=p_transfer_id;
  else
    update public.money_transfers set transfer_status=case when paid+coalesce(branch_paid_amount,0)>net_amount_to_pay then 'overpaid'
      when paid+coalesce(branch_paid_amount,0)>=net_amount_to_pay then
        case when branch_paid_amount>0 then 'branch_and_transfer' else 'paid' end else 'partial' end,
      revision_no=revision_no+1 where id=p_transfer_id;
  end if;
  delete from private.purchase_correction_context where backend_pid=pg_backend_pid() and transaction_id=txid_current();
  return jsonb_build_object('slipId',new_slip_id,'transferId',p_transfer_id);
end $$;
revoke all on function public.append_purchase_transfer_slip(uuid,integer,jsonb) from public,anon;
grant execute on function public.append_purchase_transfer_slip(uuid,integer,jsonb) to authenticated;

create or replace function public.get_purchase_report_transfer_evidence(p_report_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare snapshots jsonb; supplements jsonb;
begin
 if not exists(select 1 from public.report_batches where id=p_report_id and private.can_manage_reports(location_id)) then raise exception 'FORBIDDEN'; end if;
 select coalesce(jsonb_agg(snapshot),'[]') into snapshots from private.purchase_transfer_report_evidence where report_id=p_report_id;
 select coalesce(jsonb_agg(to_jsonb(t)||jsonb_build_object('is_payment_bundle',false,'server_received_at',s.transaction_date,
   'branch_paid_amount',0,'net_amount_to_pay',s.amount,'money_transfer_slips',jsonb_build_array(to_jsonb(s)))),'[]')
 into supplements from public.report_items r join public.money_transfer_slips s on s.id=r.entity_id
 join public.money_transfers t on t.id=s.transfer_id
 where r.report_id=p_report_id and r.entity_type='purchase_transfer_supplement';
 return jsonb_build_object('snapshots',snapshots,'supplements',supplements);
end $$;
notify pgrst,'reload schema';
