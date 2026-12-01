-- A branch closure or membership removal must not race the final price authorization.
do $$ declare body text; revised text; begin
  body:=pg_get_functiondef('private.assert_rubber_approval_price(uuid)'::regprocedure);
  revised:=replace(body,'if private.rubber_actor_manager() then return; end if;',
    'perform 1 from public.locations where id=r.location_id and is_active for share;
     if not found then raise exception ''FORBIDDEN: สาขาปิดใช้งานแล้ว''; end if;
     if private.rubber_actor_manager() then return; end if;
     perform 1 from public.user_locations where user_id=private.rubber_execution_actor() and location_id=r.location_id for share;
     if not found then raise exception ''FORBIDDEN: สิทธิ์สาขาเปลี่ยนแล้ว''; end if;');
  if revised=body then raise exception 'Approval scope lock seam changed'; end if;
  execute revised;
end $$;
