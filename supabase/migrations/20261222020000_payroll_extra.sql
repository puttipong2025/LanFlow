-- EXTRA_PAY is a net payout only. The durable record and its source allocations
-- survive reversal, independently of temporary history cleanup.
create table private.payroll_extras (
  id uuid primary key,
  -- Approval is immediate, so created_at and approved_at are the same instant.
  profile_id uuid not null references public.profiles,
  gross numeric(14,2) not null check(gross>0),
  deducted numeric(14,2) not null check(deducted between 0 and gross),
  net numeric(14,2) generated always as (gross-deducted) stored,
  approved_at timestamptz not null,
  actor uuid not null,
  deleted_at timestamptz,
  deleted_by uuid,
  reversal jsonb
);
create index payroll_extra_latest on private.payroll_extras(profile_id,approved_at desc,id desc) where deleted_at is null;
create table private.payroll_extra_sources (
  extra_id uuid references private.payroll_extras,
  source_id uuid not null,
  amount numeric(14,2) not null check(amount>0),
  primary key(extra_id,source_id)
);
create index payroll_extra_by_source on private.payroll_extra_sources(source_id);
alter table private.payroll_extras enable row level security;
alter table private.payroll_extra_sources enable row level security;
revoke all on private.payroll_extras,private.payroll_extra_sources from public,anon,authenticated;

create function private.extra_paid(p_source uuid, p_as_of timestamptz default 'infinity')
returns numeric language sql stable security definer set search_path='' as $$
  select coalesce(sum(s.amount),0) from private.payroll_extra_sources s
  join private.payroll_extras e on e.id=s.extra_id
  where s.source_id=p_source and e.approved_at<=p_as_of and (e.deleted_at is null or e.deleted_at>p_as_of)
$$;
create function private.protect_extra_sources() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if old.type in ('DEBT','WITHDRAWAL') and private.extra_paid(old.id)>0 then
    raise exception 'EXTRA_SOURCE_IN_USE';
  end if;
  return old;
end $$;
create trigger protect_extra_sources before delete on public.financial_transactions
 for each row execute function private.protect_extra_sources();
revoke all on function private.extra_paid,private.protect_extra_sources from public,anon,authenticated;

create or replace function pg_temp.patch_payroll(fn regprocedure, variadic pairs text[])
returns void language plpgsql as $$
declare body text := pg_get_functiondef(fn);
begin
  for i in 1..array_length(pairs,1) by 2 loop
    if strpos(body,pairs[i])=0 then raise exception 'Missing payroll anchor % in %', pairs[i],fn; end if;
    body := replace(body,pairs[i],pairs[i+1]);
  end loop;
  execute body;
end;
$$;

-- Closed payroll and extras are both settled. Only open wage allocations can be rebuilt.
select pg_temp.patch_payroll('private.withdrawal_closed_floor(uuid)',
  'select coalesce(sum(child.amount), 0)', 'select private.extra_paid(p_withdrawal_id) + coalesce(sum(child.amount), 0)');
select pg_temp.patch_payroll('private.time_payroll_slip_outstanding_snapshot(uuid,text,timestamptz,numeric)',
  'source.amount) as target_amount','source.amount) - private.extra_paid(source.id,p_as_of) as target_amount');
select pg_temp.patch_payroll('private.time_payroll_slip_source_snapshot(uuid,text,timestamptz)',
  'source.amount) as target_amount','source.amount) - private.extra_paid(source.id,p_as_of) as target_amount');

