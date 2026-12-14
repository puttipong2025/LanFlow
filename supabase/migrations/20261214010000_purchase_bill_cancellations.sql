-- Cancellation keeps original purchase/payment evidence and uses the approval inbox.
alter table public.rubber_bill_approval_requests add column purchase_cancellation boolean not null default false;
alter table public.money_transfers add column purchase_cash_returned numeric(12,2) not null default 0 check(purchase_cash_returned>=0);
create table private.purchase_cancellations (
  bill_id uuid primary key references public.rubber_bills(id),
  request_id uuid not null unique,
  location_id uuid not null references public.locations(id),
  before_bill jsonb not null,
  review jsonb not null,
  result jsonb not null,
  cancelled_at timestamptz not null default clock_timestamp()
);
revoke all on private.purchase_cancellations from public,anon,authenticated;
create table private.purchase_cancel_transfers (
  bill_id uuid not null references public.rubber_bills(id),
  transfer_id uuid not null references public.money_transfers(id),
  snapshot jsonb not null,
  primary key(bill_id,transfer_id)
);
revoke all on private.purchase_cancel_transfers from public,anon,authenticated;
create index purchase_cancel_transfers_transfer on private.purchase_cancel_transfers(transfer_id);
create index purchase_cancellations_report_period on private.purchase_cancellations(location_id,cancelled_at);

create function public.get_purchase_cancellation_review(p_bill_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare bill public.rubber_bills; cash_baht numeric:=0; cash_kip numeric:=0;
  transfer public.money_transfers; parent public.money_transfers; bank numeric:=0; blocker text; documents jsonb;
begin
  if not private.rubber_actor_active() or not private.rubber_actor_manager() then raise exception 'PURCHASE_CORRECTION_FORBIDDEN'; end if;
  select * into bill from public.rubber_bills where id=p_bill_id;
  if bill.id is null or not private.rubber_actor_location(bill.location_id) then raise exception 'FORBIDDEN'; end if;
  if bill.source_rubber_export_id is not null then blocker:='รายการรับจากสาขาต้องจัดการที่เที่ยวต้นทาง'; end if;
  if bill.record_status<>'active' then blocker:='บิลนี้หยุดใช้งานแล้ว'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'number',e.export_no,'status',e.status)),'[]') into documents
    from public.rubber_export_items i join public.rubber_exports e on e.id=i.export_id
    where i.source_bill_id=bill.id and i.active and e.status<>'deleted';
  if jsonb_array_length(documents)>0 then blocker:='จัดการแหล่งที่มาหรือคืนสินค้าในเที่ยวส่งออกก่อนขอยกเลิก'; end if;
  for transfer in select t.* from public.money_transfers t join public.money_transfer_items i on i.transfer_id=t.id
    where i.source_id=bill.id and t.record_status='active'
  loop
    select bank+coalesce(sum(s.amount),0) into bank from public.money_transfer_slips s where s.transfer_id=transfer.id;
    if transfer.bundle_parent_id is not null then
      select * into parent from public.money_transfers where id=transfer.bundle_parent_id;
      select bank+coalesce(sum(s.amount),0) into bank from public.money_transfer_slips s where s.transfer_id=parent.id;
      if coalesce(parent.branch_paid_amount,0)>0 then blocker:='ระบุเงินสดของบิลในชุดโอนรวมไม่ได้ กรุณาตรวจสอบชุดโอน'; end if;
    end if;
    if coalesce(transfer.branch_paid_amount,0)-transfer.purchase_cash_returned>0 then
      if (select count(*) from public.money_transfer_items where transfer_id=transfer.id)=1 then
        cash_baht:=cash_baht+transfer.branch_paid_amount-transfer.purchase_cash_returned;
      else blocker:='ระบุเงินสดของบิลในรายการโอนรวมไม่ได้ กรุณาตรวจสอบรายการโอน'; end if;
    end if;
  end loop;
  if not private.rubber_bill_has_active_transfer(bill.id) then
    select coalesce(base.baht,(bill.currency_payment->>'baht')::numeric,bill.net_total),
      coalesce(base.kip,(bill.currency_payment->>'kip')::numeric,0)
      into cash_baht,cash_kip from (select 1) seed left join private.purchase_cash_baselines base on base.bill_id=bill.id;
    select cash_baht+coalesce(sum(s.amount) filter(where s.currency='baht'),0),
      cash_kip+coalesce(sum(s.amount) filter(where s.currency='kip'),0)
      into cash_baht,cash_kip from private.purchase_correction_settlements s where s.bill_id=bill.id;
  end if;
  return jsonb_build_object('billId',bill.id,'revisionNo',bill.revision_no,'netTotal',bill.net_total,
    'netWeight',bill.net_weight,'cashBaht',cash_baht,'cashKip',cash_kip,'bankPaid',bank,
    'reportNumber',private.active_report_no('rubber_bill',bill.id),'inTransfer',private.rubber_bill_has_active_transfer(bill.id),
    'exports',documents,'blockReason',blocker,
    'fingerprint',md5(jsonb_build_object('bill',to_jsonb(bill),'cash',array[cash_baht,cash_kip],
      'report',private.active_report_no('rubber_bill',bill.id),
      'transfers',(select jsonb_agg(to_jsonb(t)||jsonb_build_object('slips',
          (select jsonb_agg(to_jsonb(s) order by s.id) from public.money_transfer_slips s where s.transfer_id=t.id)) order by t.id) from public.money_transfers t
        where t.record_status='active' and (exists(select 1 from public.money_transfer_items i where i.transfer_id=t.id and i.source_id=bill.id)
          or exists(select 1 from public.money_transfers child join public.money_transfer_items i on i.transfer_id=child.id
            where child.bundle_parent_id=t.id and i.source_id=bill.id))),
      'exports',documents)::text));
