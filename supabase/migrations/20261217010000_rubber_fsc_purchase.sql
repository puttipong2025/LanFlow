-- FSC eligibility extends the price decision, never the central price cap.
alter table public.locations
  add column rubber_bill_mode text not null default 'legacy' check(rubber_bill_mode in ('legacy','normal','choice')),
  add column fsc_rate numeric(6,2) not null default 1.50 check(fsc_rate between 0 and 9999),
  add column fsc_notice jsonb;
alter table public.rubber_bills add column purchase_fsc jsonb;
grant select(rubber_bill_mode,fsc_rate,fsc_notice) on public.locations to authenticated;
grant select(purchase_fsc) on public.rubber_bills to authenticated;
create function private.guard_purchase_fsc() returns trigger
language plpgsql set search_path='' as $$
begin
 if current_user not in ('postgres','supabase_admin') and
   ((tg_op='INSERT' and new.purchase_fsc is not null) or
    (tg_op='UPDATE' and new.purchase_fsc is distinct from old.purchase_fsc)) then
   raise exception 'FSC_PURCHASE_RPC_REQUIRED' using errcode='42501';
 end if;
 return new;
end $$;
create trigger guard_purchase_fsc before insert or update on public.rubber_bills
 for each row execute function private.guard_purchase_fsc();
revoke all on function private.guard_purchase_fsc() from public,anon,authenticated;

create function private.valid_fsc_notice(n jsonb) returns boolean
language sql immutable set search_path='' as $$
 select coalesce(jsonb_typeof(n)='object' and
   (select count(*)=5 and bool_and(jsonb_typeof(n->k)='string' and length(btrim(n->>k)) between 1 and lim)
    from (values ('headline',120),('intro',120),('documents',1800),('note',200),('deadline',160)) as fields(k,lim)),false)
$$;
create or replace function private.guard_fsc_coupon_fields() returns trigger
language plpgsql set search_path='' as $$
begin
 if current_user not in ('postgres','supabase_admin') then
   if (tg_op='INSERT' and (new.show_fsc_coupon or new.fsc_coupon_revision<>0 or new.rubber_bill_mode<>'legacy' or new.fsc_rate<>1.5 or new.fsc_notice is not null))
    or (tg_op='UPDATE' and (new.show_fsc_coupon,new.fsc_coupon_revision,new.rubber_bill_mode,new.fsc_rate,new.fsc_notice)
     is distinct from (old.show_fsc_coupon,old.fsc_coupon_revision,old.rubber_bill_mode,old.fsc_rate,old.fsc_notice)) then
     raise exception 'FSC_COUPON_RPC_REQUIRED' using errcode='42501';
   end if;
 end if;
 return new;
end $$;
drop function public.save_fsc_coupon_settings(uuid,boolean,integer);
create function public.save_fsc_coupon_settings(p_location_id uuid,p_enabled boolean,p_revision integer,
 p_mode text default null,p_rate numeric default null,p_notice jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result public.locations%rowtype;
begin
 perform 1 from public.profiles where id=auth.uid() for share;
 if not coalesce(private.is_active_user(),false) or not coalesce(private.can_access_super_admin_features(),false) then
   raise exception 'FSC_COUPON_FORBIDDEN' using errcode='42501'; end if;
 if p_enabled is null or p_revision is null or p_revision<0 or
   (p_mode is not null and p_mode not in ('legacy','normal','choice')) or
   (p_rate is not null and (p_rate<0 or p_rate>9999 or round(p_rate,2)<>p_rate)) or
   (p_notice is not null and not private.valid_fsc_notice(p_notice)) then
   raise exception 'FSC_COUPON_INVALID' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_location_id::text,0));
 update public.locations set show_fsc_coupon=p_enabled,fsc_coupon_revision=fsc_coupon_revision+1,
  rubber_bill_mode=coalesce(p_mode,rubber_bill_mode),fsc_rate=coalesce(p_rate,fsc_rate),fsc_notice=coalesce(p_notice,fsc_notice)
 where id=p_location_id and is_active and fsc_coupon_revision=p_revision returning * into result;
 if not found then
  if not exists(select 1 from public.locations where id=p_location_id and is_active) then
    raise exception 'FSC_COUPON_NOT_FOUND' using errcode='P0002'; end if;
  raise exception 'FSC_COUPON_CONFLICT' using errcode='40001';
 end if;
 return jsonb_strip_nulls(jsonb_build_object('enabled',result.show_fsc_coupon,'revision',result.fsc_coupon_revision,
  'mode',result.rubber_bill_mode,'rate',result.fsc_rate,'notice',result.fsc_notice));
