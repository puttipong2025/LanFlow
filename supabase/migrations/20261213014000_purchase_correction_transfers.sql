create table private.purchase_transfer_report_evidence (
  report_id uuid not null references public.report_batches(id) on delete cascade,
  transfer_id uuid not null references public.money_transfers(id),
  snapshot jsonb not null,
  primary key (report_id,transfer_id)
);
create table private.purchase_transfer_supplements (
  slip_id uuid primary key references public.money_transfer_slips(id),
  transfer_id uuid not null references public.money_transfers(id),
  created_at timestamptz not null default clock_timestamp()
);
revoke all on private.purchase_transfer_report_evidence,private.purchase_transfer_supplements from public,anon,authenticated;

-- Corrected partial children can already contain branch cash before joining a bundle.
-- Keep child_paid/paid_amount bank-only; subtract cash only when deriving the outstanding due.
do $$
declare signature text; original text; definition text;
begin
  foreach signature in array array[
    'private.payment_bundle_summary(uuid)',
    'public.create_or_update_payment_bundle(uuid,text,uuid,text)',
    'public.save_payment_bundle(uuid,integer,jsonb,boolean)',
    'public.get_payment_bundle_candidates(uuid,text,uuid,text,timestamptz,uuid,integer)',
    'public.get_payment_bundle_detail(uuid,timestamptz,uuid,integer)'
  ] loop
    original := pg_get_functiondef(signature::regprocedure);
    definition := replace(original,'child.net_amount_to_pay - coalesce(',
      'child.net_amount_to_pay - coalesce(child.branch_paid_amount,0) - coalesce(');
    definition := replace(definition,'child.net_amount_to_pay > coalesce(',
      'child.net_amount_to_pay - coalesce(child.branch_paid_amount,0) > coalesce(');
    definition := replace(definition,'child.created_at, child.net_amount_to_pay,',
      'child.created_at, child.net_amount_to_pay, child.branch_paid_amount,');
    definition := replace(definition,'net_amount_to_pay - child_paid',
      'net_amount_to_pay - child_paid - coalesce(branch_paid_amount,0)');
    definition := replace(definition,'row_value.net_amount_to_pay - row_value.paid_amount',
      'row_value.net_amount_to_pay - row_value.paid_amount - coalesce(row_value.branch_paid_amount,0)');
    definition := replace(definition,'net_amount_to_pay - paid_amount',
      'net_amount_to_pay - paid_amount - coalesce(branch_paid_amount,0)');
    if definition=original then raise exception 'Purchase correction bundle source drift: %',signature; end if;
    execute definition;
  end loop;
end $$;

