-- Expand first. The cutover migration enables the new creation contract after web compatibility.
create table private.rubber_export_payment_control (
  id boolean primary key default true check (id), enabled boolean not null default false
);
insert into private.rubber_export_payment_control values (true, false);
revoke all on private.rubber_export_payment_control from public, anon, authenticated, service_role;

create table public.rubber_export_payments (
  export_id uuid primary key references public.rubber_exports(id) on delete cascade,
  location_id uuid not null references public.locations(id),
  contract_version smallint not null default 1 check (contract_version = 1),
  payment_status text not null check (payment_status in ('none', 'pending', 'paid')),
  revision integer not null default 1 check (revision > 0),
  pending_at timestamptz,
  paid_at timestamptz,
  paid_by_user_id uuid references public.profiles(id), paid_by_name text,
  check ((payment_status = 'paid' and paid_at is not null and paid_by_user_id is not null
    and nullif(btrim(paid_by_name),'') is not null and pending_at is not null)
    or (payment_status <> 'paid' and paid_at is null and paid_by_user_id is null and paid_by_name is null)),
  check (payment_status <> 'pending' or pending_at is not null)
);
create index rubber_export_payment_pending on public.rubber_export_payments(location_id,pending_at,export_id)
  where payment_status = 'pending';
create table public.rubber_export_payment_cancel_requests (
  id uuid primary key default gen_random_uuid(),
  export_id uuid references public.rubber_exports(id) on delete set null,
  location_id uuid not null references public.locations(id), export_no text not null,
  amount numeric(14,2) not null check (amount > 0), payment_revision integer not null,
  request_status text not null default 'pending' check (request_status in ('pending','approved','rejected')),
  requested_by_user_id uuid not null references public.profiles(id), requested_by_name text not null,
  created_at timestamptz not null default clock_timestamp(),
  decided_by_user_id uuid references public.profiles(id), decided_by_name text, decided_at timestamptz,
  check (request_status <> 'pending' or export_id is not null),
  check ((request_status = 'pending' and decided_at is null and decided_by_user_id is null)
    or (request_status <> 'pending' and decided_at is not null and decided_by_user_id is not null))
);
create unique index rubber_export_payment_one_cancel on public.rubber_export_payment_cancel_requests(export_id)
  where request_status = 'pending';
create index rubber_export_payment_cancel_pending on public.rubber_export_payment_cancel_requests(location_id,created_at)
  where request_status = 'pending';
alter table public.rubber_export_payments enable row level security;
alter table public.rubber_export_payment_cancel_requests enable row level security;
revoke all on public.rubber_export_payments, public.rubber_export_payment_cancel_requests from anon, authenticated;
grant select on public.rubber_export_payments, public.rubber_export_payment_cancel_requests to authenticated;
create policy rex_payment_read on public.rubber_export_payments for select to authenticated
  using (private.is_active_user() and private.can_access_location(location_id));
create policy rex_payment_cancel_read on public.rubber_export_payment_cancel_requests for select to authenticated
  using (private.is_active_user() and private.can_access_location(location_id));
create trigger cash_count_movement_guard before insert or update or delete on public.rubber_export_payments
  for each row execute function private.guard_cash_count_movement();
create trigger cash_count_movement_guard before insert or update or delete on public.rubber_export_payment_cancel_requests
  for each row execute function private.guard_cash_count_movement();

-- Preserve the existing composite type: financial callers can still use report_lock_no(e).
-- Only this financial projection substitutes the payment timestamp. Bonus/stock/age read the original REX.
create function private.rubber_export_financial_rows() returns setof public.rubber_exports
language sql stable security definer set search_path = '' as $$
  select (jsonb_populate_record(e, case when p.export_id is null then '{}'::jsonb
    else jsonb_build_object('verified_at',p.paid_at) end)).*
  from public.rubber_exports e left join public.rubber_export_payments p on p.export_id=e.id
  where p.export_id is null or p.payment_status='paid';
$$;
revoke all on function private.rubber_export_financial_rows() from public,anon,authenticated,service_role;

