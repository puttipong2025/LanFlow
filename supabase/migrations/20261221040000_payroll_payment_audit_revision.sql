-- Attach native amounts and revisions when the payment audit entry is inserted.
-- Audit rows written in one transaction can share the same created_at.
do $migration$
declare
  apply_and_audit text := pg_get_functiondef('private.apply_time_payroll_payment_before_currency(text,uuid,jsonb,boolean,text)'::regprocedure);
  apply_currency text := pg_get_functiondef('private.apply_time_payroll_payment(text,uuid,jsonb,boolean,text)'::regprocedure);
  withdrawal_fields text := $sql$'transferAmount', v_tx.payment_transfer_amount$sql$;
  payroll_fields text := $sql$'transferAmount', v_slip.payment_transfer_amount$sql$;
  audit_values text := $sql$    v_old_data,
    v_allocation,
    coalesce(p_audit_comment, '')$sql$;
  audit_lookup text := $sql$ update public.time_tracking_audit_logs set old_data=old_data||jsonb_build_object('currencyPayment',old_cash,'paymentRevision',rev),
 new_data=new_data||jsonb_build_object('currencyPayment',result->'currencyPayment','paymentRevision',rev+1)
 where record_id=p_source_id and id=(select a.id from public.time_tracking_audit_logs a where a.record_id=p_source_id order by a.created_at desc limit 1);
$sql$;
begin
  apply_and_audit := replace(apply_and_audit, chr(13), '');
  apply_currency := replace(apply_currency, chr(13), '');
  audit_values := replace(audit_values, chr(13), '');
  audit_lookup := replace(audit_lookup, chr(13), '');
  if position(withdrawal_fields in apply_and_audit) = 0
    or position(payroll_fields in apply_and_audit) = 0
    or position(audit_values in apply_and_audit) = 0
    or position(audit_lookup in apply_currency) = 0 then
    raise exception 'Payroll payment audit definition drift';
  end if;

  apply_and_audit := replace(apply_and_audit, withdrawal_fields, withdrawal_fields || $sql$,
      'currencyPayment', v_tx.currency_payment,
      'paymentRevision', v_tx.payment_revision$sql$);
  apply_and_audit := replace(apply_and_audit, payroll_fields, payroll_fields || $sql$,
      'currencyPayment', v_slip.currency_payment,
      'paymentRevision', v_slip.payment_revision$sql$);
  apply_and_audit := replace(apply_and_audit, audit_values, $sql$    v_old_data,
    v_allocation || jsonb_build_object(
      'currencyPayment', v_allocation->'currencyPayment',
      'paymentRevision', (v_old_data->>'paymentRevision')::integer + 1
    ),
    coalesce(p_audit_comment, '')$sql$);

  execute apply_and_audit;
  execute replace(apply_currency, audit_lookup, '');
end;
$migration$;
