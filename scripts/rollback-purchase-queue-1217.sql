-- Apply only after reverting the new client. Keeps all outbox/queue/receipts.
begin;
drop trigger if exists broadcast_purchase_queue_change on private.rubber_queue_jobs;
drop policy if exists purchase_queue_receive on realtime.messages;
drop trigger if exists wake_purchase_after_cash_unlock on public.cash_count_alert_members;
drop trigger if exists wake_purchase_after_cash_session on public.cash_count_sessions;
do $rollback$
declare body text;
begin
  body:=pg_get_functiondef('private.process_rubber_queue_batch(integer,uuid)'::regprocedure);
  body:=replace(body,'or (coalesce((private.cash_count_lock_state(j.location_id,clock_timestamp())->>''locked'')::boolean,false)
    and not private.purchase_admitted_before_cash_lock(j.location_id)) then',
    'or coalesce((private.cash_count_lock_state(j.location_id,clock_timestamp())->>''locked'')::boolean,false) then');
  body:=replace(body,'case when next_state=''paused'' and code=''CASH_COUNT_PAUSED'' then 900 when next_state=''paused'' then 30',
    'case when next_state=''paused'' then 30');
  execute body;
  body:=pg_get_functiondef('private.guard_cash_count_movement()'::regprocedure);
  body:=replace(body,'if coalesce((private.cash_count_lock_state(loc,clock_timestamp())->>''locked'')::boolean,false)
    and not (tg_table_name in (''rubber_bills'',''rubber_bill_items'',''financial_transactions'')
      and private.purchase_admitted_before_cash_lock(loc)) then',
    'if coalesce((private.cash_count_lock_state(loc,clock_timestamp())->>''locked'')::boolean,false) then');
  execute body;
end $rollback$;
update private.rubber_queue_jobs set next_attempt_at=clock_timestamp()+interval '30 seconds',version=version+1
where state='paused' and error_code='CASH_COUNT_PAUSED' and next_attempt_at>clock_timestamp()+interval '30 seconds';
commit;
