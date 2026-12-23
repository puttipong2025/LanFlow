-- Keep existing idempotent receipts replayable. Validate new notes before any write.
do $$
declare
  body text := pg_get_functiondef('public.time_payroll_extra(text,uuid,jsonb)'::regprocedure);
  anchor text := $a$    gross:=(p_input->>'amount')::numeric;$a$;
  guard text := $g$    if p_input->>'comment' is not null and
      (jsonb_typeof(p_input->'comment') <> 'string' or char_length(p_input->>'comment') > 500)
    then raise exception 'EXTRA_INVALID'; end if;
$g$;
begin
  if array_length(string_to_array(body,anchor),1) is distinct from 2 then
    raise exception 'Unexpected extra pay creation block';
  end if;
  execute replace(body,anchor,guard||anchor);
end $$;
