create table private.purchase_correction_settlements (
  request_id uuid not null,
  currency text not null check (currency in ('baht','kip')),
  bill_id uuid not null references public.rubber_bills(id),
  amount numeric not null,
  income_expense_id uuid not null unique references public.income_expense(id),
  primary key (request_id,currency)
);
revoke all on private.purchase_correction_settlements from public,anon,authenticated;

-- The decision preview must admit precisely the same locked updates as execution.
do $$
declare definition text;
begin
  definition := pg_get_functiondef('private.rubber_bill_submission_decision(jsonb)'::regprocedure);
  definition := replace(definition,
    'if private.active_report_no(''rubber_bill'', v_bill.id) is not null then',
    'if private.active_report_no(''rubber_bill'', v_bill.id) is not null and (payload->>''operation''<>''update'' or not private.rubber_actor_manager()) then');
  definition := replace(definition,'if private.rubber_bill_has_active_transfer(v_bill.id) then',
    'if private.rubber_bill_has_active_transfer(v_bill.id) and (payload->>''operation''<>''update'' or not private.rubber_actor_manager()) then');
  execute definition;
end $$;

create function private.apply_purchase_cash_difference(request uuid, bill public.rubber_bills) returns void
language plpgsql security definer set search_path='' as $$
declare settlement_currency text; target numeric; paid numeric; difference numeric; entry uuid;
  actor public.profiles; payment jsonb; base numeric; rate numeric;
  previous_payment_context text:=current_setting('app.currency_payment_payload',true);
begin
  select * into actor from public.profiles where id=private.rubber_execution_actor();
  foreach settlement_currency in array array['baht','kip'] loop
    target := case when settlement_currency='baht' then coalesce((bill.currency_payment->>'baht')::numeric,bill.net_total)
      else coalesce((bill.currency_payment->>'kip')::numeric,0) end;
    select case when settlement_currency='baht' then b.baht else b.kip end
      + coalesce((select sum(s.amount) from private.purchase_correction_settlements s
          where s.bill_id=b.bill_id and s.currency=settlement_currency),0)
    into paid from private.purchase_cash_baselines b where b.bill_id=bill.id;
    difference := target-paid;
    if difference=0 then continue; end if;
    payment := null;
    base := abs(difference);
    if settlement_currency='kip' then
      rate := (bill.currency_payment->>'rate')::numeric;
      base := round(abs(difference)/rate,2);
      payment := jsonb_build_object('kind','direct','mode','kip','baht',0,'kip',abs(difference),
        'rate',rate,'rateRevision',bill.currency_payment->'rateRevision',
        'kipBeforeRounding',abs(difference),'roundingDifference',0);
    end if;
    perform set_config('app.currency_payment_payload',(jsonb_build_object(
      'clientTempId','purchase-correction:'||request||':'||settlement_currency,
      'operation','create') || case when payment is null then '{}'::jsonb
        else jsonb_build_object('currencyPayment',payment) end)::text,true);
    insert into public.income_expense(client_temp_id,local_bill_no,server_bill_no,idempotency_key,
      sync_status,record_status,location_id,type,number,tx_date,title,cost,bill_option,
      created_by_user_id,created_by_name,created_by_phone,server_received_at,revision_no,currency_payment)
    values('purchase-correction:'||request||':'||settlement_currency,'ADJ-'||request||'-'||settlement_currency,
      'ADJ-'||request||'-'||settlement_currency,'purchase-correction:'||request||':'||settlement_currency,
      'synced','active',bill.location_id,
      case when difference>0 then 'expense'::public.transaction_type else 'income'::public.transaction_type end,
      'ADJ-'||left(request::text,8),(clock_timestamp() at time zone 'Asia/Bangkok')::date,
      case when difference>0 then 'จ่ายเพิ่มจากแก้บิล ' else 'รับคืนจากแก้บิล ' end
        ||coalesce(bill.server_bill_no,bill.local_bill_no),base,
      case when difference>0 then 'ค่าใช้จ่าย' else 'รายรับ' end,
      actor.id,actor.name,actor.phone,clock_timestamp(),1,payment) returning id into entry;
    insert into private.purchase_correction_settlements values(request,settlement_currency,bill.id,difference,entry);
    perform set_config('app.currency_payment_payload',coalesce(previous_payment_context,''),true);
  end loop;
exception when others then
  perform set_config('app.currency_payment_payload',coalesce(previous_payment_context,''),true);
  raise;
end $$;