end $$;

create function private.complete_purchase_cancellation(p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare request public.rubber_bill_approval_requests; bill public.rubber_bills; zero_bill public.rubber_bills;
  review jsonb; result jsonb; transfer public.money_transfers; due numeric; paid numeric; summary jsonb;
begin
  if not private.rubber_actor_active() or not private.rubber_actor_manager() then raise exception 'PURCHASE_CORRECTION_FORBIDDEN'; end if;
  select * into request from public.rubber_bill_approval_requests where id=p_request_id;
  if request.id is null or not request.purchase_cancellation or not private.rubber_actor_location(request.location_id) then raise exception 'FORBIDDEN'; end if;
  perform private.lock_report_locations(array[request.location_id]);
  select * into request from public.rubber_bill_approval_requests where id=p_request_id for update;
  select c.result into result from private.purchase_cancellations c where c.request_id=p_request_id;
  if result is not null then return result; end if;
  if request.request_status<>'pending' then raise exception 'ไม่พบคำขอที่รออนุมัติ'; end if;
  select * into bill from public.rubber_bills where id=request.bill_id for update;
  perform pg_advisory_xact_lock(hashtext('rubber-bill-approval:'||bill.id::text));
  for transfer in select t.* from public.money_transfers t join public.money_transfer_items i on i.transfer_id=t.id
    where i.source_id=bill.id and t.record_status='active' order by t.id for update of t nowait
  loop
    insert into private.purchase_correction_context values(pg_backend_pid(),txid_current(),'money_transfer',transfer.id) on conflict do nothing;
    if transfer.bundle_parent_id is not null then
      perform 1 from public.money_transfers where id=transfer.bundle_parent_id for update nowait;
      insert into private.purchase_correction_context values(pg_backend_pid(),txid_current(),'money_transfer',transfer.bundle_parent_id) on conflict do nothing;
    end if;
  end loop;
  review:=public.get_purchase_cancellation_review(bill.id);
  if review->>'fingerprint' is distinct from request.proposed_payload#>>'{cancellationReview,fingerprint}' then
    raise exception 'ข้อมูลเปลี่ยนหลังส่งคำขอ กรุณาส่งคำขอยกเลิกใหม่'; end if;
  if review->>'blockReason' is not null then raise exception '%',review->>'blockReason'; end if;
  perform private.set_purchase_approval_context(p_request_id);
  insert into private.purchase_correction_context values(pg_backend_pid(),txid_current(),'rubber_bill',bill.id);
  insert into private.purchase_cancel_transfers
    select bill.id,t.id,to_jsonb(t) from public.money_transfers t join public.money_transfer_items i on i.transfer_id=t.id
    where i.source_id=bill.id and t.record_status='active';
  insert into private.purchase_cancel_transfers
    select distinct bill.id,parent.id,to_jsonb(parent) from public.money_transfers parent join public.money_transfers child on child.bundle_parent_id=parent.id
      join public.money_transfer_items i on i.transfer_id=child.id where i.source_id=bill.id and child.record_status='active'
    on conflict do nothing;
  -- Capture bank/slip evidence while bill values and report membership are intact.
  perform private.restate_purchase_transfer(bill.id);
  if not private.rubber_bill_has_active_transfer(bill.id) then
    insert into private.purchase_cash_baselines(bill_id,baht,kip)
      values(bill.id,coalesce((bill.currency_payment->>'baht')::numeric,bill.net_total),coalesce((bill.currency_payment->>'kip')::numeric,0))
      on conflict do nothing;
    zero_bill:=bill;
    zero_bill.net_total:=0;
    if zero_bill.currency_payment is not null then
      zero_bill.currency_payment:=zero_bill.currency_payment||jsonb_build_object('baht',0,'kip',0);
    end if;
    perform private.apply_purchase_cash_difference(p_request_id,zero_bill);
  elsif (review->>'cashBaht')::numeric>0 then
    -- The transfer owns its historical branch cash. Settlement starts from that amount.
    insert into private.purchase_cash_baselines(bill_id,baht,kip) values(bill.id,(review->>'cashBaht')::numeric,0);
    zero_bill:=bill; zero_bill.net_total:=0; zero_bill.currency_payment:=null;
    perform private.apply_purchase_cash_difference(p_request_id,zero_bill);
  end if;
  for transfer in select t.* from public.money_transfers t join public.money_transfer_items i on i.transfer_id=t.id
    where i.source_id=bill.id and t.record_status='active' order by t.id
  loop
    delete from public.money_transfer_items where transfer_id=transfer.id and source_id=bill.id;
    select coalesce(sum(amount),0) into due from public.money_transfer_items where transfer_id=transfer.id;
    select coalesce(sum(amount),0) into paid from public.money_transfer_slips where transfer_id=transfer.id;
    update public.money_transfers set net_amount_to_pay=due,revision_no=revision_no+1,
      purchase_cash_returned=purchase_cash_returned+(review->>'cashBaht')::numeric,
      transfer_status=case when due=0 and paid>0 then 'advance_payment'
        when paid>due then 'overpaid' when paid=due then 'paid' when paid>0 then 'partial' else 'pending' end
      where id=transfer.id;
    if transfer.bundle_parent_id is not null then
      summary:=private.payment_bundle_summary(transfer.bundle_parent_id);
      paid:=(summary->>'bundlePaidTotal')::numeric;
      update public.money_transfers set net_amount_to_pay=(summary->>'amountDue')::numeric,revision_no=revision_no+1,
        transfer_status=case when (summary->>'amountDue')::numeric=0 and paid>0 then 'advance_payment' else summary->>'status' end
        where id=transfer.bundle_parent_id;
    end if;
  end loop;
  result:=jsonb_build_object('status','approved','requestId',p_request_id,'billId',bill.id,'operation','delete',
    'syncResult',jsonb_build_object('status','synced','id',bill.id,'serverBillNo',bill.server_bill_no,
      'serverReceivedAt',bill.server_received_at,'revisionNo',bill.revision_no+1),
    'affectedLocationIds',jsonb_build_array(bill.location_id));
  insert into private.purchase_cancellations(bill_id,request_id,location_id,before_bill,review,result)
    values(bill.id,p_request_id,bill.location_id,to_jsonb(bill)||jsonb_build_object('customer_class',
      (select customer.class from public.customers customer where customer.id=bill.customer_id)),review,result);
  update public.rubber_bills set record_status='deleted',revision_no=revision_no+1,
    approval_revision_no=case when approval_state='approved' then revision_no+1 else null end
    where id=bill.id;
  update public.rubber_bill_approval_requests set request_status='approved',approved_at=clock_timestamp(),
    approved_by_user_id=private.rubber_execution_actor(),approved_by_name=(select name from public.profiles where id=private.rubber_execution_actor()),
    approved_by_phone=(select phone from public.profiles where id=private.rubber_execution_actor()) where id=p_request_id;
  delete from private.purchase_correction_context where backend_pid=pg_backend_pid() and transaction_id=txid_current();
  return result;
end $$;

do $$ declare definition text; begin
  definition:=pg_get_functiondef('private.guard_reported_entity()'::regprocedure);
  definition:=replace(definition,
    'and tg_op=''UPDATE'' then if tg_op=''DELETE'' then return old; end if; return new; end if;',
    'and tg_op=''UPDATE'' then return new; end if;');
  execute definition;
  definition:=pg_get_functiondef('private.restate_purchase_transfer(uuid)'::regprocedure);
  definition:=replace(definition,'coalesce(branch_paid_amount,0)',
    'greatest(coalesce(branch_paid_amount,0)-purchase_cash_returned,0)');
  definition:=replace(definition,'when branch_paid_amount>0 then',
    'when branch_paid_amount>purchase_cash_returned then');
  execute definition;
  definition:=pg_get_functiondef('public.append_purchase_transfer_slip(uuid,integer,jsonb)'::regprocedure);
  definition:=replace(definition,'if not exists(select 1 from private.purchase_correction_results',
    'if not exists(select 1 from private.purchase_cancel_transfers where transfer_id=p_transfer_id) and not exists(select 1 from private.purchase_correction_results');
  definition:=replace(definition,'coalesce(branch_paid_amount,0)','greatest(coalesce(branch_paid_amount,0)-purchase_cash_returned,0)');
  definition:=replace(definition,'when branch_paid_amount>0 then','when branch_paid_amount>purchase_cash_returned then');
  execute definition;
end $$;

create function public.apply_purchase_advance(p_transfer_id uuid,p_expected_revision integer,p_bill_ids uuid[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare transfer public.money_transfers; bill public.rubber_bills; due numeric:=0; paid numeric; target uuid;
begin
  if not private.is_active_user() or not private.can_access_money_transfer_module() then raise exception 'FORBIDDEN'; end if;
  select * into transfer from public.money_transfers where id=p_transfer_id;
  if transfer.id is null or not private.can_access_location(transfer.location_id) then raise exception 'FORBIDDEN'; end if;
  perform private.lock_report_locations(array[transfer.location_id]);
  select * into transfer from public.money_transfers where id=p_transfer_id for update;
  if transfer.revision_no is distinct from p_expected_revision or transfer.transfer_status<>'advance_payment'
    or transfer.record_status<>'active' or transfer.bundle_parent_id is not null
    or transfer.transfer_type<>'customer'
  then raise exception 'ยอดจ่ายล่วงหน้าเปลี่ยนแล้ว กรุณาโหลดรายการใหม่'; end if;
  if coalesce(cardinality(p_bill_ids),0) not between 1 and 100
    or (select count(distinct id) from unnest(p_bill_ids) id)<>cardinality(p_bill_ids)
    or exists(select 1 from public.money_transfer_items where transfer_id=transfer.id)
  then raise exception 'รายการบิลไม่ถูกต้อง'; end if;
  insert into private.purchase_correction_context values(pg_backend_pid(),txid_current(),'money_transfer',transfer.id);
  target:=transfer.id;
  if transfer.is_payment_bundle then
    target:=gen_random_uuid();
    insert into private.purchase_correction_context values(pg_backend_pid(),txid_current(),'money_transfer',target);
    insert into public.money_transfers(id,location_id,customer_id,customer_name,account_number,account_name,bank_name,
      transfer_type,transfer_method,transfer_status,sync_status,record_status,revision_no,bundle_parent_id,
      created_by_user_id,created_by_name,created_by_phone)
    values(target,transfer.location_id,transfer.customer_id,transfer.customer_name,transfer.account_number,transfer.account_name,transfer.bank_name,
      'customer','bank','pending','synced','active',1,transfer.id,auth.uid(),
      (select name from public.profiles where id=auth.uid()),(select phone from public.profiles where id=auth.uid()));
  end if;
  for bill in select * from public.rubber_bills where id=any(p_bill_ids) order by id for update nowait loop
    if bill.location_id<>transfer.location_id or not private.rubber_bill_is_payable(bill.id)
      or private.active_report_no('rubber_bill',bill.id) is not null
      or private.rubber_bill_has_pending_approval(bill.id) or private.rubber_bill_has_active_transfer(bill.id)
      or coalesce(bill.currency_payment->>'mode','baht')<>'baht'
    then raise exception 'บิลที่เลือกยังไม่พร้อมผูกกับรายการโอน'; end if;
    insert into public.money_transfer_items(transfer_id,source_type,source_id,rubber_bill_id,customer_name,amount)
      values(target,'rubber_bill',bill.id,bill.id,bill.customer_name,bill.net_total);
    due:=due+bill.net_total;
  end loop;
  if (select count(*) from public.money_transfer_items where transfer_id=target)<>cardinality(p_bill_ids) then
    raise exception 'ไม่พบบิลที่เลือกครบ'; end if;
  select coalesce(sum(amount),0) into paid from public.money_transfer_slips where transfer_id=transfer.id;
  if transfer.is_payment_bundle then
    update public.money_transfers set net_amount_to_pay=due where id=target;
    paid:=(private.payment_bundle_summary(transfer.id)->>'bundlePaidTotal')::numeric;
  end if;
  update public.money_transfers set net_amount_to_pay=due,revision_no=revision_no+1,
    transfer_status=case when paid>due then 'overpaid' when paid=due then 'paid' else 'partial' end
    where id=transfer.id;
  delete from private.purchase_correction_context where backend_pid=pg_backend_pid() and transaction_id=txid_current();
  return jsonb_build_object('status','applied','id',transfer.id,'revisionNo',transfer.revision_no+1);
end $$;

do $$ declare definition text; signature text; begin
  definition:=pg_get_functiondef('private.guard_payment_bundle_transfer()'::regprocedure);
  definition:=regexp_replace(definition,E'begin\n',E'begin\n if tg_op=''INSERT'' and private.purchase_correction_allowed(''money_transfer'',new.id) then return new; end if;','i');
  execute definition;
  foreach signature in array array['private.payment_bundle_summary(uuid)',
    'public.create_or_update_payment_bundle(uuid,text,uuid,text)',
    'public.save_payment_bundle(uuid,integer,jsonb,boolean)',
    'public.get_payment_bundle_candidates(uuid,text,uuid,text,timestamptz,uuid,integer)',
    'public.get_payment_bundle_detail(uuid,timestamptz,uuid,integer)']
  loop
    definition:=pg_get_functiondef(signature::regprocedure);
    definition:=replace(definition,'child.created_at, child.net_amount_to_pay, child.branch_paid_amount,',
      'child.created_at, child.net_amount_to_pay, child.branch_paid_amount, child.purchase_cash_returned,');
    definition:=replace(definition,'coalesce(child.branch_paid_amount,0)','greatest(coalesce(child.branch_paid_amount,0)-child.purchase_cash_returned,0)');
    definition:=replace(definition,'coalesce(row_value.branch_paid_amount,0)','greatest(coalesce(row_value.branch_paid_amount,0)-row_value.purchase_cash_returned,0)');
    definition:=replace(definition,'coalesce(branch_paid_amount,0)','greatest(coalesce(branch_paid_amount,0)-purchase_cash_returned,0)');
    execute definition;
  end loop;
  definition:=pg_get_functiondef('private.payment_bundle_summary(uuid)'::regprocedure);
  definition:=replace(definition,'v_allocated := least(v_bundle_paid, v_due);',
    'select v_bundle_paid+coalesce(sum(greatest(coalesce((select sum(s.amount) from public.money_transfer_slips s
        where s.transfer_id=child.id),0)-child.net_amount_to_pay,0)),0) into v_bundle_paid
     from public.money_transfers child where child.bundle_parent_id=p_bundle_id and child.record_status=''active''
       and exists(select 1 from private.purchase_cancel_transfers cancelled where cancelled.transfer_id=child.id);
     v_allocated := least(v_bundle_paid, v_due);');
  definition:=replace(definition,E'v_status := case\n',E'v_status := case\n'
    ||' when v_due=0 and v_bundle_paid>0 and exists(select 1 from private.purchase_cancel_transfers cancelled
       where cancelled.transfer_id=p_bundle_id) then ''advance_payment'' ');
  execute definition;
