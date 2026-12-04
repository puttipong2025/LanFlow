-- Persist product with the existing queue so history compaction never loses its routing identity.
alter table private.rubber_queue_jobs add column product_type text not null default 'rubber'
  check(product_type in ('rubber','cassava'));
alter table private.rubber_queue_jobs alter column product_type set default private.purchase_product();
do $$ declare body text; begin
  body:=pg_get_functiondef('private.purchase_product()'::regprocedure);
  body:=replace(body,'else p:=j.payload->>''productType''; end if;','else p:=j.product_type; end if;');
  execute body;
  body:=pg_get_functiondef('public.list_rubber_queue(uuid,boolean,timestamptz,uuid,integer,text)'::regprocedure);
  body:=replace(body,'where location_id=p_location_id','where product_type=(select private.purchase_product()) and location_id=p_location_id');
  execute body;
  body:=pg_get_functiondef('private.rubber_queue_view(private.rubber_queue_jobs)'::regprocedure);
  body:=replace(body,'select jsonb_build_object(', 'select case when j.product_type=''cassava'' then jsonb_build_object(''productType'',''cassava'') else ''{}''::jsonb end || jsonb_build_object(');
  execute body;
end $$;
create index rubber_queue_product_scope on private.rubber_queue_jobs(location_id,product_type,accepted_at desc,command_id desc);

create function private.assert_purchase_export_scope(p_id uuid) returns void
language plpgsql stable security definer set search_path='' as $$
begin
  if exists(select 1 from public.rubber_exports where id=p_id and product_type<>private.purchase_product()) then
    raise exception 'PURCHASE_PRODUCT_MISMATCH';
  end if;
end $$;
revoke all on function private.assert_purchase_export_scope(uuid) from public,anon,authenticated;
do $$ declare f text; body text; begin
  foreach f in array array[
    'public.adjust_rubber_export_weight(uuid,numeric,numeric,text)',
    'public.delete_rubber_export(uuid)', 'public.replace_rubber_export_items(uuid,uuid[])',
    'public.revert_rubber_export_to_draft(uuid)', 'public.set_rubber_export_sold_out(uuid,boolean)',
    'public.update_rubber_export(uuid,numeric,numeric,numeric)',
    'public.verify_rubber_export_atomic(uuid,numeric,numeric,numeric,text,integer)'
  ] loop
    body:=replace(pg_get_functiondef(f::regprocedure),E'\r','');
    if position(E'\nbegin\n' in body)=0 then raise exception 'Product mutation entry seam changed: %',f; end if;
    execute replace(body,E'\nbegin\n',E'\nbegin\n  perform private.assert_purchase_export_scope(p_export_id);\n');
  end loop;
  -- Payment queues intentionally include both products, retaining one branch financial workflow.
  body:=pg_get_functiondef('public.get_rubber_export_payment_workspace(uuid,integer)'::regprocedure);
  body:=replace(body,'select p.*,e.export_no,e.work_total','select p.*,e.export_no,e.work_total,e.product_type');
  execute body;
  body:=pg_get_functiondef('public.get_rubber_export_payment_detail(uuid)'::regprocedure);
  body:=replace(body,'''exportNo'',e.export_no,','''exportNo'',e.export_no,''productType'',e.product_type,');
  execute body;
end $$;
