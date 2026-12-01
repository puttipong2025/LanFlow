begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
select extensions.has_table('public', 'rubber_export_payments', 'REX payment contract exists');
select extensions.has_function('public', 'confirm_rubber_export_payment', array['uuid','integer'], 'payment confirmation RPC exists');
select extensions.has_function('public', 'request_rubber_export_payment_cancel', array['uuid','integer'], 'payment cancellation RPC exists');
insert into public.income_expense_approval_settings(id) values(true) on conflict do nothing;
insert into public.locations(id,name,code) values
 ('ed100000-0000-4000-8000-000000000001','REX payment A','RPAY'),
 ('ed100000-0000-4000-8000-000000000002','REX payment B','RPAYB');
insert into public.profiles(id,phone,name,role,is_active,can_manage_rubber_exports,can_access_super_admin_features) values
 ('ed200000-0000-4000-8000-000000000001','0891234501','REX creator','admin',true,true,false),
 ('ed200000-0000-4000-8000-000000000002','0891234502','REX payer','admin',true,false,false),
 ('ed200000-0000-4000-8000-000000000003','0891234503','REX manager','admin',true,false,true),
 ('ed200000-0000-4000-8000-000000000004','0891234504','Other branch','user',true,false,false);
insert into public.user_locations(user_id,location_id,is_primary) values
 ('ed200000-0000-4000-8000-000000000001','ed100000-0000-4000-8000-000000000001',true),
 ('ed200000-0000-4000-8000-000000000002','ed100000-0000-4000-8000-000000000001',true),
 ('ed200000-0000-4000-8000-000000000004','ed100000-0000-4000-8000-000000000002',true);
insert into public.rubber_exports(id,export_no,export_date,sequence_no,location_id,status,original_weight_total,
 paid_total,rubber_value_total,average_price,created_by_user_id,created_by_name,created_by_phone)