-- Reuse the transaction payment rail. The transaction amount is already net;
-- do not include extras in the withdrawal/debt queue or their adjustments.
do $$
declare c text; v text; fn regprocedure; body text; updated text;
begin
  select pg_get_constraintdef(oid) into strict c from pg_constraint
    where conrelid='public.financial_transactions'::regclass and conname='financial_transactions_payment_allocation_check';
  alter table public.financial_transactions drop constraint financial_transactions_payment_allocation_check;
  execute 'alter table public.financial_transactions add constraint financial_transactions_payment_allocation_check ' ||
    replace(c,$q$type = 'WITHDRAWAL'::financial_transaction_type$q$, $q$type in ('WITHDRAWAL','EXTRA_PAY')$q$);

  -- Existing reporting union branches use the transaction rail and filter on type.
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on p.pronamespace=n.oid
    where n.nspname in ('private','public') and p.proname in (
      'calculate_dashboard_summary_before_currency','dashboard_money_source_entries_before_creator_snapshot',
      'guard_time_payroll_transfer','report_income_expense_period_rows_before_currency',
      'reportable_items_before_payment_bundles','get_dashboard_overview_before_payroll_currency',
      'get_income_expense_feed_before_withdrawal_adjustments','get_income_expense_operational_feed_20260907010000_base',
      'get_income_expense_operational_feed_on_demand','income_expense_operational_row_before_currency')
  loop
    body:=pg_get_functiondef(fn);
    updated:=replace(body, $q$.type = 'WITHDRAWAL'$q$, $q$.type in ('WITHDRAWAL','EXTRA_PAY')$q$);
    updated:=replace(updated,$q$v_row.type::text <> 'WITHDRAWAL'$q$,$q$v_row.type::text not in ('WITHDRAWAL','EXTRA_PAY')$q$);
    updated:=replace(updated,$q$'เงินเบิก ' || to_char(source.effective_date$q$,
      $q$case when source.type='EXTRA_PAY' then 'เงินพิเศษ ' else 'เงินเบิก ' end || to_char(source.effective_date$q$);
    updated:=replace(updated,$q$'เบิกเงิน — ' ||$q$,$q$case when ft.type='EXTRA_PAY' then 'เงินพิเศษ — ' else 'เบิกเงิน — ' end ||$q$);
    updated:=replace(updated,$q$'relationLabel', 'เบิกเงิน'$q$,$q$'relationLabel', case when ft.type='EXTRA_PAY' then 'เงินพิเศษ' else 'เบิกเงิน' end$q$);
    updated:=replace(updated,$q$'รายการนี้มาจากการเบิกเงินที่อนุมัติแล้ว ต้องแก้ไขสาขาหรือยกเลิกที่โมดูลลงเวลาต้นทาง'$q$,
      $q$'จัดการรายการนี้ที่โมดูลเวลาและเงินเดือน'$q$);
    updated:=replace(updated,'case when coalesce(source.payment_transfer_amount, 0) > 0 then ''สาขาจ่ายส่วนต่างเงินเบิกให้ ''',
      'case when source.type=''EXTRA_PAY'' then ''สาขาจ่ายเงินพิเศษให้ '' when coalesce(source.payment_transfer_amount, 0) > 0 then ''สาขาจ่ายส่วนต่างเงินเบิกให้ ''');
    updated:=replace(updated,'case when coalesce(v_row.payment_transfer_amount, 0) > 0 then ''สาขาจ่ายส่วนต่างเงินเบิกให้ ''',
      'case when v_row.type=''EXTRA_PAY'' then ''สาขาจ่ายเงินพิเศษให้ '' when coalesce(v_row.payment_transfer_amount, 0) > 0 then ''สาขาจ่ายส่วนต่างเงินเบิกให้ ''');
    if updated=body then raise exception 'Missing report anchor %', fn; end if;
    execute updated;
  end loop;
  v:=pg_get_viewdef('private.currency_cash_sources'::regclass);
  if strpos(v,$q$s.type = 'WITHDRAWAL'::financial_transaction_type$q$)=0 then raise exception 'Missing currency anchor'; end if;
  execute 'create or replace view private.currency_cash_sources with (security_invoker=true) as '||
    replace(v,$q$s.type = 'WITHDRAWAL'::financial_transaction_type$q$, $q$s.type in ('WITHDRAWAL','EXTRA_PAY')$q$);
end $$;
select pg_temp.patch_payroll('private.apply_time_payroll_payment_before_currency(text,uuid,jsonb,boolean,text)',
  $q$v_tx.type <> 'WITHDRAWAL'$q$, $q$v_tx.type not in ('WITHDRAWAL','EXTRA_PAY')$q$,
  'v_source_amount := v_tx.amount;',
  $q$if v_tx.type='EXTRA_PAY' and (not private.is_global_time_payroll_manager() or v_tx.amount<=0)
       then raise exception 'Forbidden'; end if;
    v_source_amount := v_tx.amount;$q$,
  $q$'เงินเบิก ' || to_char(v_tx.effective_date$q$,
  $q$case when v_tx.type='EXTRA_PAY' then 'เงินพิเศษ ' else 'เงินเบิก ' end || to_char(v_tx.effective_date$q$);
create constraint trigger dashboard_extra_insert after insert on public.financial_transactions
 deferrable initially deferred for each row when (new.type='EXTRA_PAY') execute function private.capture_dashboard_money_source();
create constraint trigger dashboard_extra_update after update on public.financial_transactions
 deferrable initially deferred for each row when (new.type='EXTRA_PAY') execute function private.capture_dashboard_money_source();
create constraint trigger dashboard_extra_delete after delete on public.financial_transactions
 deferrable initially deferred for each row when (old.type='EXTRA_PAY') execute function private.capture_dashboard_money_source();

create function private.extra_balance(p_profile uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('balance',coalesce(sum(remaining_amount),0),
    'version',md5(coalesce(string_agg(id::text||':'||trim_scale(remaining_amount)::text,',' order by effective_date,created_at,id),'')))
  from public.financial_transactions
  where profile_id=p_profile and type in ('DEBT','WITHDRAWAL') and status='APPROVED'
    and cancelled_at is null and remaining_amount>0 and effective_date <= (now() at time zone 'Asia/Bangkok')::date
$$;
revoke all on function private.extra_balance from public,anon,authenticated;

-- Preview without temporarily mutating balances. Include the current payment and
-- transfer revisions so that changing a split invalidates an open confirmation.
create function private.extra_reversal(p_profile uuid,p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  e private.payroll_extras%rowtype;
  tx public.financial_transactions%rowtype;
  tr public.money_transfers%rowtype;
  blocker record;
  report text;
  restored jsonb;
  plan jsonb;
  before_balance numeric;
  final_balance numeric;
  receipt jsonb;
begin
  select * into e from private.payroll_extras where profile_id=p_profile and deleted_at is null order by approved_at desc,id desc limit 1;
  if not found or e.id<>p_id then raise exception 'EXTRA_NOT_LATEST'; end if;
  select * into strict tx from public.financial_transactions where id=p_id and type='EXTRA_PAY' for update;
  perform private.lock_report_locations(array(
    select distinct expense_location_id from public.financial_transactions where profile_id=p_profile
      and status='APPROVED' and cancelled_at is null and expense_location_id is not null order by expense_location_id));
  report:=public.report_lock_no(tx);
  if report is not null then perform private.raise_report_lock(report); end if;
  select * into tr from public.money_transfers where withdrawal_transaction_id=p_id for update;
  if found then
    if not private.can_access_money_transfer_module() or not private.can_access_location(tr.location_id)
    then raise exception 'PAYMENT_DELETE_REQUIRES_MONEY_TRANSFER_ACCESS'; end if;
    report:=public.report_lock_no(tr);
    if report is not null then perform private.raise_report_lock(report); end if;
  end if;
  select ps.month,ps.id,ps.status into blocker from public.payroll_slips ps
    where ps.profile_id=p_profile and ps.created_at>=e.approved_at
      and ps.status in ('PENDING','APPROVED') and ps.cancelled_at is null
      and exists (select from private.payroll_extra_sources s join public.financial_transactions t on t.id=s.source_id
        where s.extra_id=p_id and t.effective_date < (to_date(ps.month||'-01','YYYY-MM-DD')+interval '1 month')::date)
    order by ps.month desc limit 1;
  if found then raise exception 'MONTH_CLOSED:%:PAYROLL_SLIP:%:%',blocker.month,blocker.status,blocker.id; end if;
  select coalesce(jsonb_object_agg(s.source_id,s.amount),'{}') into restored
    from private.payroll_extra_sources s where s.extra_id=p_id;
  before_balance:=(private.extra_balance(p_profile)->>'balance')::numeric;
  final_balance:=before_balance;
  if e.deducted>0 then
    select private.plan_payroll_basis(p_profile,coalesce(monthly_wage,daily_wage),
      date_trunc('month',now() at time zone 'Asia/Bangkok')::date,true,monthly_wage is not null,restored)
      into plan from public.profiles where id=p_profile;
    final_balance:=before_balance+e.deducted-(plan#>>'{totals,delta}')::numeric;
  end if;
  receipt:=jsonb_build_object('id',p_id,'gross',e.gross,'restore',e.deducted,'net',e.net,
    'balance',before_balance,'after',final_balance,'allocated',before_balance+e.deducted-final_balance,
    'paymentRevision',tx.payment_revision,'channel',tx.payment_channel,'location',tx.expense_location_id,
    'transfer',tx.payment_transfer_amount,'currency',tx.currency_payment,'transferId',tr.id,
    'transferRevision',tr.revision_no,'plan',plan->>'digest','sources',restored);
  return receipt||jsonb_build_object('version',md5(receipt::text));
end $$;
revoke all on function private.extra_reversal from public,anon,authenticated;

create function public.time_payroll_extra(p_action text,p_profile uuid,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  rid uuid:=(p_input->>'requestId')::uuid;
  target uuid:=(p_input->>'id')::uuid;
  command jsonb;
  prior private.payroll_create_receipts%rowtype;
  preview jsonb;
  receipt jsonb;
  payment jsonb:=nullif(p_input->'payment','null');
  gross numeric;
  net numeric;
  portion numeric;
  src record;
  at_time timestamptz;
  prev_payment text:=current_setting('app.time_payroll_payment_rpc',true);
  prev text:=current_setting('app.time_payroll_settlement_rpc',true);
begin
  if not private.is_global_time_payroll_manager() or not private.can_manage_time_payroll_profile(p_profile)
    then raise exception 'Forbidden'; end if;
  if p_action='list' then
    return private.extra_balance(p_profile)||jsonb_build_object('items',(
      select coalesce(jsonb_agg(r order by r.approved_at desc,r.id desc),'[]') from (
        select e.id,e.gross,e.deducted,e.net,e.approved_at,
          t.payment_revision,t.payment_channel,t.expense_location_id,t.payment_transfer_amount,t.currency_payment,
          public.report_lock_no(t) report_lock_no
        from private.payroll_extras e join public.financial_transactions t on t.id=e.id
        where e.profile_id=p_profile and e.deleted_at is null
      ) r));
  end if;
  if p_action is null or p_action not in ('create','preview_delete','delete')
    or (p_action<>'create' and target is null) then raise exception 'EXTRA_INVALID'; end if;
  if p_action<>'preview_delete' then
    if rid is null then raise exception 'EXTRA_INVALID'; end if;
    command:=jsonb_build_object('operation','extra_'||p_action,'profile',p_profile,'input',p_input);
    perform pg_advisory_xact_lock(hashtextextended(actor::text||rid::text,0));
    if not private.is_global_time_payroll_manager() or not private.can_manage_time_payroll_profile(p_profile)
      then raise exception 'Forbidden'; end if;
    select * into prior from private.payroll_create_receipts where actor_id=actor and request_id=rid;
    if found then
      if prior.payload is distinct from command then raise exception 'PAYMENT_REQUEST_CHANGED'; end if;
      return prior.result;
    end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('time-payroll-attendance:'||p_profile::text,0));
  perform pg_advisory_xact_lock(hashtextextended('time-tracking:'||p_profile::text,0));
  perform 1 from public.profiles where id=p_profile and is_active for update;
  if not found or not private.is_global_time_payroll_manager() then raise exception 'Forbidden'; end if;
  at_time:=clock_timestamp();
  perform set_config('app.time_payroll_settlement_rpc','true',true);
  if p_action='create' then
    gross:=(p_input->>'amount')::numeric;
    if gross is null or gross<=0 or gross>1000000000 or trunc(gross,2)<>gross then raise exception 'EXTRA_INVALID'; end if;
    preview:=private.extra_balance(p_profile);
    if preview->>'version' is distinct from p_input->>'version' then raise exception 'EXTRA_STALE'; end if;
    net:=greatest(gross-(preview->>'balance')::numeric,0);
    if (net=0 and payment is not null) or
       (net>0 and (payment is null or coalesce(payment->>'channel','') not in ('branch_and_transfer','outside_system')))
       then raise exception 'PAYMENT_INVALID_PAYLOAD'; end if;
    target:=gen_random_uuid();
    insert into private.payroll_extras(id,profile_id,gross,deducted,actor,approved_at)
      values(target,p_profile,gross,gross-net,actor,at_time);
    insert into public.financial_transactions(id,profile_id,type,status,amount,remaining_amount,effective_date,approved_by,approved_at,created_at,description,admin_comment)
      values(target,p_profile,'EXTRA_PAY','APPROVED',net,0,(at_time at time zone 'Asia/Bangkok')::date,actor,at_time,at_time,'เงินพิเศษ',left(p_input->>'comment',500));
    portion:=gross-net;
    for src in select id,remaining_amount from public.financial_transactions
        where profile_id=p_profile and type in ('DEBT','WITHDRAWAL') and status='APPROVED'
        and cancelled_at is null and remaining_amount>0 and effective_date <= (now() at time zone 'Asia/Bangkok')::date
        order by effective_date,created_at,id for update
    loop
      exit when portion=0;
      insert into private.payroll_extra_sources values(target,src.id,least(src.remaining_amount,portion));
      update public.financial_transactions set remaining_amount=remaining_amount-least(src.remaining_amount,portion) where id=src.id;
      portion:=greatest(portion-src.remaining_amount,0);
    end loop;
    if portion<>0 then raise exception 'EXTRA_STALE'; end if;
    if net>0 then
      perform set_config('app.time_payroll_payment_rpc','true',true);
      perform private.apply_time_payroll_payment('transaction',target,payment,false,left(p_input->>'comment',500));
      perform set_config('app.time_payroll_payment_rpc',coalesce(prev_payment,'false'),true);
    end if;
    receipt:=jsonb_build_object('id',target,'status','approved','net',net,'deducted',gross-net);
  else
    preview:=private.extra_reversal(p_profile,target);
    if p_action='preview_delete' then
      perform set_config('app.time_payroll_settlement_rpc',coalesce(prev,'false'),true);
      return preview;
    end if;
    if preview->>'version' is distinct from p_input->>'version' then raise exception 'EXTRA_STALE'; end if;
    update private.payroll_extras set deleted_at=at_time,deleted_by=auth.uid(),reversal=preview where id=target;
    for src in select * from private.payroll_extra_sources where extra_id=target loop
      update public.financial_transactions t set remaining_amount=t.remaining_amount+src.amount
        where t.id=src.source_id and t.profile_id=p_profile and t.status='APPROVED' and t.cancelled_at is null
        and t.remaining_amount+src.amount <= case when t.type='WITHDRAWAL' then private.latest_withdrawal_target(t.id) else t.amount end;
      if not found then raise exception 'EXTRA_STALE'; end if;
    end loop;
    perform private.delete_time_payroll_transfer_for_source('transaction',target);
    delete from public.financial_transactions where id=target and type='EXTRA_PAY';
    if (preview->>'restore')::numeric>0 then
      perform private.rebuild_open_time_payroll_deductions(p_profile,actor,'extra_delete');
    end if;
    if (private.extra_balance(p_profile)->>'balance')::numeric is distinct from (preview->>'after')::numeric
      then raise exception 'EXTRA_STALE'; end if;
    receipt:=jsonb_build_object('id',target,'status','deleted','after',preview->'after');
  end if;
  perform set_config('app.time_payroll_settlement_rpc',coalesce(prev,'false'),true);
  insert into public.time_tracking_audit_logs(admin_id,action,target_table,record_id,old_data,new_data,comment)
    values(actor,case when p_action='delete' then 'DELETE_EXTRA_PAY' else 'CREATE_EXTRA_PAY' end,'financial_transactions',target,
      preview,receipt,left(coalesce(p_input->>'comment',''),500));
  insert into private.payroll_create_receipts(actor_id,request_id,payload,result) values(actor,rid,command,receipt);
  return receipt;
end $$;
revoke all on function public.time_payroll_extra from public,anon;
grant execute on function public.time_payroll_extra to authenticated;

-- Employee history rides on the existing authenticated detail read. Management
-- metadata is only returned to callers with current system privileges.
select pg_temp.patch_payroll('public.get_time_payroll_user_totals(uuid,text)',
 $q$'totalDebt', v_debt,$q$,
 $q$'extras', case when private.is_global_time_payroll_manager() then
   public.time_payroll_extra('list',p_profile_id,'{}')
 else jsonb_build_object('items',coalesce((
   select jsonb_agg(jsonb_build_object('id',id,'approved_at',approved_at,'gross',gross,'deducted',deducted,'net',net)
     order by approved_at desc,id desc) from private.payroll_extras where profile_id=p_profile_id and deleted_at is null
 ),'[]'::jsonb)) end, 'totalDebt', v_debt,$q$);

-- Check permission before any saved payment receipt can be replayed.
select pg_temp.patch_payroll('public.change_time_tracking_payment(text,uuid,jsonb,text)',
 $q$if v_profile_id is null or not private.can_manage_time_payroll_profile$q$,
 $q$if p_source_type='transaction' and exists(select from private.payroll_extras where id=p_source_id) then
    if not private.is_global_time_payroll_manager() then raise exception 'Forbidden'; end if;
    if p_payment->>'expectedPaymentRevision' is null then raise exception 'PAYMENT_REVISION_CHANGED'; end if;
  end if;
  if v_profile_id is null or not private.can_manage_time_payroll_profile$q$);
select pg_temp.patch_payroll('private.rebuild_open_time_payroll_deductions(uuid,uuid,text)',
 $q$else 'หักหนี้อัตโนมัติหลังแก้วันทำงาน'$q$, $q$when p_cause='extra_delete' then 'จัดยอดหักหนี้ใหม่หลังลบเงินพิเศษ' else 'หักหนี้อัตโนมัติหลังแก้วันทำงาน'$q$,
 $q$else 'หักยอดเบิกเงินอัตโนมัติหลังแก้วันทำงาน'$q$, $q$when p_cause='extra_delete' then 'จัดยอดหักเงินเบิกใหม่หลังลบเงินพิเศษ' else 'หักยอดเบิกเงินอัตโนมัติหลังแก้วันทำงาน'$q$,
 $q$else 'RECALCULATE_ATTENDANCE_DEDUCTIONS'$q$, $q$when p_cause='extra_delete' then 'RECALCULATE_EXTRA_DEDUCTIONS' else 'RECALCULATE_ATTENDANCE_DEDUCTIONS'$q$,
 $q$else 'แก้วันทำงานและ$q$, $q$when p_cause='extra_delete' then 'จัดยอดหักใหม่หลังลบเงินพิเศษ' else 'แก้วันทำงานและ$q$);