alter function public.approve_rubber_bill_approval_request(uuid) rename to approve_rubber_bill_before_locked_correction;
revoke all on function public.approve_rubber_bill_before_locked_correction(uuid) from public,anon,authenticated;
create function public.approve_rubber_bill_approval_request(p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare request public.rubber_bill_approval_requests; before_bill public.rubber_bills;
  after_bill public.rubber_bills; result jsonb;
begin
  select r.result into result from private.purchase_correction_results r
  where r.request_id=p_request_id;
  if result is not null then
    if not private.rubber_actor_active() or not private.rubber_actor_manager() then raise exception 'PURCHASE_CORRECTION_FORBIDDEN'; end if;
    if not private.can_access_location((select (r.before_bill->>'location_id')::uuid
      from private.purchase_correction_results r where r.request_id=p_request_id)) then raise exception 'FORBIDDEN'; end if;
    return result;
  end if;
  select * into request from public.rubber_bill_approval_requests where id=p_request_id;
  if request.id is null or not request.locked_correction then
    return public.approve_rubber_bill_before_locked_correction(p_request_id);
  end if;
  if not private.rubber_actor_active() or not private.rubber_actor_manager() then
    raise exception 'PURCHASE_CORRECTION_FORBIDDEN: ต้องเป็น Super Admin หรือ System Manager';
  end if;
  perform private.set_purchase_approval_context(p_request_id);
  perform private.lock_report_locations(array[request.location_id]);
  select * into request from public.rubber_bill_approval_requests where id=p_request_id for update;
  select r.result into result from private.purchase_correction_results r where r.request_id=p_request_id;
  if result is not null then return result; end if;
  if request.id is null or request.request_status<>'pending' then
    raise exception 'ไม่พบคำขอที่รออนุมัติ';
  end if;
  select * into before_bill from public.rubber_bills where id=request.bill_id for update;
  if before_bill.revision_no is distinct from request.base_revision_no then raise exception 'Revision mismatch'; end if;
  insert into private.purchase_correction_context values(pg_backend_pid(),txid_current(),'rubber_bill',before_bill.id);
  if not private.rubber_bill_has_active_transfer(before_bill.id) then
    insert into private.purchase_cash_baselines(bill_id,baht,kip)
    values(before_bill.id,coalesce((before_bill.currency_payment->>'baht')::numeric,before_bill.net_total),
      coalesce((before_bill.currency_payment->>'kip')::numeric,0)) on conflict do nothing;
  end if;
  result := public.approve_rubber_bill_before_locked_correction(p_request_id);
  select * into after_bill from public.rubber_bills where id=before_bill.id;
  if not private.rubber_bill_has_active_transfer(after_bill.id) then
    perform private.apply_purchase_cash_difference(p_request_id,after_bill);
  end if;
  insert into private.purchase_correction_results values(p_request_id,after_bill.id,
    private.rubber_execution_actor(),to_jsonb(before_bill),to_jsonb(after_bill),result,clock_timestamp(),
    jsonb_build_object('request',(select to_jsonb(r) from public.rubber_bill_approval_requests r where r.id=p_request_id),
      'reportNumber',private.active_report_no('rubber_bill',after_bill.id),
      'documents',(select jsonb_agg(jsonb_build_object('type',c.entity_type,'id',c.entity_id,
        'number',case when c.entity_type='rubber_export' then (select export_no from public.rubber_exports where id=c.entity_id)
          when c.entity_type='rubber_bill' then (select coalesce(server_bill_no,local_bill_no) from public.rubber_bills where id=c.entity_id)
          else c.entity_id::text end)) from private.purchase_correction_context c
        where c.backend_pid=pg_backend_pid() and c.transaction_id=txid_current())));
  delete from private.purchase_correction_context where backend_pid=pg_backend_pid() and transaction_id=txid_current();
  return result;
end $$;
revoke all on function public.approve_rubber_bill_approval_request(uuid) from public,anon;
grant execute on function public.approve_rubber_bill_approval_request(uuid) to authenticated;
revoke all on function private.apply_purchase_cash_difference(uuid,public.rubber_bills) from public,anon,authenticated;

-- Native cash effects freeze the original payment and add normal settlement rows.
do $$
declare definition text;
begin
  definition := pg_get_viewdef('private.currency_cash_sources'::regclass,true);
  definition := replace(definition,'COALESCE((b.currency_payment ->> ''baht''::text)::numeric, b.net_total)',
    'COALESCE((select base.baht from private.purchase_cash_baselines base where base.bill_id=b.id),(b.currency_payment ->> ''baht''::text)::numeric,b.net_total)');
  definition := replace(definition,'COALESCE((b.currency_payment ->> ''kip''::text)::numeric, 0::numeric)',
    'COALESCE((select base.kip from private.purchase_cash_baselines base where base.bill_id=b.id),(b.currency_payment ->> ''kip''::text)::numeric,0::numeric)');
  execute 'create or replace view private.currency_cash_sources with (security_invoker=true) as '||definition;
end $$;
notify pgrst,'reload schema';
