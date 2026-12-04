-- Preserve the caller context even when multiple product RPCs share a transaction.
-- Supabase's migration role cannot put custom parameters in function SET clauses.
do $$
declare signature text; implementation text; argument_names text; definition text; p pg_proc%rowtype;
begin
  foreach signature in array array[
    'public.list_rubber_weight_alert_groups()',
    'public.create_rubber_weight_alert_group(uuid[],integer)',
    'public.update_rubber_weight_alert_group(uuid,uuid[],integer)',
    'public.delete_rubber_weight_alert_group(uuid)'
  ] loop
    select * into strict p from pg_proc where oid=signature::regprocedure;
    if pg_get_function_result(p.oid)<>'jsonb' then raise exception 'WEIGHT_RPC_RETURN_CHANGED'; end if;
    implementation:='shared_'||p.proname;
    select coalesce(string_agg(quote_ident(arg),',' order by n),'') into argument_names
      from unnest(p.proargnames) with ordinality args(arg,n);
    definition:=replace(pg_get_functiondef(p.oid),'FUNCTION public.'||p.proname||'(', 'FUNCTION private.'||implementation||'(');
    definition:=replace(definition,E'  perform set_config(''lanflow.purchase_product'',''rubber'',true);\n','');
    execute definition;
    execute format('revoke all on function private.%I(%s) from public,anon,authenticated,service_role',
      implementation,pg_get_function_identity_arguments(p.oid));
    execute format($definition$
      create or replace function public.%I(%s) returns jsonb
      language plpgsql %s security definer set search_path='' as $wrapper$
      declare previous_product text:=current_setting('lanflow.purchase_product',true); answer jsonb;
      begin
        perform set_config('lanflow.purchase_product','rubber',true);
        answer:=private.%I(%s);
        perform set_config('lanflow.purchase_product',coalesce(previous_product,''),true);
        return answer;
      exception when others then
        perform set_config('lanflow.purchase_product',coalesce(previous_product,''),true);
        raise;
      end $wrapper$
    $definition$,p.proname,pg_get_function_arguments(p.oid),case when p.provolatile='s' then 'stable' else 'volatile' end,
      implementation,argument_names);
  end loop;
end $$;
