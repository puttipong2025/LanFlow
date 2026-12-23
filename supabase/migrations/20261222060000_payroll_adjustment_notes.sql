-- The request and decision both write a 500-character audit note. Guard direct
-- RPC calls as well, preserving the existing replay path for completed decisions.
do $$
declare
  fn regprocedure;
  body text;
  anchor text;
  guard text;
begin
  for fn, anchor, guard in values
    ('public.request_time_tracking_withdrawal_adjustment(uuid,numeric,uuid,text)'::regprocedure,
     'if p_target_amount is null',
     $g$if char_length(p_reason) > 500 then raise exception 'ADJUSTMENT_NOTE_TOO_LONG'; end if;$g$),
    ('public.decide_time_tracking_withdrawal_adjustment(uuid,text,uuid,text)'::regprocedure,
     'v_current_target := private.latest_withdrawal_target(v_source.id);',
     $g$if char_length(p_comment) > 500 then raise exception 'ADJUSTMENT_NOTE_TOO_LONG'; end if;$g$)
  loop
    body := pg_get_functiondef(fn);
    if array_length(string_to_array(body, anchor), 1) is distinct from 2 then
      raise exception 'Unexpected adjustment validation block in %', fn;
    end if;
    execute replace(body, anchor, guard || E'\n  ' || anchor);
  end loop;
end $$;