select ('ed300000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'REX-PAY-'||i,current_date,i,
 'ed100000-0000-4000-8000-000000000001','draft',100,1000,1000,10,
 'ed200000-0000-4000-8000-000000000001','REX creator','0891234501' from generate_series(1,5) i;
select set_config('request.jwt.claim.sub','ed200000-0000-4000-8000-000000000001',true);
-- Existing verified rows remain financially effective, including successful legacy retries.
update private.rubber_export_payment_control set enabled=false;
select extensions.throws_like($$select public.verify_rubber_export_atomic('ed300000-0000-4000-8000-000000000002',90,0.5,0,'branch',1)$$,'REX_REFRESH_REQUIRED:%','new client cannot silently use immediate expense semantics before cutover');
select public.verify_rubber_export_atomic('ed300000-0000-4000-8000-000000000001',90,0.5,0,'branch');
update private.rubber_export_payment_control set enabled=true;
select extensions.is((select count(*)::integer from public.rubber_export_payments where export_id='ed300000-0000-4000-8000-000000000001'),0,'legacy does not get synthetic payment metadata');
select extensions.lives_ok($$select public.verify_rubber_export_atomic('ed300000-0000-4000-8000-000000000001',90,0.5,0,'branch')$$,'legacy successful replay still works');
select extensions.throws_like($$select public.verify_rubber_export_atomic('ed300000-0000-4000-8000-000000000002',90,0.5,0,'branch')$$,'REX_REFRESH_REQUIRED:%','old client cannot create a new contract');
select extensions.throws_like($$select public.verify_rubber_export_atomic('ed300000-0000-4000-8000-000000000002',90,0.5,0,'off_system',1)$$,'REX_INVALID:%','off-system cannot be selected for new verification');
select extensions.lives_ok($$select public.verify_rubber_export_atomic('ed300000-0000-4000-8000-000000000002',90,0.5,0.25,'branch',1)$$,'new contract creates a payment task');
select extensions.is((select payment_status from public.rubber_export_payments where export_id='ed300000-0000-4000-8000-000000000002'),'pending','pending until payment is confirmed');
select extensions.is((select count(*)::integer from private.rubber_export_financial_source where id='ed300000-0000-4000-8000-000000000002'),0,'pending is excluded from canonical financial source');
select extensions.is((select count(*)::integer from private.reportable_items('ed100000-0000-4000-8000-000000000001',clock_timestamp()) where entity_id='ed300000-0000-4000-8000-000000000002'),0,'pending is not reportable');
select extensions.is((select count(*)::integer from private.report_creation_blockers('ed100000-0000-4000-8000-000000000001',clock_timestamp())),0,'pending does not block reports');
select extensions.is((private.calculate_dashboard_summary('ed100000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,-50::numeric,'live cash balance excludes the pending payment');
select extensions.is((private.calculate_dashboard_summary('ed100000-0000-4000-8000-000000000001')#>>'{waterLoss7Days,exportCount}')::integer,2,'pending payment still counts as a verified export in operational dashboard statistics');
select extensions.is((private.calculate_dashboard_summary('ed100000-0000-4000-8000-000000000001')->>'rubberInventoryWeight')::numeric,-200::numeric,'pending payment does not put already exported weight back into inventory');
select extensions.throws_like($$select public.start_cash_count_session('ed100000-0000-4000-8000-000000000001')$$,'PENDING_WORK_BLOCKED','pending task blocks the real cash-count start');
select extensions.is((select item_count::integer from private.cash_count_start_blockers('ed100000-0000-4000-8000-000000000001',clock_timestamp()) where blocker_key='rex_payment_pending'),1,'pending blocks cash count');
select extensions.is((select count(*)::integer from private.cash_count_start_blockers('ed100000-0000-4000-8000-000000000001','2000-01-01') where blocker_key='rex_payment_pending'),0,'work after cutoff is excluded');
select extensions.lives_ok($$select public.verify_rubber_export_atomic('ed300000-0000-4000-8000-000000000003',90,0,0,null,1)$$,'zero amount does not require a UI destination');
select extensions.lives_ok($$select public.verify_rubber_export_atomic('ed300000-0000-4000-8000-000000000003',90,0,0,null,1)$$,'zero amount retry is idempotent without a UI destination');
select extensions.is((select payment_status from public.rubber_export_payments where export_id='ed300000-0000-4000-8000-000000000003'),'none','zero creates no payment task');
select extensions.is((private.calculate_dashboard_summary('ed100000-0000-4000-8000-000000000001')#>>'{waterLoss7Days,exportCount}')::integer,3,'zero-payment verified exports remain in operational dashboard statistics');
select extensions.is((public.get_dashboard_overview('ed100000-0000-4000-8000-000000000001')#>>'{summary,waterLoss7Days,exportCount}')::integer,3,'the public dashboard overview also counts pending and zero-payment exports');
select extensions.is((select count(*)::integer from public.money_transfers where rubber_export_id='ed300000-0000-4000-8000-000000000003'),0,'zero creates no transfer');
select extensions.throws_like($$select public.verify_rubber_export_atomic('ed300000-0000-4000-8000-000000000004',90,0,0,'off_system',1)$$,'REX_INVALID:%','zero cannot bypass the off-system write guard');
create temp table rex_before as select to_jsonb(e) source from public.rubber_exports e where id='ed300000-0000-4000-8000-000000000002';
create temp table rex_dashboard_before as select private.calculate_dashboard_summary('ed100000-0000-4000-8000-000000000001') summary;
select set_config('request.jwt.claim.sub','ed200000-0000-4000-8000-000000000004',true);
select extensions.throws_like($$select public.confirm_rubber_export_payment('ed300000-0000-4000-8000-000000000002',1)$$,'REX_FORBIDDEN:%','other branch cannot pay');
select set_config('request.jwt.claim.sub','ed200000-0000-4000-8000-000000000002',true);
select extensions.lives_ok($$select public.get_rubber_export_payment_detail('ed300000-0000-4000-8000-000000000002')$$,'income-expense user can read reference without REX management rights');
select extensions.lives_ok($$select public.confirm_rubber_export_payment('ed300000-0000-4000-8000-000000000002',1)$$,'income-expense user can confirm the full payment');
select extensions.lives_ok($$select public.confirm_rubber_export_payment('ed300000-0000-4000-8000-000000000002',1)$$,'same payment retry is idempotent');
select extensions.is((select revision from public.rubber_export_payments where export_id='ed300000-0000-4000-8000-000000000002'),2,'retry does not increment revision');
select extensions.throws_like($$select public.confirm_rubber_export_payment('ed300000-0000-4000-8000-000000000002',2147483647)$$,'REX_CONFLICT:%','maximum expected payment revision returns conflict without integer overflow');
select extensions.throws_like($$select public.request_rubber_export_payment_cancel('ed300000-0000-4000-8000-000000000002',2147483647)$$,'REX_CONFLICT:%','maximum expected cancellation revision returns conflict without integer overflow');
select extensions.is((select work_total from private.rubber_export_financial_source where id='ed300000-0000-4000-8000-000000000002'),50.25::numeric,'full decimal amount is preserved');
select extensions.is((private.calculate_dashboard_summary('ed100000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,-100.25::numeric,'live cash balance recognizes exactly one full payment');
select extensions.ok((select to_jsonb(e)=b.source from public.rubber_exports e cross join rex_before b where e.id='ed300000-0000-4000-8000-000000000002'),'payment does not mutate any original REX verification, age, cost or sale/receipt fields');
select extensions.ok((select b.summary->'rubberInventoryWeight'=s.summary->'rubberInventoryWeight' and b.summary->'waterLoss7Days'=s.summary->'waterLoss7Days'
 from rex_dashboard_before b cross join lateral (select private.calculate_dashboard_summary('ed100000-0000-4000-8000-000000000001') summary) s),'paying does not change inventory or water-loss dashboard metrics');
select extensions.ok((select e.verified_at=p.paid_at from private.rubber_export_financial_source e join public.rubber_export_payments p on p.export_id=e.id where e.id='ed300000-0000-4000-8000-000000000002'),'financial time uses payment time');
select public.start_cash_count_session('ed100000-0000-4000-8000-000000000001');
select extensions.throws_like($$select public.request_rubber_export_payment_cancel('ed300000-0000-4000-8000-000000000002',2)$$,'CASH_COUNT_ACTIVE:%','the new cancellation table respects an active cash-count movement fence');
select public.cancel_cash_count_session((select id from public.cash_count_sessions where location_id='ed100000-0000-4000-8000-000000000001' and status='active'));
update public.income_expense_approval_settings set cash_transfer_delete_requires_approval=true where id;
select public.request_rubber_export_payment_cancel('ed300000-0000-4000-8000-000000000002',2);
select extensions.is((select payment_status from public.rubber_export_payments where export_id='ed300000-0000-4000-8000-000000000002'),'paid','request alone does not cancel financial effect');
select extensions.is((select item_count::integer from private.report_creation_blockers('ed100000-0000-4000-8000-000000000001',clock_timestamp()) where blocker_key='rex_payment_cancel_pending'),1,'cancellation request blocks reports');
select extensions.is((select item_count::integer from private.cash_count_start_blockers('ed100000-0000-4000-8000-000000000001',clock_timestamp()) where blocker_key='rex_payment_cancel_pending'),1,'cancellation request also blocks count');
select extensions.throws_like($$select public.create_report_batch('ed100000-0000-4000-8000-000000000001')$$,'PENDING_WORK_BLOCKED','the actual report command cannot lock a payment with a cancellation request');
select extensions.throws_like($$select public.decide_rubber_export_payment_cancel((select id from public.rubber_export_payment_cancel_requests where export_id='ed300000-0000-4000-8000-000000000002'),'approved')$$,'REX_FORBIDDEN:%','payer cannot approve cancellation');
select set_config('request.jwt.claim.sub','ed200000-0000-4000-8000-000000000003',true);
select extensions.throws_like($$select public.get_rubber_export_payment_detail('ed300000-0000-4000-8000-999999999999')$$,'REX_NOT_FOUND:%','missing reference returns not found for a global manager');
select public.decide_rubber_export_payment_cancel((select id from public.rubber_export_payment_cancel_requests where export_id='ed300000-0000-4000-8000-000000000002'),'approved');
select extensions.is((select payment_status from public.rubber_export_payments where export_id='ed300000-0000-4000-8000-000000000002'),'pending','approved cancellation returns to pending');
select extensions.is((select status from public.rubber_exports where id='ed300000-0000-4000-8000-000000000002'),'verified','cancellation keeps REX verified');
select extensions.ok((select to_jsonb(e)=b.source from public.rubber_exports e cross join rex_before b where e.id='ed300000-0000-4000-8000-000000000002'),'cancellation preserves the complete original REX snapshot');
select extensions.is((private.calculate_dashboard_summary('ed100000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,-50::numeric,'cancellation removes only the new payment financial effect');
select public.confirm_rubber_export_payment('ed300000-0000-4000-8000-000000000002',3);
select extensions.throws_like($$select public.request_rubber_export_payment_cancel('ed300000-0000-4000-8000-000000000002',2)$$,'REX_CONFLICT:%','old cancellation cannot cancel the new payment cycle');
select extensions.throws_like($$select public.confirm_rubber_export_payment('ed300000-0000-4000-8000-000000000002',1)$$,'REX_CONFLICT:%','old confirmation cannot alter a new cycle');
select extensions.throws_like($$select public.revert_rubber_export_to_draft('ed300000-0000-4000-8000-000000000002')$$,'REX_CONFLICT:%','paid REX cannot be reverted before cancellation');
update public.income_expense_approval_settings set cash_transfer_delete_requires_approval=false where id;
select public.request_rubber_export_payment_cancel('ed300000-0000-4000-8000-000000000002',4);
select extensions.is((select payment_status from public.rubber_export_payments where export_id='ed300000-0000-4000-8000-000000000002'),'pending','setting off cancels immediately');
select extensions.lives_ok($$select public.revert_rubber_export_to_draft('ed300000-0000-4000-8000-000000000002')$$,'pending REX can revert');
select extensions.is((select payment_status from public.rubber_export_payments where export_id='ed300000-0000-4000-8000-000000000002'),'none','revert removes the pending task');
select extensions.lives_ok($$select public.verify_rubber_export_atomic('ed300000-0000-4000-8000-000000000002',90,0.5,0.25,'branch',1)$$,'reverification creates a new payment cycle');
select extensions.ok((select revision>5 from public.rubber_export_payments where export_id='ed300000-0000-4000-8000-000000000002'),'revision remains monotonic across reverification');
select extensions.ok(not has_table_privilege('authenticated','public.rubber_export_payments','UPDATE'),'client cannot write payment state directly');
select extensions.ok(not has_function_privilege('authenticated','public.verify_rubber_export_before_payment(uuid,numeric,numeric,numeric,text)','EXECUTE'),'client cannot bypass the new contract');
-- Verification on an earlier Bangkok day must not backdate a later payment.
insert into public.rubber_exports(id,export_no,export_date,sequence_no,location_id,status,
 original_weight_total,paid_total,rubber_value_total,average_price,current_weight,weight_loss_percent,
 work_rate,other_operating_cost,work_total,expense_destination,created_by_user_id,created_by_name,created_by_phone,
 verified_by_user_id,verified_by_name,verified_by_phone,verified_at,age_cutoff_at,average_age_hours,oldest_age_hours,estimated_age_item_count)
values('ed300000-0000-4000-8000-000000000006','REX-PAY-CROSS-DAY',current_date-2,6,
 'ed100000-0000-4000-8000-000000000001','verified',100,1000,1000,10,90,10,
 0,0.25,0.25,'branch','ed200000-0000-4000-8000-000000000001','REX creator','0891234501',
 'ed200000-0000-4000-8000-000000000001','REX creator','0891234501',clock_timestamp()-interval '2 days',clock_timestamp()-interval '2 days',0,0,0);
insert into public.rubber_export_payments(export_id,location_id,payment_status,revision,pending_at)
values('ed300000-0000-4000-8000-000000000006','ed100000-0000-4000-8000-000000000001','pending',1,clock_timestamp()-interval '2 days');
select public.create_report_batch('ed100000-0000-4000-8000-000000000001');
create temp table rex_report_before as select id,opening_balance,closing_balance from public.report_batches
 where location_id='ed100000-0000-4000-8000-000000000001' and status='active';
select extensions.is((select count(*)::integer from public.report_items where entity_id='ed300000-0000-4000-8000-000000000006'),0,'report before payment does not lock the earlier verified REX');
update public.profiles set is_active=false where id='ed200000-0000-4000-8000-000000000003';
select extensions.throws_like($$select public.confirm_rubber_export_payment('ed300000-0000-4000-8000-000000000006',1)$$,'REX_FORBIDDEN:%','inactive actor cannot confirm payment');
update public.profiles set is_active=true where id='ed200000-0000-4000-8000-000000000003';
select set_config('request.jwt.claim.sub','ed200000-0000-4000-8000-000000000001',true);
select extensions.lives_ok($$select public.confirm_rubber_export_payment('ed300000-0000-4000-8000-000000000006',1)$$,'the creator can pay after the earlier report closed');
select public.create_report_batch('ed100000-0000-4000-8000-000000000001');
select extensions.is((select r.tx_date from public.report_items i cross join lateral private.report_income_expense_period_rows(i.report_id) r
 where i.entity_id='ed300000-0000-4000-8000-000000000006' and r.number='REX-PAY-CROSS-DAY'),
 (clock_timestamp() at time zone 'Asia/Bangkok')::date,'new report accounts the payment on the Bangkok payment day');
select extensions.ok((select bool_and(b.opening_balance=r.opening_balance and b.closing_balance=r.closing_balance)
 from rex_report_before b join public.report_batches r using(id)),'later payment leaves prior report balances unchanged');
insert into public.rubber_bills(id,client_temp_id,local_bill_no,server_bill_no,idempotency_key,sync_status,record_status,
 location_id,bill_no,bill_date,customer_name,bill_type,weight,rubber_value,average_price,deduction_total,net_total,
 source_rubber_export_id,source_export_no,received_at,received_age_hours,received_age_is_estimated,
 created_by_user_id,created_by_name,created_by_phone)
values('ed500000-0000-4000-8000-000000000001','REX-PAY-RECEIPT','REX-PAY-RECEIPT','REX-PAY-RECEIPT','REX-PAY-RECEIPT','synced','active',
 'ed100000-0000-4000-8000-000000000001','REX-PAY-RECEIPT',current_date,'Payment receipt fixture','branch_receipt',90,1000,11.11,1000,0,
 'ed300000-0000-4000-8000-000000000003','REX-PAY-3',clock_timestamp(),0,false,
 'ed200000-0000-4000-8000-000000000001','REX creator','0891234501');
insert into public.rubber_bill_items(bill_id,item_type,description,net_weight,price,total,sequence_no)
values('ed500000-0000-4000-8000-000000000001','weigh','Payment receipt fixture',90,11.11,1000,1);
select extensions.is((private.calculate_dashboard_summary('ed100000-0000-4000-8000-000000000001')#>>'{rubberRemaining,branchReceipts,sameBranch,netWeight}')::numeric,
 90::numeric,'a receipt from a zero-payment REX remains visible in operational inventory');
set constraints all immediate;
select * from extensions.finish();
rollback;