-- Patch only the actual financial leaves, including retained predecessor functions.
do $$ declare f regprocedure; body text; patched text;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('private','public') and p.prokind='f' and p.proname in (
      'calculate_dashboard_summary','get_dashboard_overview',
      'dashboard_money_source_entries_before_time_payroll_payment',
      'income_expense_operational_row','get_income_expense_operational_feed_20260907010000_base',
      'get_income_expense_operational_feed_on_demand','get_income_expense_feed_before_withdrawal_adjustments',
      'report_income_expense_period_rows_before_withdrawal_adjustments',
      'reportable_items_before_time_payroll_payment')
  loop
    body:=pg_get_functiondef(f);
    patched:=replace(body,'public.rubber_exports','private.rubber_export_financial_rows()');
    if patched is distinct from body then execute patched; end if;
  end loop;
end $$;

create function private.reconcile_rubber_export_payment() returns trigger
language plpgsql security definer set search_path='' as $$
declare e uuid; loc uuid;
begin
  e:=case when tg_op='DELETE' then old.export_id else new.export_id end;
  loc:=case when tg_op='DELETE' then old.location_id else new.location_id end;
  perform private.reconcile_dashboard_money_source('rubber_export',e,auth.uid(),null,true);
  perform private.mark_dashboard_dirty(loc);
  return null;
end $$;
create constraint trigger rex_payment_reconcile after insert or update or delete on public.rubber_export_payments
  deferrable initially deferred for each row execute function private.reconcile_rubber_export_payment();

