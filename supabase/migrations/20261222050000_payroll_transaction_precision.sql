-- Both self-service and manager creation reach this function before any insert.
-- Reject fractional satang instead of silently truncating the submitted amount.
do $$
declare
  body text := pg_get_functiondef('public.create_time_tracking_transaction_internal_20260829(uuid,text,numeric,date,text)'::regprocedure);
  anchor text := 'if p_amount is null or p_amount <= 0 then';
begin
  if array_length(string_to_array(body, anchor), 1) is distinct from 2 then
    raise exception 'Unexpected payroll transaction amount check';
  end if;
  execute replace(body, anchor, $guard$if p_amount is null or p_amount <= 0
    or p_amount::text in ('NaN', 'Infinity', '-Infinity')
    or p_amount <> trunc(p_amount, 2) then$guard$);
end $$;
