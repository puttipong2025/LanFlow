-- Locked purchase edits retain the normal request/queue identity and calculation.
create table private.purchase_correction_context (
  backend_pid integer not null,
  transaction_id bigint not null,
  entity_type text not null,
  entity_id uuid not null,
  primary key (backend_pid, transaction_id, entity_type, entity_id)
);
create table private.purchase_cash_baselines (
  bill_id uuid primary key references public.rubber_bills(id),
  baht numeric not null,
  kip numeric not null,
  captured_at timestamptz not null default clock_timestamp()
);
create table private.purchase_correction_results (
  request_id uuid primary key,
  bill_id uuid not null references public.rubber_bills(id),
  actor_id uuid not null,
  before_bill jsonb not null,
  after_bill jsonb not null,
  result jsonb not null,
  created_at timestamptz not null default clock_timestamp(),
  audit jsonb not null
);
alter table public.rubber_bill_approval_requests add column locked_correction boolean not null default false;
create index purchase_correction_results_bill on private.purchase_correction_results(bill_id);
alter table public.rubber_bill_approval_requests drop constraint rubber_bill_approval_requests_matched_reasons_check;
alter table public.rubber_bill_approval_requests add constraint rubber_bill_approval_requests_matched_reasons_check
  check (cardinality(matched_reasons)>0 and matched_reasons <@ array['price','time','non_current_date','currency_correction','locked_correction']);
revoke all on private.purchase_correction_context, private.purchase_cash_baselines,
  private.purchase_correction_results from public, anon, authenticated;

create function private.purchase_correction_allowed(kind text, entity uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from private.purchase_correction_context
    where backend_pid=pg_backend_pid() and transaction_id=txid_current()
      and entity_type=kind and entity_id=entity)
$$;
create function private.purchase_bill_locked(bill uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select private.active_report_no('rubber_bill',bill) is not null
    or private.rubber_bill_has_active_transfer(bill)
    or exists(select 1 from public.rubber_export_items where source_bill_id=bill and active)
$$;
create function private.capture_locked_purchase_request() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' then
    new.locked_correction := new.operation='update' and private.purchase_bill_locked(new.bill_id);
    if new.locked_correction then
      new.original_payload := new.original_payload||jsonb_build_object('netWeight',
        (select b.net_weight from public.rubber_bills b where b.id=new.bill_id));
    end if;
  end if;
  if new.locked_correction and not private.rubber_actor_manager() then
    raise exception 'PURCHASE_CORRECTION_FORBIDDEN: ต้องเป็น Super Admin หรือ System Manager';
  end if;
  return new;
end $$;
create trigger capture_locked_purchase_request before insert or update
on public.rubber_bill_approval_requests for each row execute function private.capture_locked_purchase_request();

-- Each replacement is bounded to the existing function and fails on source drift.
do $$
declare definition text; signature text;
begin
  signature := 'private.sync_rubber_bill_approval_20260823010000(jsonb)';
  definition := pg_get_functiondef(signature::regprocedure);
  if position('if v_report_no is not null then' in definition)=0
    or position('if private.rubber_bill_has_active_transfer(v_bill.id) then' in definition)=0 then
    raise exception 'Purchase approval guard contract changed';
  end if;
  definition := replace(definition,'if v_report_no is not null then',
    'if v_report_no is not null and (v_operation <> ''update'' or not private.rubber_actor_manager()) then');
  definition := replace(definition,'if private.rubber_bill_has_active_transfer(v_bill.id) then',
    'if private.rubber_bill_has_active_transfer(v_bill.id) and (v_operation <> ''update'' or not private.rubber_actor_manager()) then');
  -- The no-approval exit precedes original_payload in current versions.
  definition := replace(definition,'if cardinality(v_reasons) = 0 then',
    'if v_operation = ''update'' and private.purchase_bill_locked(v_bill.id) then
       if not private.rubber_actor_manager() then raise exception ''PURCHASE_CORRECTION_FORBIDDEN''; end if;
       if not (''locked_correction'' = any(v_reasons)) then v_reasons := array_append(v_reasons, ''locked_correction''); end if;
     end if;
     if cardinality(v_reasons) = 0 then');
  execute definition;

  signature := 'public.sync_rubber_bill_legacy_core_20260824010000(jsonb)';
  definition := pg_get_functiondef(signature::regprocedure);
  if position('if coalesce(v_transfer_locked, false) then' in definition)=0 then raise exception 'Transfer guard changed'; end if;
  execute replace(definition,'if coalesce(v_transfer_locked, false) then',
    'if coalesce(v_transfer_locked, false) and not private.purchase_correction_allowed(''rubber_bill'',v_bill_id) then');

  signature := 'public.approve_rubber_bill_before_commands_20261028010000(uuid)';
  definition := pg_get_functiondef(signature::regprocedure);
  definition := replace(definition,'if v_report_no is not null then raise exception',
    'if v_report_no is not null and not private.purchase_correction_allowed(''rubber_bill'',v_request.bill_id) then raise exception');
  definition := replace(definition,'if private.rubber_bill_has_active_transfer(v_request.bill_id) then',
    'if private.rubber_bill_has_active_transfer(v_request.bill_id) and not private.purchase_correction_allowed(''rubber_bill'',v_request.bill_id) then');
  execute definition;
end $$;

-- Authorize only the exact entities computed inside the approval transaction.
do $$
declare signature text; definition text; condition text; inserted text;
begin
  for signature,condition in select * from (values
    ('private.guard_reported_entity()', 'private.purchase_correction_allowed(tg_argv[0],old.id) and tg_op=''UPDATE'''),
    ('private.guard_reported_rubber_item()', 'private.purchase_correction_allowed(''rubber_bill'',v_bill_id)'),
    ('private.guard_rubber_export_state()', 'private.purchase_correction_allowed(''rubber_export'',old.id)'),
    ('private.guard_branch_receipt_bill()', 'private.purchase_correction_allowed(''rubber_bill'',old.id)'),
    ('private.guard_reported_money_transfer()', 'private.purchase_correction_allowed(''money_transfer'',old.id) and tg_op=''UPDATE''')
  ) guards(signature,condition) loop
    definition := pg_get_functiondef(signature::regprocedure);
    inserted := E'begin\n  if '||condition||' then if tg_op=''DELETE'' then return old; end if; return new; end if;';
    definition := regexp_replace(definition, E'begin\n',inserted,'i');
    execute definition;
  end loop;
end $$;

-- Workers still reject stale revisions; locked edits proceed to request creation.
do $$
declare definition text;
begin
  definition := pg_get_functiondef('private.process_rubber_queue_batch(integer,uuid)'::regprocedure);
  definition := replace(definition,
    'or private.active_report_no(''rubber_bill'',bill.id) is not null',
    'or (private.active_report_no(''rubber_bill'',bill.id) is not null and (j.action<>''update'' or not private.rubber_actor_manager()))');
  definition := replace(definition,'or private.rubber_bill_has_active_transfer(bill.id)',
    'or (private.rubber_bill_has_active_transfer(bill.id) and (j.action<>''update'' or not private.rubber_actor_manager()))');
  execute definition;
end $$;

revoke all on function private.purchase_correction_allowed(text,uuid), private.purchase_bill_locked(uuid),
  private.capture_locked_purchase_request() from public,anon,authenticated;