end $$;

create function private.guard_purchase_cash_returned() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if (tg_op='INSERT' and new.purchase_cash_returned<>0)
    or (tg_op='UPDATE' and old.purchase_cash_returned is distinct from new.purchase_cash_returned
      and not private.purchase_correction_allowed('money_transfer',new.id)) then
    raise exception 'การรับคืนเงินสดต้องผ่านอนุมัติยกเลิกบิล';
  end if;
  return new;
end $$;
revoke all on function private.guard_purchase_cash_returned() from public,anon,authenticated;
create trigger guard_purchase_cash_returned before insert or update on public.money_transfers
for each row execute function private.guard_purchase_cash_returned();
revoke all on function public.apply_purchase_advance(uuid,integer,uuid[]) from public,anon;
grant execute on function public.apply_purchase_advance(uuid,integer,uuid[]) to authenticated;
revoke all on function private.complete_purchase_cancellation(uuid) from public,anon,authenticated;

-- Preserve the immutable paid basis after cancellation in every existing cash reader.
do $$ declare signature text; definition text; original text; begin
  definition:=pg_get_viewdef('private.currency_cash_sources'::regclass,true);
  definition:=regexp_replace(definition,'b\.record_status = ''active''::(public\.)?record_status',
    '(b.record_status = ''active''::public.record_status or exists(select 1 from private.purchase_cancellations c where c.bill_id=b.id and not (c.review->>''inTransfer'')::boolean))');
  execute 'create or replace view private.currency_cash_sources with (security_invoker=true) as '||definition;
  definition:=pg_get_functiondef('private.calculate_dashboard_summary_before_currency(uuid)'::regprocedure);
  definition:=replace(definition,'and not b.has_pending_approval',
    'and (not b.has_pending_approval or exists(select 1 from public.rubber_bill_approval_requests pending
      where pending.bill_id=b.id and pending.purchase_cancellation and pending.request_status=''pending''))');
  definition:=replace(definition,E'b.bill_date\n    from payable_bills b',
    'b.bill_date from payable_bills b
     union all
     select ''expense'',(c.before_bill->>''net_total'')::numeric,true,false,
       (c.before_bill->>''bill_date'')::date
     from private.purchase_cancellations c where c.location_id=p_location_id and not (c.review->>''inTransfer'')::boolean');
  execute definition;
  for signature in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private') and p.prokind='f' and p.prosrc like '%purchase_cash_baselines%'
      and p.proname not in ('complete_purchase_cancellation')
  loop
    original:=pg_get_functiondef(signature::regprocedure);
    definition:=regexp_replace(original,'\m(b|rb)\.record_status\s*=\s*''active''(?:::public.record_status)?',
      '(\1.record_status=''active'' or exists(select 1 from private.purchase_cancellations cancel where cancel.bill_id=\1.id and not (cancel.review->>''inTransfer'')::boolean))','g');
    if definition<>original then execute definition; end if;
  end loop;
end $$;

create function private.guard_cancelled_purchase_payment() returns trigger
language plpgsql security definer set search_path='' as $$
declare transfer uuid;
begin
  transfer:=case when tg_table_name='money_transfers' then (to_jsonb(old)->>'id')::uuid else (to_jsonb(old)->>'transfer_id')::uuid end;
  if exists(select 1 from private.purchase_cancel_transfers where transfer_id=transfer) then
    if tg_op='DELETE' or (tg_table_name='money_transfers' and to_jsonb(new)->>'record_status'='deleted') then
      raise exception 'เก็บหลักฐานการจ่ายจริงของบิลที่ยกเลิกไว้';
    end if;
    if tg_table_name='money_transfer_slips' and to_jsonb(old) is distinct from to_jsonb(new) then
      raise exception 'หลักฐานโอนเดิมถูกเก็บไว้หลังยกเลิกบิล';
    end if;
    if tg_table_name='money_transfers' and (to_jsonb(old)->'branch_paid_amount') is distinct from (to_jsonb(new)->'branch_paid_amount') then
      raise exception 'ยอดเงินสดเดิมถูกเก็บไว้หลังยกเลิกบิล กรุณาจ่ายส่วนต่างด้วยสลิปเพิ่ม';
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
revoke all on function private.guard_cancelled_purchase_payment() from public,anon,authenticated;
create trigger guard_cancelled_purchase_transfer before update or delete on public.money_transfers
for each row execute function private.guard_cancelled_purchase_payment();
create trigger guard_cancelled_purchase_slip before update or delete on public.money_transfer_slips
for each row execute function private.guard_cancelled_purchase_payment();

-- Saving a bundle must not rewrite unchanged historical evidence.
do $$ declare definition text; original text; begin
  original:=pg_get_functiondef('public.save_payment_bundle(uuid,integer,jsonb,boolean)'::regprocedure);
  definition:=replace(original,'where money_transfer_slips.transfer_id = p_bundle_id;',
    'where money_transfer_slips.transfer_id = p_bundle_id
      and (money_transfer_slips.amount,money_transfer_slips.reference_number,money_transfer_slips.fee,
        money_transfer_slips.transaction_date,money_transfer_slips.sort_order,money_transfer_slips.input_method,
        money_transfer_slips.ocr_fingerprint,money_transfer_slips.sender_name,money_transfer_slips.receiver_name,
        money_transfer_slips.slip_image_url)
      is distinct from (excluded.amount,excluded.reference_number,excluded.fee,excluded.transaction_date,
        excluded.sort_order,excluded.input_method,excluded.ocr_fingerprint,excluded.sender_name,
        excluded.receiver_name,excluded.slip_image_url);');
  if definition=original then raise exception 'Cancellation bundle save source drift'; end if;
  original:=definition;
  definition:=replace(definition,
    'select coalesce(sum(amount), 0) into v_paid from public.money_transfer_slips where transfer_id = p_bundle_id;',
    'select (private.payment_bundle_summary(p_bundle_id)->>''bundlePaidTotal'')::numeric into v_paid;');
  if definition=original then raise exception 'Cancellation bundle paid source drift'; end if;
  original:=definition;
  definition:=replace(definition,'when v_paid <= 0 then ''pending''',
    'when v_due=0 and v_paid>0 and exists(select 1 from private.purchase_cancel_transfers c
      where c.transfer_id=p_bundle_id) then ''advance_payment''
     when v_paid <= 0 then ''pending''');
  if definition=original then raise exception 'Cancellation bundle status source drift'; end if;
  execute definition;
end $$;

-- Keep approved cancellation evidence available even after request retention.
alter function public.approve_rubber_bill_approval_request(uuid) rename to approve_rubber_bill_before_cancellation;
revoke all on function public.approve_rubber_bill_before_cancellation(uuid) from public,anon,authenticated;
create function public.approve_rubber_bill_approval_request(p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare saved private.purchase_cancellations;
begin
  select * into saved from private.purchase_cancellations where request_id=p_request_id;
  if saved.bill_id is not null then
    if not private.rubber_actor_active() or not private.rubber_actor_manager() or not private.rubber_actor_location(saved.location_id) then raise exception 'PURCHASE_CORRECTION_FORBIDDEN'; end if;
    return saved.result;
  end if;
  if exists(select 1 from public.rubber_bill_approval_requests where id=p_request_id and purchase_cancellation) then
    return private.complete_purchase_cancellation(p_request_id);
  end if;
  return public.approve_rubber_bill_before_cancellation(p_request_id);
end $$;
revoke all on function public.approve_rubber_bill_approval_request(uuid) from public,anon;
grant execute on function public.approve_rubber_bill_approval_request(uuid) to authenticated;

notify pgrst,'reload schema';

-- A returned branch cash payment remains a historical expense in cash readers.
do $$ declare fn record; definition text; begin
  for fn in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='private' and p.prokind='f' and p.prosrc like '%branch_paid_amount%'
      and (p.proname like '%dashboard%' or p.proname like '%income_expense%' or p.proname like '%report_native%')
  loop
    definition:=pg_get_functiondef(fn.oid);
    definition:=regexp_replace(definition,'\m(mt|m)\.transfer_status = ''branch_and_transfer''',
      '(\1.transfer_status = ''branch_and_transfer'' or exists(select 1 from private.purchase_cancel_transfers ct where ct.transfer_id=\1.id))','g');
    execute definition;
  end loop;
end $$;

alter table public.report_items drop constraint report_items_entity_type_check;
alter table public.report_items add constraint report_items_entity_type_check check(entity_type in
  ('rubber_bill','rubber_export','income_expense','acid_stock_entry','time_segment','leave_request',
   'financial_transaction','payroll_slip','bank_transfer_source','bank_transfer_target',
   'cash_transfer_sent','cash_transfer_received','purchase_transfer_supplement','purchase_cancellation'));
alter function private.reportable_items(uuid,timestamptz) rename to reportable_items_before_cancellation;
create function private.reportable_items(p_location_id uuid,p_cutoff_at timestamptz)
returns table(entity_type text,entity_id uuid,eligibility_at timestamptz)
language sql stable security definer set search_path='' as $$
  select * from private.reportable_items_before_cancellation(p_location_id,p_cutoff_at)
  union all
  select 'purchase_cancellation',c.bill_id,c.cancelled_at from private.purchase_cancellations c
  where c.location_id=p_location_id and c.cancelled_at<=p_cutoff_at
    and exists(select 1 from public.report_items original where original.entity_type='rubber_bill'
      and original.entity_id=c.bill_id and original.active)
    and not exists(select 1 from public.report_items used where used.entity_type='purchase_cancellation'
      and used.entity_id=c.bill_id and used.active)
$$;
revoke all on function private.reportable_items(uuid,timestamptz),private.reportable_items_before_cancellation(uuid,timestamptz) from public,anon,authenticated;

create function public.get_purchase_cancellation_report(p_report_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare location uuid; rows jsonb;
begin
  select location_id into location from public.report_batches where id=p_report_id;
  if not private.rubber_actor_active() or not private.rubber_actor_location(location) then raise exception 'FORBIDDEN'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('bill',c.before_bill,'cancelledAt',c.cancelled_at,
    'adjustment',i.entity_type='purchase_cancellation')),'[]') into rows
  from public.report_items i join private.purchase_cancellations c on c.bill_id=i.entity_id
  where i.report_id=p_report_id and i.active and i.entity_type in ('rubber_bill','purchase_cancellation');
  return rows;
