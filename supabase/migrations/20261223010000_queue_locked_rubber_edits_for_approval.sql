-- Only the server-side worker may propose a locked rubber edit for a branch admin.
-- The execution context is private and cannot be supplied by a client payload.
CREATE OR REPLACE FUNCTION "private"."queued_rubber_edit"("loc" "uuid", "client" "text", "key_text" "text") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from private.rubber_execution_job() j
    join public.profiles p on p.id=j.actor_user_id and p.is_active and p.role='admin'
    where j.product_type='rubber' and j.action='update'
      and j.location_id=loc and j.client_temp_id=client and j.command_id::text=key_text
  )
$$;
revoke all on function private.queued_rubber_edit(uuid,text,text) from public,anon,authenticated;

-- Keep existing validation, settlement and queue receipt logic. Fail on drift.
do $migration$
declare patch record; definition text;
begin
  for patch in select * from (values
    ('private.rubber_bill_submission_decision(jsonb)', 2, $old$(payload->>'operation'<>'update' or not private.rubber_actor_manager())$old$,
     $new$(payload->>'operation'<>'update' or not (private.rubber_actor_manager()
        or private.queued_rubber_edit(v_location_id,payload->>'clientTempId',payload->>'idempotencyKey')))$new$),
    ('public.submit_rubber_queue(jsonb)', 1, $old$if private.purchase_bill_locked(bill) and not private.rubber_actor_manager() then raise exception 'PURCHASE_CORRECTION_FORBIDDEN'; end if;$old$,
     $new$if private.purchase_bill_locked(bill) and not private.rubber_actor_manager()
       and not (private.purchase_product()='rubber' and exists (
         select 1 from public.profiles where id=auth.uid() and is_active and role='admin'
       )) then raise exception 'PURCHASE_CORRECTION_FORBIDDEN'; end if;$new$),
    ('private.process_rubber_queue_batch(integer,uuid)', 2, $old$(j.action<>'update' or not private.rubber_actor_manager())$old$,
     $new$(j.action<>'update' or (j.product_type<>'rubber' and not private.rubber_actor_manager()))$new$),
    ('public.sync_rubber_bill_before_central_queue(jsonb)', 1, $old$    if v_old.id is not null then
      if v_old.operation='create'$old$,
     $new$    if v_old.id is not null then
      -- Replacing the pending proposal would implicitly reject it.
      if v_old.product_type='rubber' and v_old.locked_correction and not private.rubber_actor_manager() then
        return jsonb_build_object('status','conflict','errorCode','STALE_COMMAND_CONTEXT',
          'errorMessage','บิลนี้มีคำขอที่รอผู้จัดการตรวจสอบ','commandId',v_command);
      end if;
      if v_old.operation='create'$new$),
    ('private.sync_rubber_bill_approval_20260823010000(jsonb)', 2, $old$(v_operation <> 'update' or not private.rubber_actor_manager())$old$,
     $new$(v_operation <> 'update' or not (private.rubber_actor_manager()
        or private.queued_rubber_edit(v_location_id,v_client_temp_id,v_idempotency_key)))$new$),
    ('private.sync_rubber_bill_approval_20260823010000(jsonb)', 2, $old$if not private.rubber_actor_manager() then raise exception 'PURCHASE_CORRECTION_FORBIDDEN'; end if;$old$,
     $new$if not private.rubber_actor_manager()
          and not private.queued_rubber_edit(v_location_id,v_client_temp_id,v_idempotency_key)
       then raise exception 'PURCHASE_CORRECTION_FORBIDDEN'; end if;$new$),
    ('private.capture_locked_purchase_request()', 1, $old$  if new.locked_correction and not private.rubber_actor_manager() then$old$,
     $new$  -- The worker inserts a pending proposal then records the price snapshots.
  -- Neither step may grant the submitter decision or cancellation rights.
  if new.locked_correction and not private.rubber_actor_manager() and not (
    new.operation='update' and not new.purchase_cancellation and new.request_status='pending'
    and new.requested_by_user_id=private.rubber_execution_actor()
    and 'locked_correction'=any(new.matched_reasons)
    and private.queued_rubber_edit(new.location_id,new.client_temp_id,new.idempotency_key)
  ) then$new$)
  ) as patches(signature, occurrences, before_text, after_text)
  loop
    definition := pg_get_functiondef(patch.signature::regprocedure);
    if length(definition)-length(replace(definition,patch.before_text,'')) <>
       patch.occurrences*length(patch.before_text) then
      raise exception 'Unexpected locked approval contract in %', patch.signature;
    end if;
    execute replace(definition,patch.before_text,patch.after_text);
  end loop;
end $migration$;
