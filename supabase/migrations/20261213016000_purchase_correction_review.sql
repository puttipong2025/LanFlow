create or replace function private.rubber_actor_approves_request(p_request uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.rubber_bill_approval_requests
   where id=p_request and private.rubber_actor_can_approve(location_id)
     and (not locked_correction or private.rubber_actor_manager()))
$$;
revoke all on function private.rubber_actor_approves_request(uuid) from public,anon,authenticated;
create function public.get_purchase_correction_review(p_request_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare request public.rubber_bill_approval_requests; exports jsonb;
begin
 if not private.rubber_actor_active() or not private.rubber_actor_manager() then raise exception 'FORBIDDEN'; end if;
 select * into request from public.rubber_bill_approval_requests where id=p_request_id;
 if request.id is null or not request.locked_correction then return null; end if;
 with recursive chain(bill_id,path) as (
   select request.bill_id,array[request.bill_id]
   union all
   select b.id,c.path||b.id from chain c join public.rubber_export_items i on i.source_bill_id=c.bill_id and i.active
   join public.rubber_bills b on b.source_rubber_export_id=i.export_id and b.record_status='active'
   where not b.id=any(c.path)
 ) select coalesce(jsonb_agg(distinct jsonb_build_object('number',e.export_no,'locationId',e.location_id)),'[]')
 into exports from chain c join public.rubber_export_items i on i.source_bill_id=c.bill_id and i.active
 join public.rubber_exports e on e.id=i.export_id;
 return jsonb_build_object('before',request.original_payload,'after',request.proposed_payload,'exports',exports,
   'reportNumber',private.active_report_no('rubber_bill',request.bill_id),
   'inTransfer',private.rubber_bill_has_active_transfer(request.bill_id));
end $$;
revoke all on function public.get_purchase_correction_review(uuid) from public,anon;
grant execute on function public.get_purchase_correction_review(uuid) to authenticated;
notify pgrst,'reload schema';