end $$;
revoke all on function public.get_purchase_cancellation_report(uuid) from public,anon;
grant execute on function public.get_purchase_cancellation_report(uuid) to authenticated;

-- Payment actions use durable cancellation evidence, including bank-only advances.
do $$ declare definition text; original text; signature text; row_name text; begin
  foreach signature in array array['public.get_money_transfer_detail(uuid)',
    'public.get_money_transfer_list(uuid,text,text,timestamptz,uuid,integer,text)']
  loop
    row_name:=case when signature like '%get_money_transfer_detail%' then 'v_transfer' else 'row_value' end;
    original:=pg_get_functiondef(signature::regprocedure);
    definition:=replace(original,'to_jsonb('||row_name||')',
      'to_jsonb('||row_name||')||jsonb_build_object(''has_purchase_cancellation'',
        exists(select 1 from private.purchase_cancel_transfers cancelled where cancelled.transfer_id='||row_name||'.id))');
    if definition=original then raise exception 'Cancellation payment read source drift: %',signature; end if;
    execute definition;
  end loop;
end $$;

-- Page decoration provides source-export membership in one bounded query.
do $$ declare definition text; begin
  definition:=pg_get_functiondef('public.get_rubber_bill_operational_feed_v2(uuid,text,text,text,timestamptz,text,integer)'::regprocedure);
  definition:=replace(definition,'e.value||case',
    'e.value||jsonb_build_object(''purchase_locked'',private.purchase_bill_locked(b.id))||case');
  execute definition;
