begin;
\ir support/branch-settings.inc
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
insert into auth.users(id,aud,role) values('dd170001-0000-4000-8000-000000000001','authenticated','authenticated');
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features)
values('dd170001-0000-4000-8000-000000000001','0899917171','Queue test','admin',true,true);
insert into public.locations(id,name,code) values('dd170001-0000-4000-8000-000000000002','Queue lock fixture','QL1712');
insert into public.user_locations(user_id,location_id) values('dd170001-0000-4000-8000-000000000001','dd170001-0000-4000-8000-000000000002');
select set_config('request.jwt.claim.sub','dd170001-0000-4000-8000-000000000001',true);
update public.rubber_bill_approval_settings set central_price=50,non_current_date_requires_approval=false where id=true;
create function pg_temp.proposal(seq integer) returns jsonb language sql as $$
select jsonb_build_object('centralQueue',true,'contractVersion',2,'commandId',
 ('dd170001-0000-4000-8000-'||lpad(seq::text,12,'0'))::uuid,
 'idempotencyKey',('dd170001-0000-4000-8000-'||lpad(seq::text,12,'0'))::uuid,
 'operation','create','expectedCommandGeneration',0,'expectedQueueVersion',0,'expectedRevisionNo',0,
 'locationId','dd170001-0000-4000-8000-000000000002','clientTempId','lock-fixture-'||seq,
 'localBillNo','local-'||seq,'billDate',(clock_timestamp() at time zone 'Asia/Bangkok')::date,
 'billType','weighing','customerName','Fixture','inputMethod','manual','deductWeight',0,'acidPackCount',0,
 'items',jsonb_build_array(jsonb_build_object('itemType','weigh','inWeight',10,'outWeight',0,'netWeight',10,'unitPrice',5,'sequenceNo',1)))
$$;
select public.submit_rubber_queue(pg_temp.proposal(10));
select public.submit_rubber_queue(pg_temp.proposal(11));
select public.submit_rubber_queue(pg_temp.proposal(12));
select public.save_cash_count_alert_group(null,array['dd170001-0000-4000-8000-000000000002']::uuid[],1,true,1,12);
update public.cash_count_alert_members set joined_at=clock_timestamp()-interval '5 days'
where location_id='dd170001-0000-4000-8000-000000000002';
update private.rubber_queue_jobs set accepted_at=
 (private.cash_count_lock_state(location_id,clock_timestamp())->>'lockAt')::timestamptz
 + case when client_temp_id='lock-fixture-10' then interval '-1 second'
        when client_temp_id='lock-fixture-11' then interval '0 seconds' else interval '1 second' end
where location_id='dd170001-0000-4000-8000-000000000002';
select extensions.is(private.purchase_admitted_before_cash_lock('dd170001-0000-4000-8000-000000000002'),false,'no execution context cannot bypass overdue lock');
select private.process_rubber_queue_batch(20,'dd170001-0000-4000-8000-000000000002');
select extensions.is((select result->>'status' from private.rubber_queue_jobs where client_temp_id='lock-fixture-10'),'synced','pre-lock admitted create commits through movement guard');
select extensions.is((select count(*) from private.rubber_queue_jobs where location_id='dd170001-0000-4000-8000-000000000002' and state='paused'),2::bigint,'exactly at lock and after lock remain paused');
select extensions.ok((select bool_and(next_attempt_at-clock_timestamp() between interval '14 minutes' and interval '15 minutes')
 from private.rubber_queue_jobs where location_id='dd170001-0000-4000-8000-000000000002' and state='paused'),'cash pause waits fifteen minutes');
select extensions.throws_ok($$update public.rubber_bills set customer_name='Changed' where client_temp_id='lock-fixture-10'$$,
 'P0001','CASH_COUNT_OVERDUE_LOCKED: สาขาเกินกำหนดนับเงิน กรุณานับเงินหรือปลดล็อกชั่วคราว','direct writes remain blocked');
select extensions.ok(private.can_receive_purchase_queue_topic('purchase-queue:dd170001-0000-4000-8000-000000000002:rubber'),'authorized topic allowed');
select extensions.ok(not private.can_receive_purchase_queue_topic('purchase-queue:broken:rubber'),'malformed topic denied');
-- Even a previously admitted create must stop during the actual count.
select public.submit_rubber_queue(pg_temp.proposal(13));
update private.rubber_queue_jobs set accepted_at=
 (private.cash_count_lock_state(location_id,clock_timestamp())->>'lockAt')::timestamptz-interval '1 second'
 where client_temp_id='lock-fixture-13';
insert into public.cash_count_sessions(id,location_id,cutoff_at,expires_at,started_by_user_id,started_by_name,started_by_phone)
values('dd170001-0000-4000-8000-000000000003','dd170001-0000-4000-8000-000000000002',
 statement_timestamp(),statement_timestamp()+interval '30 minutes','dd170001-0000-4000-8000-000000000001','Fixture','0899917171');
