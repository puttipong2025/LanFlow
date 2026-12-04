-- Remove a declaration with no read or assignment; preserve applied migration history.
do $$
declare body text; revised text;
begin
  body:=pg_get_functiondef('public.save_rubber_approval_control(text,numeric,bigint)'::regprocedure);
  revised:=replace(body,'root_rev bigint; result jsonb;','root_rev bigint;');
  if revised=body then raise exception 'Purchase control declaration seam changed'; end if;
  execute revised;
end $$;
