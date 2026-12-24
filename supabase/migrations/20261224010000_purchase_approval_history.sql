-- Keep approval command receipts unchanged. Record only explicit create rejection.
create table private.purchase_creation_rejections (
  request_id uuid primary key, product_type text not null check(product_type in ('rubber','cassava','dried_cassava')),
  location_id uuid not null, requested_by_name text not null, requested_at timestamptz not null,
  decided_by uuid not null, decided_by_name text not null, decided_at timestamptz not null,
  payload jsonb not null
);
revoke all on private.purchase_creation_rejections from public,anon,authenticated,service_role;
alter table private.purchase_creation_rejections enable row level security;
create index purchase_rejection_retention on private.purchase_creation_rejections(decided_at,request_id);
create index purchase_rejection_scope on private.purchase_creation_rejections(product_type,location_id,decided_at desc,request_id desc);

create function private.purchase_history_payload(p jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare normalized jsonb; incomplete boolean:=false;
begin
  if jsonb_typeof(p) is distinct from 'object' then return '{"incomplete":true}'::jsonb; end if;
  begin normalized:=private.normalize_rubber_bill_calculation_payload(p);
  exception when data_exception or raise_exception then normalized:=p; incomplete:=true; end;
  return (select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) from jsonb_each(normalized)
    where key=any(array['customerName','billDate','billType','netWeight','averagePrice','netRubberValue',
      'deductionTotal','netTotal','items'])) || jsonb_build_object('incomplete',incomplete);
end $$;
revoke all on function private.purchase_history_payload(jsonb) from public,anon,authenticated,service_role;

do $$ declare body text; changed text;
begin
  body:=pg_get_functiondef('public.delete_rubber_bill_before_commands_20261028010000(uuid)'::regprocedure);
  changed:=replace(body,'  delete from public.rubber_bill_approval_requests where id = p_request_id;', $patch$
  if v_request.operation='create' then
    insert into private.purchase_creation_rejections
      values(v_request.id,v_request.product_type,v_request.location_id,v_request.requested_by_name,v_request.requested_at,
        private.rubber_execution_actor(),coalesce((select name from public.profiles where id=private.rubber_execution_actor()),''),
        clock_timestamp(),private.purchase_history_payload(v_request.proposed_payload));
  end if;
  delete from public.rubber_bill_approval_requests where id = p_request_id;$patch$);
  if changed=body then raise exception 'PURCHASE_REJECTION_SEAM_CHANGED'; end if;
  execute changed;
end $$;

create function public.get_purchase_approval_history(p_product text, p_location uuid default null,
  p_before timestamptz default null,p_before_id uuid default null,p_request uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; cutoff timestamptz:=private.history_retention_cutoff_date()::timestamp at time zone 'Asia/Bangkok';
begin
  if not private.sms_access_allowed() or not private.is_active_user() or not (private.can_access_super_admin_features() or
    exists(select 1 from public.profiles where id=auth.uid() and role='admin' and can_approve_rubber_bills)) then
    raise exception using errcode='42501',message='FORBIDDEN'; end if;
  if p_product not in ('rubber','cassava','dried_cassava') or p_product is null
    or (p_before is null)<>(p_before_id is null) then raise exception using errcode='22023',message='INVALID_FILTER'; end if;
  with events as (
    select r.id,r.location_id,r.product_type,r.operation,'approved'::text status,
      r.requested_by_name,r.requested_at,r.approved_by_name decider,r.approved_at decided_at,r.proposed_payload payload
    from public.rubber_bill_approval_requests r where r.request_status='approved' and r.operation in ('create','update') and r.approved_at>=cutoff
    union all
    select request_id,location_id,product_type,'create','rejected',requested_by_name,requested_at,decided_by_name,decided_at,payload
    from private.purchase_creation_rejections where decided_at>=cutoff
  ), scoped as materialized (
    select e.*,l.name location_name from events e join public.locations l on l.id=e.location_id
    where e.product_type=p_product and l.is_active and private.can_approve_rubber_bills(e.location_id)
      and (private.can_access_super_admin_features() or case p_product when 'rubber' then l.show_rubber_ui
        when 'cassava' then l.show_cassava_ui else l.show_dried_cassava_ui end)
      and (p_location is null or e.location_id=p_location) and (p_request is null or e.id=p_request)
      and (p_before is null or (e.decided_at,e.id)<(p_before,p_before_id))
    order by e.decided_at desc,e.id desc limit 31
  ), formatted as (
    select s.*,case when s.status='rejected' then s.payload else private.purchase_history_payload(s.payload) end snapshot from scoped s
  ) select jsonb_build_object('rows',coalesce(jsonb_agg(jsonb_build_object(
    'id',id,'locationId',location_id,'locationName',location_name,'productType',product_type,'operation',operation,
    'status',status,'requester',requested_by_name,'requestedAt',requested_at,'decider',coalesce(decider,''),'decidedAt',decided_at,
    'snapshot',case when p_request is null then snapshot-'items' else snapshot end) order by decided_at desc,id desc),'[]'::jsonb),
    'retentionDays',(select retention_days from public.history_retention_settings where singleton)) into result from formatted;
  return result;
end $$;
revoke all on function public.get_purchase_approval_history(text,uuid,timestamptz,uuid,uuid) from public,anon;
grant execute on function public.get_purchase_approval_history(text,uuid,timestamptz,uuid,uuid) to authenticated;

do $$ declare body text; changed text;
begin
 body:=pg_get_functiondef('private.history_retention_preview_rows(integer)'::regprocedure);
 changed:=replace(body,'), keys(group_key)', $patch$
 union all select 'purchase_creation_rejections',(h.decided_at at time zone 'Asia/Bangkok')::date
 from private.purchase_creation_rejections h,bounds where h.decided_at<cutoff_at
 ), keys(group_key)$patch$);
 changed:=replace(changed,'(''purchase_change_history'')','(''purchase_change_history''), (''purchase_creation_rejections'')');
 if changed=body then raise exception 'REJECTION_PREVIEW_SEAM_CHANGED'; end if; execute changed;
 body:=pg_get_functiondef('private.history_retention_has_work(integer)'::regprocedure);
 changed:=replace(body,'or private.cash_count_retention_has_work(p_days)',
 'or exists(select 1 from private.purchase_creation_rejections,bounds where decided_at<cutoff_at) or private.cash_count_retention_has_work(p_days)');
 if changed=body then raise exception 'REJECTION_WORK_SEAM_CHANGED'; end if; execute changed;
 body:=pg_get_functiondef('private.cleanup_history_retention(integer)'::regprocedure);
 changed:=replace(body,'v_count := private.compact_purchase_change_history(v_days,p_batch_size);', $patch$
 with doomed as (select request_id from private.purchase_creation_rejections where decided_at<v_cutoff_at
 order by decided_at,request_id limit p_batch_size for update skip locked)
 delete from private.purchase_creation_rejections t using doomed d where t.request_id=d.request_id;
 get diagnostics v_count=row_count;
 v_counts:=v_counts||jsonb_build_object('purchase_creation_rejections',v_count);
 v_count := private.compact_purchase_change_history(v_days,p_batch_size);$patch$);
 if changed=body then raise exception 'REJECTION_CLEANUP_SEAM_CHANGED'; end if; execute changed;
end $$;
notify pgrst,'reload schema';
