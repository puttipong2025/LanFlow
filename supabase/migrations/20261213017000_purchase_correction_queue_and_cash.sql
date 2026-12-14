-- Already reported bills retain their last approved state until the correction commits.
do $$
declare definition text;
begin
  definition := pg_get_functiondef('private.rubber_bill_report_blockers(uuid,timestamp with time zone)'::regprocedure);
  definition := replace(definition,'and j.accepted_at<=p_cutoff_at',
    'and j.accepted_at<=p_cutoff_at and not (
      (j.action=''update'' and exists(select 1 from public.rubber_bills b where b.client_temp_id=j.client_temp_id
        and b.location_id=j.location_id and private.active_report_no(''rubber_bill'',b.id) is not null))
      or (j.action in (''approve'',''cancel'') and exists(select 1 from public.rubber_bill_approval_requests r
        where r.id=j.target_request_id and r.locked_correction and private.active_report_no(''rubber_bill'',r.bill_id) is not null)))');
  execute definition;
end $$;

-- Invalid source weight is a business refusal, not a transient failure to retry forever.
do $$
declare definition text;
begin
  definition := pg_get_functiondef('private.process_rubber_queue_batch(integer,uuid)'::regprocedure);
  definition := replace(definition,'elsif message like ''APPROVAL_PRICE_LIMIT_EXCEEDED:%'' then',
    'elsif j.action=''approve'' and message like ''PURCHASE_CORRECTION_WEIGHT:%'' then
       terminal:=true; code:=''PURCHASE_CORRECTION_WEIGHT'';
     elsif message like ''PURCHASE_CORRECTION_FORBIDDEN%'' then
       next_state:=''paused''; code:=''ACTOR_PERMISSION_PAUSED'';
     elsif message like ''APPROVAL_PRICE_LIMIT_EXCEEDED:%'' then');
  definition := replace(definition,'''errorCode'',code);',
    '''errorCode'',code) || case when code=''PURCHASE_CORRECTION_WEIGHT''
      then jsonb_build_object(''errorMessage'',message) else ''{}''::jsonb end;');
  execute definition;
end $$;

alter function public.submit_rubber_queue(jsonb) rename to submit_rubber_queue_before_purchase_correction;
revoke all on function public.submit_rubber_queue_before_purchase_correction(jsonb) from public,anon,authenticated;
create function public.submit_rubber_queue(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare bill uuid; request public.rubber_bill_approval_requests;
begin
  if payload->>'operation'='update' and payload->>'queueAction' is null then
    select id into bill from public.rubber_bills where client_temp_id=payload->>'clientTempId'
      and location_id=(payload->>'locationId')::uuid;
    if private.purchase_bill_locked(bill) and not private.rubber_actor_manager() then raise exception 'PURCHASE_CORRECTION_FORBIDDEN'; end if;
  elsif payload->>'queueAction' in ('approve','cancel') then
    select * into request from public.rubber_bill_approval_requests where id=(payload->>'targetRequestId')::uuid;
    if request.locked_correction and not private.rubber_actor_manager() then raise exception 'PURCHASE_CORRECTION_FORBIDDEN'; end if;
  end if;
  return public.submit_rubber_queue_before_purchase_correction(payload);
end $$;
revoke all on function public.submit_rubber_queue(jsonb) from public,anon;
grant execute on function public.submit_rubber_queue(jsonb) to authenticated;

-- Recorded branch-paid money remains effective if the associated transfer becomes partial.
do $$
declare fn record; definition text;
begin
  for fn in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='private' and p.prokind='f' and p.prosrc like '%mt.transfer_status = ''branch_and_transfer''%'
      and p.prosrc like '%mt.branch_paid_amount%'
  loop
    definition := pg_get_functiondef(fn.oid);
    execute replace(definition,'mt.transfer_status = ''branch_and_transfer''',
      '(mt.transfer_status = ''branch_and_transfer'' or exists(select 1 from private.purchase_transfer_report_evidence ev where ev.transfer_id=mt.id)
        or exists(select 1 from public.money_transfer_items affected
          join private.purchase_correction_results corrected on corrected.bill_id=affected.source_id
          where affected.source_type=''rubber_bill'' and (affected.transfer_id=mt.id or affected.transfer_id in
            (select child.id from public.money_transfers child where child.bundle_parent_id=mt.id))))');
  end loop;
  definition := pg_get_functiondef('private.report_income_expense_period_rows_before_withdrawal_adjustments(uuid)'::regprocedure);
  execute replace(definition,'m.transfer_status = ''branch_and_transfer''',
    '(m.transfer_status = ''branch_and_transfer'' or exists(select 1 from private.purchase_transfer_report_evidence ev
       where ev.transfer_id=m.id and ev.report_id=p_report_id)
     or exists(select 1 from public.money_transfer_items affected
       join private.purchase_correction_results corrected on corrected.bill_id=affected.source_id
       where affected.source_type=''rubber_bill'' and (affected.transfer_id=m.id or affected.transfer_id in
         (select child.id from public.money_transfers child where child.bundle_parent_id=m.id))))');
end $$;
-- A bundle report owns its unreported children's earlier branch cash as well as parent cash.
-- Standalone child report membership, if present, remains the sole owner of that child's cash.
do $$
declare original text; definition text;
begin
  original := pg_get_functiondef('private.report_income_expense_period_rows_before_withdrawal_adjustments(uuid)'::regprocedure);
  definition := replace(original,
    'join public.money_transfers m on m.id = i.entity_id
  where i.report_id = p_report_id
    and i.entity_type = ''bank_transfer_source''
    and m.transfer_type = ''customer''',
    'join public.money_transfers owner on owner.id = i.entity_id
  join public.money_transfers m on m.id=owner.id or (owner.is_payment_bundle
    and m.bundle_parent_id=owner.id and m.record_status=''active''
    and not exists(select 1 from public.report_items own_report where own_report.active
      and own_report.entity_type=''bank_transfer_source'' and own_report.entity_id=m.id))
  where i.report_id = p_report_id
    and i.entity_type = ''bank_transfer_source''
    and m.transfer_type = ''customer''');
  if definition=original then raise exception 'Purchase correction child cash report source drift'; end if;
  execute definition;
end $$;
notify pgrst,'reload schema';
