-- Resolve scope per branch instead of repeating profile/membership checks per approval.
do $$ declare body text; revised text; begin
  body:=pg_get_functiondef('public.get_rubber_approver_history(integer,uuid,uuid,date,text,text)'::regprocedure);
  revised:=replace(body,'with scoped as materialized (',
    'with allowed_locations as materialized (
       select id,name from public.locations where private.can_access_location(id)
     ), scoped as materialized (');
  revised:=replace(revised,'join public.locations l on l.id=r.location_id','join allowed_locations l on l.id=r.location_id');
  revised:=replace(revised,'and private.can_access_location(r.location_id)','');
  if revised=body then raise exception 'History branch scope seam changed'; end if;
  execute revised;
end $$;