end $$;
revoke all on function public.save_fsc_coupon_settings(uuid,boolean,integer,text,numeric,jsonb) from public,anon;
grant execute on function public.save_fsc_coupon_settings(uuid,boolean,integer,text,numeric,jsonb) to authenticated;

create function private.assert_fsc_purchase(payload jsonb) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare f jsonb:=payload->'purchaseFsc'; old_f jsonb; cfg jsonb; loc uuid:=(payload->>'locationId')::uuid;
 j private.rubber_queue_jobs; cap numeric; docs jsonb; expected_price numeric;
begin
 select purchase_fsc into old_f from public.rubber_bills where client_temp_id=payload->>'clientTempId' and location_id=loc;
 if payload->>'operation'='delete' then return false; end if;
 if old_f->>'kind'='fsc' and f is distinct from old_f then raise exception 'FSC_SNAPSHOT_IMMUTABLE'; end if;
 if f is null then return false; end if;
 if private.purchase_product()<>'rubber' or coalesce(payload->>'productType','rubber')<>'rubber' or jsonb_typeof(f)<>'object'
   or coalesce(f->>'kind','') not in ('legacy','normal','fsc') then raise exception 'FSC_INVALID'; end if;
 if f->>'kind'<>'fsc' then return false; end if;
 if not private.rubber_actor_location(loc) then raise exception 'FSC_FORBIDDEN'; end if;
 docs:=f->'documents';
 if jsonb_typeof(docs) is distinct from 'array' then raise exception 'FSC_DOCUMENTS_INVALID'; end if;
 if jsonb_array_length(docs)<2 or jsonb_array_length(docs)>4 or f->'sixCuts' is distinct from 'true'::jsonb
   or not private.valid_fsc_notice(f->'notice')
   or exists(select 1 from jsonb_array_elements(docs) d where d not in ('1'::jsonb,'2'::jsonb,'3'::jsonb,'4'::jsonb))
   or (select count(distinct d) from jsonb_array_elements(docs) d)<>jsonb_array_length(docs)
   or coalesce((payload->>'priceAdjustmentTarget')::numeric,0)<>0
   then raise exception 'FSC_DOCUMENTS_INVALID'; end if;
 if old_f->>'kind' is distinct from 'fsc' then
  j:=private.rubber_execution_job();
  if j.command_id is not null and j.location_id=loc then cfg:=j.policy->'fsc';
  else
    select jsonb_build_object('mode',rubber_bill_mode,'rate',fsc_rate,'revision',fsc_coupon_revision)
      into cfg from public.locations where id=loc and is_active;
  end if;
  select effective_price_cap into cap from private.resolve_rubber_bill_price_policy_without_quota(loc);
  if cfg->>'mode' is distinct from 'choice' or f->'settingsRevision' is distinct from cfg->'revision'
    or f->'basePrice' is distinct from to_jsonb(cap) or f->'rate' is distinct from cfg->'rate'
    then raise exception 'FSC_SETTINGS_CHANGED'; end if;
 end if;
 expected_price:=(f->>'basePrice')::numeric+(f->>'rate')::numeric;
 if expected_price is null or expected_price<=0 or round(expected_price,2)<>expected_price
   or f->'price' is distinct from to_jsonb(expected_price)
   or not exists(select 1 from jsonb_array_elements(payload->'items') i where i->>'itemType'='weigh')
   or exists(select 1 from jsonb_array_elements(payload->'items') i where i->>'itemType'='weigh'
      and (i->>'unitPrice')::numeric is distinct from expected_price)
   then raise exception 'FSC_PRICE_INVALID'; end if;
 return true;
