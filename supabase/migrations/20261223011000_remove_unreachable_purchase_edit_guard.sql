-- A create branch cannot process an update. Preserve the live update guard below it.
do $migration$
declare definition text;
  before_text text := $before$  if v_operation = 'create' then
    if v_price_cap is not null and v_has_exceeded_cap then
      v_reasons := array_append(v_reasons, 'price');
    end if;

    if private.currency_correction_requires_approval(payload,true) then v_reasons:=array_append(v_reasons,'currency_correction'); end if; if v_operation = 'update' and private.purchase_bill_locked(v_bill.id) then
       if not private.rubber_actor_manager()
          and not private.queued_rubber_edit(v_location_id,v_client_temp_id,v_idempotency_key)
       then raise exception 'PURCHASE_CORRECTION_FORBIDDEN'; end if;
       if not ('locked_correction' = any(v_reasons)) then v_reasons := array_append(v_reasons, 'locked_correction'); end if;
     end if;
     if cardinality(v_reasons) = 0 then
      return public.sync_rubber_bill_core_20260725010000(payload);
    end if;$before$;
  after_text text := $after$  if v_operation = 'create' then
    if v_price_cap is not null and v_has_exceeded_cap then
      v_reasons := array_append(v_reasons, 'price');
    end if;

    if private.currency_correction_requires_approval(payload,true) then
      v_reasons:=array_append(v_reasons,'currency_correction');
    end if;
    if cardinality(v_reasons) = 0 then
      return public.sync_rubber_bill_core_20260725010000(payload);
    end if;$after$;
begin
  definition := pg_get_functiondef('private.sync_rubber_bill_approval_20260823010000(jsonb)'::regprocedure);
  if length(definition)-length(replace(definition,before_text,'')) <> length(before_text) then
    raise exception 'Unexpected purchase create approval contract';
  end if;
  execute replace(definition,before_text,after_text);
end $migration$;