alter function public.verify_rubber_export_atomic(uuid,numeric,numeric,numeric,text) rename to verify_rubber_export_before_payment;
revoke all on function public.verify_rubber_export_before_payment(uuid,numeric,numeric,numeric,text) from public,anon,authenticated,service_role;
create function public.verify_rubber_export_atomic(p_export_id uuid,p_current_weight numeric,p_work_rate numeric,
  p_other_operating_cost numeric,p_expense_destination text,p_client_contract_version integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e public.rubber_exports; result jsonb; destination text; enabled boolean;
begin
  select * into e from public.rubber_exports where id=p_export_id;
  if e.id is null then raise exception 'ไม่พบรายการส่งออก'; end if;
  if not private.can_manage_rubber_exports(e.location_id) then raise exception 'ไม่มีสิทธิ์ยืนยันข้อมูลส่งออก'; end if;
  perform private.lock_report_locations(array[e.location_id]);
  select * into e from public.rubber_exports where id=p_export_id for update;
  if e.id is null then raise exception 'ไม่พบรายการส่งออก'; end if;
  select c.enabled into enabled from private.rubber_export_payment_control c where id;
  if not enabled or e.status='verified' then
    return public.verify_rubber_export_before_payment(p_export_id,p_current_weight,p_work_rate,p_other_operating_cost,p_expense_destination);
  end if;
  if p_client_contract_version is distinct from 1 then raise exception 'REX_REFRESH_REQUIRED: กรุณารีเฟรชหน้าจอก่อนยืนยันข้อมูล'; end if;
  destination:=case when round(e.original_weight_total*p_work_rate+p_other_operating_cost,2)=0 then 'branch' else p_expense_destination end;
  if destination is null or destination not in ('branch','external') then raise exception 'REX_INVALID: กรุณาเลือกวิธีจ่าย'; end if;
  result:=public.verify_rubber_export_before_payment(p_export_id,p_current_weight,p_work_rate,p_other_operating_cost,destination);
  select * into e from public.rubber_exports where id=p_export_id;
  insert into public.rubber_export_payments(export_id,location_id,payment_status,pending_at)
    values(e.id,e.location_id,case when destination='branch' and e.work_total>0 then 'pending' else 'none' end,clock_timestamp())
    on conflict(export_id) do update set payment_status=excluded.payment_status,pending_at=excluded.pending_at,
      revision=rubber_export_payments.revision+1,paid_at=null,paid_by_user_id=null,paid_by_name=null;
  return result;
end $$;

create function private.lock_rubber_export_payment(p_export_id uuid) returns public.rubber_export_payments
language plpgsql security definer set search_path='' as $$
declare e public.rubber_exports; p public.rubber_export_payments;
begin
  select * into e from public.rubber_exports where id=p_export_id;
  if not private.is_active_user() or not private.can_access_location(e.location_id) then raise exception 'REX_FORBIDDEN: ไม่มีสิทธิ์รับ–จ่ายของสาขานี้'; end if;
  perform private.lock_report_locations(array[e.location_id]);
  select * into e from public.rubber_exports where id=p_export_id for update;
  if e.id is null or not private.can_access_location(e.location_id) then raise exception 'REX_FORBIDDEN: ไม่มีสิทธิ์รับ–จ่ายของสาขานี้'; end if;
  select * into p from public.rubber_export_payments where export_id=e.id for update;
  if p.export_id is null or e.status<>'verified' or e.expense_destination<>'branch' or e.work_total<=0 then
    raise exception 'REX_CONFLICT: รายการนี้ไม่อยู่ในวงจรยืนยันจ่าย'; end if;
  return p;
end $$;
create function public.confirm_rubber_export_payment(p_export_id uuid,p_expected_revision integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare p public.rubber_export_payments; actor text;
begin
  p:=private.lock_rubber_export_payment(p_export_id);
  if p_expected_revision is null then raise exception 'REX_INVALID: ข้อมูลยืนยันจ่ายไม่ครบ'; end if;
  if p.payment_status='paid' and p.revision=p_expected_revision+1 then
    return jsonb_build_object('id',p_export_id,'status','paid','revision',p.revision); end if;
  if p.revision<>p_expected_revision or p.payment_status<>'pending' then raise exception 'REX_CONFLICT: รายการเปลี่ยนแล้ว กรุณาโหลดใหม่'; end if;
  if exists(select 1 from public.rubber_export_payment_cancel_requests where export_id=p_export_id and request_status='pending') then
    raise exception 'REX_CONFLICT: รายการมีคำขอค้าง'; end if;
  if private.active_report_no('rubber_export',p_export_id) is not null then
    perform private.raise_report_lock(private.active_report_no('rubber_export',p_export_id)); end if;
  select name into actor from public.profiles where id=auth.uid();
  update public.rubber_export_payments set payment_status='paid',revision=revision+1,paid_at=clock_timestamp(),
    paid_by_user_id=auth.uid(),paid_by_name=actor where export_id=p_export_id returning * into p;
  return jsonb_build_object('id',p_export_id,'status','paid','revision',p.revision);
end $$;

create function public.request_rubber_export_payment_cancel(p_export_id uuid,p_expected_revision integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare p public.rubber_export_payments; e public.rubber_exports; r public.rubber_export_payment_cancel_requests;
  approval boolean; actor text;
begin
  p:=private.lock_rubber_export_payment(p_export_id);
  if p_expected_revision is null then raise exception 'REX_INVALID: ข้อมูลยกเลิกไม่ครบ'; end if;
  if p.payment_status='pending' and p.revision=p_expected_revision+1 then
    return jsonb_build_object('id',p_export_id,'status','pending','revision',p.revision); end if;
  if p.payment_status<>'paid' or p.revision<>p_expected_revision then raise exception 'REX_CONFLICT: รายการเปลี่ยนแล้ว กรุณาโหลดใหม่'; end if;
  if private.active_report_no('rubber_export',p_export_id) is not null then
    perform private.raise_report_lock(private.active_report_no('rubber_export',p_export_id)); end if;
  select * into r from public.rubber_export_payment_cancel_requests where export_id=p_export_id and request_status='pending';
  if r.id is not null then return jsonb_build_object('id',p_export_id,'status','pending_approval','revision',p.revision,'requestId',r.id); end if;
  select coalesce(cash_transfer_delete_requires_approval,true) into approval from public.income_expense_approval_settings where id;
  select * into e from public.rubber_exports where id=p_export_id;
  select name into actor from public.profiles where id=auth.uid();
  insert into public.rubber_export_payment_cancel_requests(export_id,location_id,export_no,amount,payment_revision,
    requested_by_user_id,requested_by_name,request_status,decided_by_user_id,decided_by_name,decided_at)
  values(e.id,e.location_id,e.export_no,e.work_total,p.revision,auth.uid(),actor,
    case when coalesce(approval,true) then 'pending' else 'approved' end,
    case when not coalesce(approval,true) then auth.uid() end,
    case when not coalesce(approval,true) then actor end,
    case when not coalesce(approval,true) then clock_timestamp() end) returning * into r;
  if not coalesce(approval,true) then
    update public.rubber_export_payments set payment_status='pending',revision=revision+1,pending_at=clock_timestamp(),
      paid_at=null,paid_by_user_id=null,paid_by_name=null where export_id=p_export_id returning * into p;
  end if;
  return jsonb_build_object('id',e.id,'status',case when coalesce(approval,true) then 'pending_approval' else 'pending' end,
    'revision',p.revision,'requestId',r.id);
end $$;

create function public.decide_rubber_export_payment_cancel(p_request_id uuid,p_decision text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r public.rubber_export_payment_cancel_requests; p public.rubber_export_payments; actor text;
begin
  if not private.can_delete_reports() then raise exception 'REX_FORBIDDEN: ไม่มีสิทธิ์อนุมัติ'; end if;
  if p_decision is null or p_decision not in ('approved','rejected') then raise exception 'REX_INVALID: คำตัดสินไม่ถูกต้อง'; end if;
  select * into r from public.rubber_export_payment_cancel_requests where id=p_request_id;
  if r.id is null then raise exception 'REX_NOT_FOUND: ไม่พบคำขอ'; end if;
  perform private.lock_report_locations(array[r.location_id]);
  if r.request_status<>'pending' then
    if r.request_status=p_decision then return jsonb_build_object('id',r.id,'status',r.request_status); end if;
    raise exception 'REX_CONFLICT: คำขอสิ้นสุดแล้ว'; end if;
  p:=private.lock_rubber_export_payment(r.export_id);
  select * into r from public.rubber_export_payment_cancel_requests where id=p_request_id for update;
  if r.request_status<>'pending' or p.payment_status<>'paid' or p.revision<>r.payment_revision then
    raise exception 'REX_CONFLICT: รายการเปลี่ยนแล้ว กรุณาโหลดใหม่'; end if;
  if private.active_report_no('rubber_export',r.export_id) is not null then
    perform private.raise_report_lock(private.active_report_no('rubber_export',r.export_id)); end if;
  select name into actor from public.profiles where id=auth.uid();
  update public.rubber_export_payment_cancel_requests set request_status=p_decision,decided_by_user_id=auth.uid(),
    decided_by_name=actor,decided_at=clock_timestamp() where id=r.id;
  if p_decision='approved' then
    update public.rubber_export_payments set payment_status='pending',revision=revision+1,pending_at=clock_timestamp(),
      paid_at=null,paid_by_user_id=null,paid_by_name=null where export_id=r.export_id;
  end if;
  return jsonb_build_object('id',r.id,'status',p_decision);
end $$;

-- Row guards apply to every path, including legacy RPCs and direct owner maintenance.
create function private.guard_rex_payment_source() returns trigger language plpgsql security definer set search_path='' as $$
declare p public.rubber_export_payments;
begin
  if tg_op='DELETE' or (old.status='verified' and new.status='draft') then
    select * into p from public.rubber_export_payments where export_id=old.id;
    if p.payment_status='paid' or exists(select 1 from public.rubber_export_payment_cancel_requests
      where export_id=old.id and request_status='pending') then raise exception 'REX_CONFLICT: ต้องยกเลิกการจ่ายก่อนย้อนหรือลบ REX'; end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
create trigger guard_rex_payment_source before update or delete on public.rubber_exports
  for each row execute function private.guard_rex_payment_source();
create function private.reset_rex_payment_draft() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.status='verified' and new.status='draft' then
    update public.rubber_export_payments set payment_status='none',revision=revision+1,pending_at=null where export_id=new.id;
  end if;
  return null;
end $$;
create trigger reset_rex_payment_draft after update on public.rubber_exports
  for each row execute function private.reset_rex_payment_draft();

alter function private.report_creation_blockers(uuid,timestamptz) rename to report_creation_blockers_before_rex_payment;
create function private.report_creation_blockers(p_location_id uuid,p_cutoff_at timestamptz)
returns table(blocker_key text,item_count bigint) language sql stable security definer set search_path='' as $$
  select * from private.report_creation_blockers_before_rex_payment(p_location_id,p_cutoff_at)
  union all select 'rex_payment_cancel_pending',count(*) from public.rubber_export_payment_cancel_requests
    where location_id=p_location_id and request_status='pending' and created_at<=p_cutoff_at having count(*)>0;
$$;
alter function private.cash_count_start_blockers(uuid,timestamptz) rename to cash_count_start_blockers_before_rex_payment;
create function private.cash_count_start_blockers(p_location_id uuid,p_cutoff_at timestamptz)
returns table(blocker_key text,item_count bigint) language sql stable security definer set search_path='' as $$
  select * from private.cash_count_start_blockers_before_rex_payment(p_location_id,p_cutoff_at)
  union all select 'rex_payment_pending',count(*) from public.rubber_export_payments
    where location_id=p_location_id and payment_status='pending' and pending_at<=p_cutoff_at having count(*)>0;
$$;

create function public.get_rubber_export_payment_workspace(p_location_id uuid,p_page integer default 1)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare rows jsonb; requests jsonb; total bigint;
begin
  if not private.is_active_user() or not private.can_access_location(p_location_id) then raise exception 'REX_FORBIDDEN: ไม่มีสิทธิ์สาขานี้'; end if;
  if p_page is null or p_page<1 or p_page>100000 then raise exception 'REX_INVALID: หน้าไม่ถูกต้อง'; end if;
  select count(*) into total from public.rubber_export_payments p where location_id=p_location_id and payment_status='pending';
  select coalesce(jsonb_agg(to_jsonb(q) order by q.pending_at,q.export_id),'[]'::jsonb) into rows from (
    select p.*,e.export_no,e.work_total from public.rubber_export_payments p join public.rubber_exports e on e.id=p.export_id
    where p.location_id=p_location_id and p.payment_status='pending' order by p.pending_at,p.export_id limit 20 offset (p_page-1)*20
  ) q;
  select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at,r.id),'[]'::jsonb) into requests
    from public.rubber_export_payment_cancel_requests r where location_id=p_location_id and request_status='pending';
  return jsonb_build_object('rows',rows,'total',total,'requests',requests,'canApprove',private.can_delete_reports());
end $$;
create function public.get_rubber_export_payment_detail(p_export_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare e public.rubber_exports; p public.rubber_export_payments; items jsonb; request_id uuid;
begin
  select * into e from public.rubber_exports where id=p_export_id;
  if not private.is_active_user() or not private.can_access_location(e.location_id) then raise exception 'REX_FORBIDDEN: ไม่มีสิทธิ์สาขานี้'; end if;
  select * into p from public.rubber_export_payments where export_id=e.id;
  if e.status<>'verified' or e.expense_destination<>'branch' or e.work_total<=0 or p.payment_status not in ('pending','paid') or p.export_id is null then
    raise exception 'REX_NOT_FOUND: ไม่พบรายการยืนยันจ่าย'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'billNo',i.bill_no,'customerName',i.customer_name,
    'netWeight',i.net_weight,'rubberValueAmount',i.rubber_value_amount) order by i.bill_date,i.id),'[]'::jsonb)
    into items from public.rubber_export_items i where export_id=e.id;
  select id into request_id from public.rubber_export_payment_cancel_requests where export_id=e.id and request_status='pending';
  return jsonb_build_object('id',e.id,'exportNo',e.export_no,'locationId',e.location_id,
    'locationName',(select name from public.locations where id=e.location_id),'workRate',e.work_rate,
    'otherOperatingCost',e.other_operating_cost,'workTotal',e.work_total,'items',items,
    'paymentStatus',p.payment_status,'revision',p.revision,'paidAt',p.paid_at,'paidByName',p.paid_by_name,
    'cancelRequestId',request_id,'reportLockNo',private.active_report_no('rubber_export',e.id));
