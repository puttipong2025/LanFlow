create function private.assert_purchase_wex_scope(p_id uuid) returns void
language plpgsql stable security definer set search_path='' as $$
begin
  if exists(select 1 from public.export_vehicle_weigh_bills where id=p_id and product_type<>private.purchase_product()) then
    raise exception 'WEX_PRODUCT_MISMATCH: สินค้าไม่ตรงกับบิลรถส่งออก';
  end if;
end $$;
revoke all on function private.assert_purchase_wex_scope(uuid) from public,anon,authenticated;
do $$ declare f text; body text; begin
  foreach f in array array['public.get_export_vehicle_weigh_bill_detail(uuid)',
    'public.update_export_vehicle_weigh_bill(uuid,integer,jsonb,uuid[])',
    'public.delete_export_vehicle_weigh_bill(uuid,integer)'] loop
    body:=replace(pg_get_functiondef(f::regprocedure),E'\r','');
    if position(E'\nbegin\n' in body)=0 then raise exception 'WEX product scope entry changed: %',f; end if;
    execute replace(body,E'\nbegin\n',E'\nbegin\n  perform private.assert_purchase_wex_scope(p_wex_id);\n');
  end loop;
end $$;
notify pgrst,'reload schema';
