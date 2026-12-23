-- A queued command can outlive the manager grant checked at entry. Check again
-- after acquiring the employee lock, before mutating wages or returning a receipt.
do $$
declare
  fn regprocedure;
  body text;
  anchor text;
  guard text;
begin
  foreach fn in array array[
    'public.update_time_tracking_wage(uuid,numeric)'::regprocedure,
    'public.commit_time_tracking_wage_recalculation(uuid,numeric,text,boolean)'::regprocedure,
    'public.change_time_tracking_payment(text,uuid,jsonb,text)'::regprocedure
  ] loop
    body := pg_get_functiondef(fn);
    if fn = 'public.change_time_tracking_payment(text,uuid,jsonb,text)'::regprocedure then
      anchor := $a$if not found then raise exception 'PAYMENT_SOURCE_NOT_FOUND'; end if;$a$;
      guard := $g$
  if p_source_type = 'transaction' and exists (select from private.payroll_extras where id = p_source_id)
    and (not private.is_global_time_payroll_manager() or not private.can_manage_time_payroll_profile(v_profile_id))
  then raise exception 'Forbidden'; end if;$g$;
    else
      anchor := $a$if not found then raise exception 'PROFILE_NOT_FOUND'; end if;$a$;
      guard := $g$
  if not private.is_global_time_payroll_manager() or not private.can_manage_time_payroll_profile(p_profile_id)
  then raise exception 'Forbidden'; end if;$g$;
    end if;
    if array_length(string_to_array(body,anchor),1) is distinct from 2
      or strpos(body,anchor) < strpos(body,'time-tracking:') then
      raise exception 'Unexpected payroll lock boundary in %',fn;
    end if;
    execute replace(body,anchor,anchor || guard);
  end loop;
end $$;