select private.process_rubber_queue_batch(20,'dd170001-0000-4000-8000-000000000002');
select extensions.is((select state from private.rubber_queue_jobs where client_temp_id='lock-fixture-13'),'paused','actual counting blocks even a pre-lock create');
update public.cash_count_sessions set status='cancelled',ended_at=clock_timestamp()
where id='dd170001-0000-4000-8000-000000000003';
select extensions.ok((select bool_and(next_attempt_at<=clock_timestamp()) from private.rubber_queue_jobs
 where client_temp_id='lock-fixture-13'),'ending the cash-count session wakes the paused job before manual unlock');
insert into public.cash_count_sessions(id,location_id,cutoff_at,expires_at,started_by_user_id,started_by_name,started_by_phone)
values('dd170001-0000-4000-8000-000000000004','dd170001-0000-4000-8000-000000000002',
 statement_timestamp(),statement_timestamp()+interval '30 minutes','dd170001-0000-4000-8000-000000000001','Fixture','0899917171');
select private.process_rubber_queue_batch(20,'dd170001-0000-4000-8000-000000000002');
select extensions.is((select state from private.rubber_queue_jobs where client_temp_id='lock-fixture-13'),
 'paused','a woken job stays paused when a new count starts before the worker runs');
update public.cash_count_sessions set status='cancelled',ended_at=clock_timestamp()
where id='dd170001-0000-4000-8000-000000000004';
select public.unlock_cash_count_overdue('dd170001-0000-4000-8000-000000000002');
select extensions.ok((select bool_and(next_attempt_at<=clock_timestamp()) from private.rubber_queue_jobs where state='paused' and location_id='dd170001-0000-4000-8000-000000000002'),'unlock wakes cash paused jobs immediately');
select private.process_rubber_queue_batch(20,'dd170001-0000-4000-8000-000000000002');
select extensions.is((select count(*) from private.rubber_queue_jobs where location_id='dd170001-0000-4000-8000-000000000002' and result->>'status'='synced'),4::bigint,'unlock completes all creates once');
select extensions.is((select count(*) from public.rubber_bills where location_id='dd170001-0000-4000-8000-000000000002'),4::bigint,'four effects only');
select extensions.ok(not has_function_privilege('authenticated','private.purchase_admitted_before_cash_lock(uuid)','execute'),'client cannot invoke exception');
select pg_temp.seed_branch_policy('dd170001-0000-4000-8000-000000000002','purchaseUi','{"dried_cassava":true}'::jsonb);
select set_config('request.headers','{"x-lanflow-product":"cassava"}',true);
select public.submit_rubber_queue(pg_temp.proposal(14)||'{"productType":"cassava"}'::jsonb);
select set_config('request.headers','{"x-lanflow-product":"dried_cassava"}',true);
select public.submit_rubber_queue(pg_temp.proposal(15)||'{"productType":"dried_cassava"}'::jsonb);
update public.cash_count_alert_members set unlocked_until=null,unlocked_at=null
where location_id='dd170001-0000-4000-8000-000000000002';
update private.rubber_queue_jobs set accepted_at=
 (private.cash_count_lock_state(location_id,clock_timestamp())->>'lockAt')::timestamptz-interval '1 second'
where client_temp_id in ('lock-fixture-14','lock-fixture-15');
select private.process_rubber_queue_batch(20,'dd170001-0000-4000-8000-000000000002');
select extensions.is((select result->>'status' from private.rubber_queue_jobs where client_temp_id='lock-fixture-14'),'synced','cassava pre-lock create uses its protected product and exception');
select extensions.is((select result->>'status' from private.rubber_queue_jobs where client_temp_id='lock-fixture-15'),'synced','dried cassava pre-lock create uses its protected product and exception');
select set_config('request.headers','{}',true);
select public.submit_rubber_queue(pg_temp.proposal(n)) from generate_series(20,22) n;
select private.process_rubber_queue_batch(20,'dd170001-0000-4000-8000-000000000002');
select extensions.is((select count(*) from private.rubber_queue_jobs where client_temp_id in
 ('lock-fixture-20','lock-fixture-21','lock-fixture-22') and state='paused' and attempts=1),3::bigint,
 'three post-lock creates pause once instead of repeatedly consuming attempts');
select public.unlock_cash_count_overdue('dd170001-0000-4000-8000-000000000002');
select private.process_rubber_queue_batch(20,'dd170001-0000-4000-8000-000000000002');
select extensions.is((select count(*) from private.rubber_queue_jobs where client_temp_id in
 ('lock-fixture-20','lock-fixture-21','lock-fixture-22') and result->>'status'='synced' and attempts=2),3::bigint,
 'all three finish after unlock without waiting for recovery');
select extensions.is((select count(*) from public.rubber_bills where location_id='dd170001-0000-4000-8000-000000000002'),9::bigint,
 'every create has one effect after the simulated locked queue drains');
select * from extensions.finish();
rollback;
