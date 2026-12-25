-- Preserve append-only migration history and all grants/owner/signatures.
-- This declaration is never read or assigned by the group command function.
do $$
declare definition text;
begin
 definition:=pg_get_functiondef('public.save_branch_settings_group(jsonb)'::regprocedure);
 if position('changed boolean; ' in definition)=0 then
  raise exception 'Expected unused branch-settings declaration was not found';
 end if;
 execute replace(definition,'changed boolean; ','');
end $$;