end $$;
revoke all on function private.assert_fsc_purchase(jsonb),private.valid_fsc_notice(jsonb) from public,anon,authenticated;

do $patch$
declare body text; original text; f regprocedure;
begin
 -- Both admission and execution use the same exact-price predicate.
 foreach f in array array['private.rubber_bill_submission_decision(jsonb)'::regprocedure,
   'private.sync_rubber_bill_approval_20260823010000(jsonb)'::regprocedure] loop
  original:=pg_get_functiondef(f); body:=original;
  if f='private.rubber_bill_submission_decision(jsonb)'::regprocedure then
    body:=replace(body,'v_payload := private.normalize_rubber_bill_calculation_payload(payload);',
      'v_payload := private.normalize_rubber_bill_calculation_payload(payload); perform private.assert_fsc_purchase(v_payload);');
    body:=replace(body,'v_max_price > v_policy.effective_price_cap','v_max_price > v_policy.effective_price_cap and not private.assert_fsc_purchase(v_payload)');
  else
    body:=replace(body,'payload := private.normalize_rubber_bill_calculation_payload(payload);',
      'payload := private.normalize_rubber_bill_calculation_payload(payload); perform private.assert_fsc_purchase(payload);');
    body:=replace(body,'v_price > v_price_cap then','v_price > v_price_cap and not private.assert_fsc_purchase(payload) then');
  end if;
  if body=original then raise exception 'FSC_PATCH_ANCHOR_MISSING %',f; end if;
  execute body;
 end loop;
 select oid::regprocedure into f from pg_proc where pronamespace='public'::regnamespace
   and proname like 'submit_rubber_queue%' and prosrc like '%select to_jsonb(p) into policy%' ;
 if f is null then raise exception 'FSC_QUEUE_ENTRY_MISSING'; end if;
 body:=pg_get_functiondef(f);
 body:=replace(body,'if action in (''approve'',''cancel'') then' || chr(10) || '    select * into req',
   'if action in (''create'',''update'') then perform private.assert_fsc_purchase(normalized); end if;' || chr(10) ||
   '  if action in (''approve'',''cancel'') then' || chr(10) || '    select * into req');
 body:=replace(body,'if policy is null or policy->>''central_price'' is null then',
  'policy:=policy || jsonb_build_object(''fsc'',(select jsonb_build_object(''mode'',rubber_bill_mode,''rate'',fsc_rate,''revision'',fsc_coupon_revision) from public.locations where id=loc));' ||
   ' if policy is null or policy->>''central_price'' is null then');
 execute body;
 -- Preserve the document metadata inside the existing bill transaction.
 body:=pg_get_functiondef('public.sync_rubber_bill_core_20260725010000(jsonb)'::regprocedure);
 body:=replace(body,'set price_adjustment_target =','set purchase_fsc = v_normalized->''purchaseFsc'', price_adjustment_target =');
 body:=replace(body,'and price_adjustment_target is distinct from (v_normalized->>''priceAdjustmentTarget'')::numeric;',
  'and (purchase_fsc is distinct from v_normalized->''purchaseFsc'' or price_adjustment_target is distinct from (v_normalized->>''priceAdjustmentTarget'')::numeric);');
 execute body;
 body:=pg_get_functiondef('private.current_rubber_bill_payload(uuid)'::regprocedure);
 body:=replace(body,'''operation'', ''update'',','''purchaseFsc'', b.purchase_fsc, ''operation'', ''update'',');
 execute body;
 -- Pending creations must retain the same type when reopened from the feed.
 body:=pg_get_functiondef('public.get_rubber_bill_feed_before_currency(uuid,text,text,text,timestamptz,text,integer)'::regprocedure);
 body:=replace(body,'else jsonb_build_object(' || chr(10) || '        ''row_kind'', ''approval_create'',',
  'else jsonb_build_object(' || chr(10) || '        ''purchase_fsc'', r.proposed_payload->''purchaseFsc'', ''row_kind'', ''approval_create'',');
 execute body;
end $patch$;