-- A correction can leave previously recorded branch cash above the new bundle due.
do $$
declare definition text;
begin
  definition := pg_get_functiondef('private.payment_bundle_summary(uuid)'::regprocedure);
  definition := replace(definition,'v_overpayment := greatest(v_bundle_paid - v_due, 0);',
    'v_overpayment := greatest(v_bundle_paid + coalesce(v_bundle.branch_paid_amount,0) - v_due, 0);');
  definition := replace(definition,E'v_status := case\n',E'v_status := case\n'
    ||' when v_bundle_paid + coalesce(v_bundle.branch_paid_amount,0) > v_due then ''overpaid''
        when v_bundle_paid + coalesce(v_bundle.branch_paid_amount,0) = v_due
          and coalesce(v_bundle.branch_paid_amount,0)>0 then ''branch_and_transfer''
        when v_bundle_paid + coalesce(v_bundle.branch_paid_amount,0)>0 and v_bundle_paid=0 then ''partial''
       ');
  execute definition;
end $$;

create function private.restate_purchase_transfer(source_bill uuid) returns void
language plpgsql security definer set search_path='' as $$
declare transfer public.money_transfers; parent public.money_transfers; paid numeric; due numeric; summary jsonb;
begin
  for transfer in select t.* from public.money_transfers t join public.money_transfer_items item on item.transfer_id=t.id
    where item.source_id=source_bill and t.record_status='active' for update of t nowait
  loop
    insert into private.purchase_correction_context values(pg_backend_pid(),txid_current(),'money_transfer',transfer.id) on conflict do nothing;
    if transfer.bundle_parent_id is not null then
      select * into parent from public.money_transfers where id=transfer.bundle_parent_id for update nowait;
      summary := private.payment_bundle_summary(parent.id);
      insert into private.purchase_transfer_report_evidence
      select r.report_id,parent.id,to_jsonb(parent)||jsonb_build_object('money_transfer_slips',
        coalesce((select jsonb_agg(to_jsonb(s)) from public.money_transfer_slips s where s.transfer_id=parent.id),'[]'),
        'purchase_bundle_children',coalesce((select jsonb_agg(to_jsonb(c)||jsonb_build_object(
          'bundle_allocated_amount',a->'allocated','money_transfer_slips',
          coalesce((select jsonb_agg(to_jsonb(s)) from public.money_transfer_slips s where s.transfer_id=c.id),'[]')))
        from public.money_transfers c left join lateral jsonb_array_elements(summary->'allocations') a
          on a->>'childId'=c.id::text where c.bundle_parent_id=parent.id and c.record_status='active'),'[]'))
      from public.report_items r where r.active and r.entity_type='bank_transfer_source' and r.entity_id=parent.id on conflict do nothing;
    end if;
    insert into private.purchase_transfer_report_evidence
    select r.report_id,transfer.id,to_jsonb(transfer)||jsonb_build_object('money_transfer_slips',
      coalesce((select jsonb_agg(to_jsonb(s)) from public.money_transfer_slips s where s.transfer_id=transfer.id),'[]'))
    from public.report_items r where r.active and r.entity_type='bank_transfer_source' and r.entity_id=transfer.id
    on conflict do nothing;
    update public.money_transfer_items item set amount=b.net_total,customer_name=b.customer_name
    from public.rubber_bills b where b.id=source_bill and item.source_id=b.id and item.transfer_id=transfer.id;
    select sum(amount) into due from public.money_transfer_items where transfer_id=transfer.id;
    select coalesce(sum(amount),0) into paid from public.money_transfer_slips where transfer_id=transfer.id;
    update public.money_transfers set net_amount_to_pay=due,revision_no=revision_no+1,
      transfer_status=case when paid+coalesce(branch_paid_amount,0)>due then 'overpaid' when paid+coalesce(branch_paid_amount,0)>=due then
        case when branch_paid_amount>0 then 'branch_and_transfer' else 'paid' end
        when paid+coalesce(branch_paid_amount,0)=0 then 'pending' else 'partial' end
    where id=transfer.id;
    if transfer.bundle_parent_id is not null then
      insert into private.purchase_correction_context values(pg_backend_pid(),txid_current(),'money_transfer',parent.id) on conflict do nothing;
      summary := private.payment_bundle_summary(parent.id);
      update public.money_transfers set net_amount_to_pay=(summary->>'amountDue')::numeric,
        transfer_status=summary->>'status',revision_no=revision_no+1 where id=parent.id;
    end if;
  end loop;
end $$;
do $$
declare definition text;
begin
  definition := pg_get_functiondef('private.guard_pending_rubber_bill_relation()'::regprocedure);
  execute regexp_replace(definition,E'begin\n',E'begin\n'
    ||' if tg_table_name=''money_transfer_items'' and tg_op=''UPDATE'' then
       if old.id=new.id and old.transfer_id=new.transfer_id and old.source_id=new.source_id
       and old.source_type=new.source_type and new.source_type=''rubber_bill''
       and private.purchase_correction_allowed(''rubber_bill'',new.source_id)
       and private.purchase_correction_allowed(''money_transfer'',new.transfer_id) then return new; end if;
     end if;', 'i');
  definition := pg_get_functiondef('private.guard_reported_transfer_item()'::regprocedure);
  definition := replace(definition,'if v_report_no is not null then',
    'if v_report_no is not null and not private.purchase_correction_allowed(''money_transfer'',v_transfer_id) then');
  execute definition;
  definition := pg_get_functiondef('public.approve_rubber_bill_approval_request(uuid)'::regprocedure);
  execute replace(definition,'perform private.restate_purchase_exports(after_bill.id);',
    'perform private.restate_purchase_transfer(after_bill.id); perform private.restate_purchase_exports(after_bill.id);');
end $$;
revoke all on function private.restate_purchase_transfer(uuid) from public,anon,authenticated;

-- Supplement slips are independent report sources while retaining the original transfer owner.
alter table public.report_items drop constraint report_items_entity_type_check;
alter table public.report_items add constraint report_items_entity_type_check check
 (entity_type in ('rubber_bill','rubber_export','income_expense','acid_stock_entry','time_segment','leave_request',
 'financial_transaction','payroll_slip','bank_transfer_source','bank_transfer_target','cash_transfer_sent','cash_transfer_received','purchase_transfer_supplement'));
alter function private.reportable_items(uuid,timestamptz) rename to reportable_items_before_purchase_corrections;
create function private.reportable_items(p_location_id uuid,p_cutoff_at timestamptz)
returns table(entity_type text,entity_id uuid,eligibility_at timestamptz)
language sql stable security definer set search_path='' as $$
 select * from private.reportable_items_before_purchase_corrections(p_location_id,p_cutoff_at)
 union all
 select 'purchase_transfer_supplement',s.slip_id,s.created_at
 from private.purchase_transfer_supplements s join public.money_transfers t on t.id=s.transfer_id
 where t.location_id=p_location_id and t.record_status='active' and s.created_at<=p_cutoff_at
 and exists(select 1 from public.report_items original join public.report_batches batch on batch.id=original.report_id
   where original.active and batch.status='active' and original.entity_type='bank_transfer_source'
     and original.entity_id=t.id and s.created_at>batch.cutoff_at)
 and not exists
 (select 1 from public.report_items r where r.active and r.entity_type='purchase_transfer_supplement' and r.entity_id=s.slip_id)
$$;
revoke all on function private.reportable_items_before_purchase_corrections(uuid,timestamptz),private.reportable_items(uuid,timestamptz) from public,anon,authenticated;

notify pgrst,'reload schema';