end $$;
revoke all on function public.get_purchase_cancellation_review(uuid) from public,anon;
grant execute on function public.get_purchase_cancellation_review(uuid) to authenticated;

create function public.request_purchase_cancellation(p_bill_id uuid,p_expected_revision integer,p_reason text,p_fingerprint text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare bill public.rubber_bills; review jsonb; request uuid; actor public.profiles; existing public.rubber_bill_approval_requests;
begin
  review:=public.get_purchase_cancellation_review(p_bill_id);
  select * into bill from public.rubber_bills where id=p_bill_id;
  perform private.lock_report_locations(array[bill.location_id]);
  select * into bill from public.rubber_bills where id=p_bill_id for update;
  perform pg_advisory_xact_lock(hashtext('rubber-bill-approval:'||bill.id::text));
  select * into existing from public.rubber_bill_approval_requests
    where bill_id=bill.id and purchase_cancellation and request_status='pending';
  if existing.id is not null and existing.base_revision_no=p_expected_revision
    and existing.proposed_payload#>>'{cancellationReview,fingerprint}'=p_fingerprint
    and existing.proposed_payload->>'cancellationReason'=trim(p_reason) then
    return jsonb_build_object('status','pending_approval','requestId',existing.id,'id',bill.id);
  end if;
  review:=public.get_purchase_cancellation_review(p_bill_id);
  if bill.revision_no is distinct from p_expected_revision or review->>'fingerprint' is distinct from p_fingerprint then
    raise exception 'ข้อมูลเปลี่ยนแล้ว กรุณาตรวจผลกระทบใหม่'; end if;
  if review->>'blockReason' is not null then raise exception '%',review->>'blockReason'; end if;
  if length(trim(coalesce(p_reason,''))) not between 1 and 1000 then raise exception 'กรุณาระบุเหตุผลยกเลิกไม่เกิน 1000 ตัวอักษร'; end if;
  if private.rubber_bill_has_pending_approval(bill.id) then raise exception 'บิลนี้มีคำขอรออนุมัติแล้ว'; end if;
  if exists(select 1 from private.rubber_queue_jobs job where job.location_id=bill.location_id
    and job.client_temp_id=bill.client_temp_id and job.action in ('create','update','delete') and job.state<>'done') then
    raise exception 'บิลนี้มีงานรอในคิวซิงก์ กรุณาจัดการคิวเดิมก่อนขอยกเลิก';
  end if;
  select * into actor from public.profiles where id=private.rubber_execution_actor();
  -- Discarding a request retires its key permanently; pending retries were handled above.
  insert into public.rubber_bill_approval_requests(operation,bill_id,location_id,client_temp_id,idempotency_key,
    base_revision_no,matched_reasons,configured_price_snapshot,edit_window_minutes_snapshot,
    original_payload,proposed_payload,requested_by_user_id,requested_by_name,requested_by_phone,purchase_cancellation)
  values('delete',bill.id,bill.location_id,bill.client_temp_id,'purchase-cancel:'||bill.id||':'||bill.revision_no||':'||gen_random_uuid(),
    bill.revision_no,array['locked_correction'],coalesce(bill.configured_price_snapshot,0),0,
    private.current_rubber_bill_payload(bill.id),jsonb_build_object('netTotal',0,'netWeight',0,'cancellationReview',review,'cancellationReason',trim(p_reason),
      'productType',bill.product_type),actor.id,actor.name,actor.phone,true) returning id into request;
  return jsonb_build_object('status','pending_approval','requestId',request,'id',bill.id);
end $$;
revoke all on function public.request_purchase_cancellation(uuid,integer,text,text) from public,anon;
grant execute on function public.request_purchase_cancellation(uuid,integer,text,text) to authenticated;

-- Existing request protection applies to cancellation requests too.
do $$ declare definition text; begin
  definition:=pg_get_functiondef('private.capture_locked_purchase_request()'::regprocedure);
  definition:=replace(definition,'new.locked_correction := new.operation=''update'' and private.purchase_bill_locked(new.bill_id);',
    'new.locked_correction := new.purchase_cancellation or (new.operation=''update'' and private.purchase_bill_locked(new.bill_id));');
  execute definition;
end $$;

do $$ declare definition text; begin
  definition:=pg_get_functiondef('public.get_purchase_correction_review(uuid)'::regprocedure);
  definition:=replace(definition,'if request.id is null or not request.locked_correction then return null; end if;',
    'if request.id is null or not request.locked_correction then return null; end if;
     if not private.rubber_actor_location(request.location_id) then raise exception ''FORBIDDEN''; end if;');
  definition:=replace(definition,'''before'',request.original_payload',
    '''cancellationReview'',request.proposed_payload->''cancellationReview'',
     ''cancellationReason'',request.proposed_payload->''cancellationReason'',
     ''before'',request.original_payload');
  execute definition;
end $$;