end $$;

revoke all on function private.reconcile_rubber_export_payment(),private.lock_rubber_export_payment(uuid),
  private.guard_rex_payment_source(),private.reset_rex_payment_draft(),
  private.report_creation_blockers(uuid,timestamptz),private.report_creation_blockers_before_rex_payment(uuid,timestamptz),
  private.cash_count_start_blockers(uuid,timestamptz),private.cash_count_start_blockers_before_rex_payment(uuid,timestamptz)
  from public,anon,authenticated,service_role;
revoke all on function public.verify_rubber_export_atomic(uuid,numeric,numeric,numeric,text,integer),
  public.confirm_rubber_export_payment(uuid,integer),public.request_rubber_export_payment_cancel(uuid,integer),
  public.decide_rubber_export_payment_cancel(uuid,text),public.get_rubber_export_payment_workspace(uuid,integer),
  public.get_rubber_export_payment_detail(uuid) from public,anon;
grant execute on function public.verify_rubber_export_atomic(uuid,numeric,numeric,numeric,text,integer),
  public.confirm_rubber_export_payment(uuid,integer),public.request_rubber_export_payment_cancel(uuid,integer),
  public.decide_rubber_export_payment_cancel(uuid,text),public.get_rubber_export_payment_workspace(uuid,integer),
  public.get_rubber_export_payment_detail(uuid) to authenticated;
notify pgrst,'reload schema';
