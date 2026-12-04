begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
update public.rubber_bill_approval_settings set central_price=0,configured_price=0,central_price_revision=1 where product_type='dried_cassava';
-- BEGIN INDIVIDUAL FIXTURE
-- Synthetic fixture only. Run inside a rolled-back test or disposable test DB.
insert into public.locations(id,name,code) values
 ('ba020000-0000-4000-8000-000000000001','Individual A','INA'),('ba020000-0000-4000-8000-000000000002','Individual B','INB');
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features) values
 ('ba010000-0000-4000-8000-000000000001','0899111101','Individual manager','admin',true,true),
 ('ba010000-0000-4000-8000-000000000002','0899111102','Individual employee','user',true,false),
 ('ba010000-0000-4000-8000-000000000003','0899111103','Other employee','user',true,false);
insert into public.user_locations(user_id,location_id,is_primary)
select id,'ba020000-0000-4000-8000-000000000001',true from public.profiles where id::text like 'ba010000%';
insert into public.time_payroll_active_periods(profile_id,start_on,end_on,created_by,updated_by)
select id,'2020-01-01','2020-01-31','ba010000-0000-4000-8000-000000000001','ba010000-0000-4000-8000-000000000001'
from public.profiles where id::text like 'ba010000%';
insert into public.time_payroll_attendance_exceptions(profile_id,work_date,status,created_by,updated_by)
values('ba010000-0000-4000-8000-000000000002','2020-01-02','HALF_DAY','ba010000-0000-4000-8000-000000000001','ba010000-0000-4000-8000-000000000001');
insert into public.rubber_bills(id,client_temp_id,local_bill_no,server_bill_no,sync_status,location_id,bill_no,bill_date,
 customer_name,bill_type,weight,rubber_value,average_price,deduction_total,net_total,created_by_user_id,created_by_name,created_by_phone,created_at)
select ('ba040000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'IND-'||n,'IND-'||n,'IND-'||n,'synced',
 case when n=2 then 'ba020000-0000-4000-8000-000000000002'::uuid else 'ba020000-0000-4000-8000-000000000001'::uuid end,
 'IND-'||n,case when n=1 then '2020-01-01'::date when n=2 then '2020-01-02'::date else '2020-01-03'::date end,
 'Synthetic','ยางก้อนถ้วย',case when n=3 then 9000 else 1000 end,case when n=3 then 90000 else 10000 end,10,0,
 case when n=3 then 90000 else 10000 end,'ba010000-0000-4000-8000-000000000001','Synthetic','0899111101',
 case when n=1 then '2020-01-01Z'::timestamptz when n=2 then '2020-01-02Z'::timestamptz else '2020-01-03Z'::timestamptz end
from generate_series(1,3) n;
insert into public.rubber_bill_items(bill_id,item_type,sequence_no,weight_in,net_weight,price,total)
select id,'weigh',1,weight,weight,10,weight*10 from public.rubber_bills where id::text like 'ba040000%';
insert into public.report_batches(id,report_no,report_date,sequence_no,location_id,cutoff_at,created_by_user_id,created_by_name,created_by_phone)
select ('ba050000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'R-IND-'||n,'2020-01-04',1,
 ('ba020000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'2020-01-04Z','ba010000-0000-4000-8000-000000000001','Synthetic','0899111101'
from generate_series(1,2) n;
insert into public.report_items(id,report_id,location_id,entity_type,entity_id,eligibility_at)
select ('ba060000-0000-4000-8000-'||right(id::text,12))::uuid,
 case when location_id='ba020000-0000-4000-8000-000000000002' then 'ba050000-0000-4000-8000-000000000002'::uuid else 'ba050000-0000-4000-8000-000000000001'::uuid end,
 location_id,'rubber_bill',id,'2020-01-04Z' from public.rubber_bills where id::text like 'ba040000%';
insert into public.rubber_exports(id,export_no,export_date,sequence_no,location_id,status,original_weight_total,paid_total,rubber_value_total,
 average_price,current_weight,weight_loss_percent,work_rate,other_operating_cost,work_total,expense_destination,
 created_by_user_id,created_by_name,created_by_phone,verified_by_user_id,verified_by_name,verified_at,
 age_cutoff_at,average_age_hours,oldest_age_hours,estimated_age_item_count,created_at,sold_out_at,sold_out_by_user_id,sold_out_by_name)
select ('ba030000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'REX-IND-'||n,'2020-01-04',1,
 ('ba020000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'verified',case when n=1 then 10000 else 1000 end,
 10000,10000,10,case when n=1 then 9800 else 1000 end,case when n=1 then 2 else 0 end,0,0,0,'branch',
 'ba010000-0000-4000-8000-000000000001','Synthetic','0899111101','ba010000-0000-4000-8000-000000000001','Synthetic','2020-01-05Z',
 '2020-01-05Z',99,99,0,'2020-01-04Z','2020-01-05Z','ba010000-0000-4000-8000-000000000001','Synthetic'
from generate_series(1,2) n;
insert into public.rubber_export_items(export_id,location_id,source_report_item_id,source_bill_id,bill_date,bill_no,customer_name,
 eligibility_at,net_weight,paid_amount,rubber_value_amount,age_source_at,age_is_estimated)
select ('ba030000-0000-4000-8000-'||right(location_id::text,12))::uuid,location_id,('ba060000-0000-4000-8000-'||right(id::text,12))::uuid,
 id,bill_date,bill_no,'Synthetic','2020-01-04Z',net_weight,net_total,rubber_value,created_at,false
from public.rubber_bills where id::text like 'ba040000%';
insert into public.cash_count_sessions(id,location_id,cutoff_at,expires_at,status,started_by_user_id,started_by_name,started_by_phone,ended_at)
select ('ba090000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 case when n<=2 then 'ba020000-0000-4000-8000-000000000001'::uuid else 'ba020000-0000-4000-8000-000000000002'::uuid end,
 '2020-01-01Z','2020-01-01T00:30Z','submitted','ba010000-0000-4000-8000-000000000002','Synthetic','0899111102','2020-01-01Z'
 from generate_series(1,3) n;
insert into public.cash_counts(id,session_id,location_id,cutoff_at,actual_counts,actual_total,difference_total,formula_version,status,
 created_by_user_id,created_by_name,created_by_phone,count_no,system_balance,account_balance,counted_total,created_at)
select ('ba070000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 ('ba090000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 case when n<=2 then 'ba020000-0000-4000-8000-000000000001'::uuid else 'ba020000-0000-4000-8000-000000000002'::uuid end,
 '2020-01-01Z','{"1":0,"2":0,"5":0,"10":0,"20":0,"50":0,"100":0,"500":0,"1000":0}',0,0,'test','active',
 'ba010000-0000-4000-8000-000000000002','Same name','0899111102','CNT-IND-'||n,0,0,0,
 case when n<=2 then '2020-01-01Z'::timestamptz else '2020-01-02Z'::timestamptz end from generate_series(1,3) n;
set constraints all immediate;


-- END INDIVIDUAL FIXTURE

select set_config('request.jwt.claim.sub','ba010000-0000-4000-8000-000000000001',true);
select set_config('request.headers','{"x-lanflow-product":"dried_cassava"}',true);
select public.save_rubber_central_price(2,1);
insert into public.rubber_bills(id,client_temp_id,local_bill_no,server_bill_no,sync_status,location_id,bill_no,bill_date,
 customer_name,bill_type,weight,rubber_value,average_price,deduction_total,net_total,created_by_user_id,created_by_name,created_by_phone,created_at)
select 'ba040000-0000-4000-8000-000000000010','CASSAVA-10','CASSAVA-10','CASSAVA-10','synced',location_id,'CASSAVA-10',bill_date,
 customer_name,bill_type,weight,rubber_value,average_price,deduction_total,net_total,created_by_user_id,created_by_name,created_by_phone,created_at
from public.rubber_bills where id='ba040000-0000-4000-8000-000000000001';
insert into public.rubber_bill_items(bill_id,item_type,sequence_no,weight_in,net_weight,price,total)
values('ba040000-0000-4000-8000-000000000010','weigh',1,1000,1000,10,10000);
insert into public.report_items(id,report_id,location_id,entity_type,entity_id,eligibility_at)
values('ba060000-0000-4000-8000-000000000010','ba050000-0000-4000-8000-000000000001','ba020000-0000-4000-8000-000000000001','rubber_bill','ba040000-0000-4000-8000-000000000010','2020-01-04Z');
insert into public.rubber_exports(id,export_no,export_date,sequence_no,location_id,status,original_weight_total,paid_total,rubber_value_total,
 average_price,current_weight,weight_loss_percent,work_rate,other_operating_cost,work_total,expense_destination,
 created_by_user_id,created_by_name,created_by_phone,verified_by_user_id,verified_by_name,verified_at,
 age_cutoff_at,average_age_hours,oldest_age_hours,estimated_age_item_count,created_at,sold_out_at,sold_out_by_user_id,sold_out_by_name)
select 'ba030000-0000-4000-8000-000000000010','REX-CASSAVA-10',export_date,10,location_id,status,1000,10000,10000,
 average_price,980,2,work_rate,other_operating_cost,work_total,expense_destination,
 created_by_user_id,created_by_name,created_by_phone,verified_by_user_id,verified_by_name,verified_at,
 age_cutoff_at,96,96,0,created_at,sold_out_at,sold_out_by_user_id,sold_out_by_name
from public.rubber_exports where id='ba030000-0000-4000-8000-000000000001';
insert into public.rubber_export_items(export_id,location_id,source_report_item_id,source_bill_id,bill_date,bill_no,customer_name,
 eligibility_at,net_weight,paid_amount,rubber_value_amount,age_source_at,age_is_estimated)
select 'ba030000-0000-4000-8000-000000000010',location_id,'ba060000-0000-4000-8000-000000000010',id,bill_date,bill_no,customer_name,
 '2020-01-04Z',net_weight,net_total,rubber_value,created_at,false from public.rubber_bills where id='ba040000-0000-4000-8000-000000000010';
select set_config('request.headers','{}',true);
create temp table product_bonus_input as select '{"profileId":"ba010000-0000-4000-8000-000000000002","days":[{"date":"2020-01-01","locationId":"ba020000-0000-4000-8000-000000000001"}],"branches":[{"locationId":"ba020000-0000-4000-8000-000000000001","rate":0.03,"countRate":10,"lossTarget":2,"ageTarget":4,"lossWeight":70,"ageWeight":30,"dried_cassava":{"rate":0.10,"lossTarget":2,"ageTarget":4,"lossWeight":70,"ageWeight":30}}]}'::jsonb input;
create temp table product_bonus_preview as select public.preview_individual_bonus(input) result from product_bonus_input;
select extensions.is(result->>'formulaVersion','individual-bonus-products-v2','new formula identifies combined products') from product_bonus_preview;
select extensions.ok((result->>'canConfirm')::boolean,'both products ready can confirm together') from product_bonus_preview;
select extensions.is((result->>'amount')::numeric,140::numeric,'rubber 30 + dried_cassava 100 + one daily count 10') from product_bonus_preview;
select extensions.is((result#>>'{branches,0,weight}')::numeric,2000::numeric,'automatically includes all actual purchases of both products') from product_bonus_preview;
select extensions.is((result#>>'{branches,0,countAmount}')::numeric,10::numeric,'count bonus is never duplicated by product') from product_bonus_preview;
select extensions.is(jsonb_array_length(result#>'{branches,0,purchases}'),2,'both authoritative source bills are present') from product_bonus_preview;
select extensions.is((result#>>'{branches,0,products,0,rubberAmount}')::numeric,30::numeric,'rubber keeps its own rate') from product_bonus_preview;
select extensions.is((result#>>'{branches,0,products,2,rubberAmount}')::numeric,100::numeric,'dried_cassava has its independent rate') from product_bonus_preview;
select extensions.ok(not (public.preview_individual_bonus(jsonb_set(input,'{branches,0}',(input#>'{branches,0}')-'dried_cassava'))->>'canConfirm')::boolean,'old client cannot silently omit actual dried_cassava sources/settings') from product_bonus_input;
select extensions.lives_ok($$select public.confirm_individual_bonus('ba080000-0000-4000-8000-000000000010',input,result->>'fingerprint') from product_bonus_input,product_bonus_preview$$,'combined confirmation uses existing atomic day claim');
select extensions.lives_ok($$select public.confirm_individual_bonus('ba080000-0000-4000-8000-000000000010',input,result->>'fingerprint') from product_bonus_input,product_bonus_preview$$,'combined confirmation replay is stable');
select public.delete_individual_bonus('ba080000-0000-4000-8000-000000000010');
savepoint pending_cassava;
update public.rubber_exports set sold_out_at=null,sold_out_by_user_id=null,sold_out_by_name=null where id='ba030000-0000-4000-8000-000000000010';
select extensions.ok(not (public.preview_individual_bonus(input)->>'canConfirm')::boolean,'dried_cassava pending history blocks the whole result') from product_bonus_input;
rollback to pending_cassava;
select extensions.throws_like($$update public.rubber_export_items set export_id='ba030000-0000-4000-8000-000000000001' where source_bill_id='ba040000-0000-4000-8000-000000000010'$$,'PURCHASE_PRODUCT_MISMATCH','cross-product export item is rejected');
select extensions.is((private.calculate_dashboard_summary('ba020000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,-110000::numeric,'shared cash reflects rubber and dried_cassava purchases exactly once');
select extensions.is((private.calculate_dashboard_summary('ba020000-0000-4000-8000-000000000001')->>'rubberInventoryWeight')::numeric,0::numeric,'rubber inventory excludes dried_cassava');
select extensions.is((private.calculate_dashboard_summary('ba020000-0000-4000-8000-000000000001')#>>'{dried_cassava,rubberInventoryWeight}')::numeric,0::numeric,'dried_cassava inventory uses its own original export weights');
select extensions.is(jsonb_array_length(public.get_income_expense_feed('ba020000-0000-4000-8000-000000000001','2020-01-01','2020-01-01')->'rows'),2,'shared daily feed has one row per product');
select extensions.is((select sum((v->>'cost')::numeric) from jsonb_array_elements(public.get_income_expense_feed('ba020000-0000-4000-8000-000000000001','2020-01-01','2020-01-01')->'rows') v),20000::numeric,'separate display rows preserve the shared cash total');
select set_config('request.headers','{"x-lanflow-product":"dried_cassava"}',true);
set constraints all deferred;
select extensions.lives_ok($$select public.create_rubber_weight_alert_group(array['ba020000-0000-4000-8000-000000000001'::uuid],10)$$,'configure shared weight group through dried_cassava context');
select set_config('request.headers','{}',true);
select extensions.throws_like($$select public.create_rubber_weight_alert_group(array['ba020000-0000-4000-8000-000000000001'::uuid],20)$$,
 'RUBBER_WEIGHT_ALERT_GROUP_BRANCH_CONFLICT:%','same branch cannot configure a duplicate rubber weight group');
select extensions.is((select count(*)::integer from jsonb_array_elements(public.list_rubber_weight_alert_groups()->'groups') g
 where (g->'locationIds') ? 'ba020000-0000-4000-8000-000000000001'),1,'selected branch appears in one shared weight group');
set constraints all immediate;

select set_config('request.headers','{"x-lanflow-product":"dried_cassava"}',true);
select extensions.is((public.get_rubber_bill_operational_feed_v2('ba020000-0000-4000-8000-000000000001')->'rows'->0->>'product_type'),'dried_cassava','feed serializes the persisted dried_cassava product');
select extensions.ok(not exists(select 1 from jsonb_array_elements(public.get_rubber_bill_operational_feed_v2('ba020000-0000-4000-8000-000000000001')->'rows') v where v->>'product_type'<>'dried_cassava'),'filtering happens before feed pagination');
create temp table product_wex as select public.create_export_vehicle_weigh_bill('ba020000-0000-4000-8000-000000000001',
 '[{"vehicleRegistration":"CP-1","inboundAt":"2020-01-06T01:00:00Z","inboundWeight":100,"outboundAt":"2020-01-06T02:00:00Z","outboundWeight":2100}]',
 array['ba030000-0000-4000-8000-000000000010'::uuid]) result;
select extensions.is((select product_type from public.export_vehicle_weigh_bills where id=(result->>'id')::uuid),'dried_cassava','WEX stores the selected product with matching export') from product_wex;
select extensions.throws_like($$select public.create_export_vehicle_weigh_bill('ba020000-0000-4000-8000-000000000001',
 '[{"vehicleRegistration":"CP-2","inboundAt":"2020-01-06T01:00:00Z","inboundWeight":100,"outboundAt":"2020-01-06T02:00:00Z","outboundWeight":21000}]',
 array['ba030000-0000-4000-8000-000000000001'::uuid])$$,'%WEX_REX_%','dried_cassava WEX cannot reserve rubber exports');
select set_config('request.headers','{}',true);
select extensions.throws_like($$select public.get_export_vehicle_weigh_bill_detail((select (result->>'id')::uuid from product_wex))$$,'WEX_PRODUCT_MISMATCH:%','unaware client cannot open a dried_cassava WEX as rubber');
select extensions.is(public.get_purchase_pending_approval_counts(array['ba020000-0000-4000-8000-000000000001'::uuid]) - 'byLocation','{"rubber":0,"cassava":0,"dried_cassava":0}'::jsonb,'one header query retains complete product counts alongside additive branch detail');

select extensions.is((select count(*)::integer from jsonb_array_elements(public.get_income_expense_operational_feed('ba020000-0000-4000-8000-000000000001')->'rows') v where v->>'relationSourceType'='rubber_bill_daily' and v->>'relationSourceDate'='2020-01-01'),2,'bounded live receive/pay feed separates both products before paging');
select extensions.is((select count(*)::integer from jsonb_array_elements(public.get_income_expense_operational_feed('ba020000-0000-4000-8000-000000000001','latest','มันแห้ง')->'rows') v where v->>'productType'='dried_cassava'),1,'live receive/pay search finds dried_cassava daily sources');
select extensions.ok(not exists(select 1 from jsonb_array_elements(public.get_income_expense_operational_feed('ba020000-0000-4000-8000-000000000001','latest','มันแห้ง')->'rows') v where v->>'productType'='rubber'),'dried_cassava search does not leak rubber daily sources');

select set_config('request.headers','{"x-lanflow-product":"dried_cassava"}',true);
update private.rubber_export_payment_control set enabled=true;
insert into public.rubber_exports(id,export_no,export_date,sequence_no,location_id,status,original_weight_total,
 paid_total,rubber_value_total,average_price,created_by_user_id,created_by_name,created_by_phone)
select ('ba030000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'REX-C-LIFE-'||n,current_date,n,
 'ba020000-0000-4000-8000-000000000001','draft',100,1000,1000,10,
 'ba010000-0000-4000-8000-000000000001','Synthetic','0899111101' from generate_series(20,21) n;
insert into public.rubber_bills(id,client_temp_id,local_bill_no,server_bill_no,sync_status,location_id,bill_no,bill_date,
 customer_name,bill_type,weight,rubber_value,average_price,deduction_total,net_total,created_by_user_id,created_by_name,created_by_phone,created_at)
select ('ba040000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'C-LIFE-'||n,'C-LIFE-'||n,'C-LIFE-'||n,'synced',location_id,'C-LIFE-'||n,bill_date,
 customer_name,bill_type,weight,rubber_value,average_price,deduction_total,net_total,created_by_user_id,created_by_name,created_by_phone,created_at
from public.rubber_bills cross join generate_series(20,21) n where id='ba040000-0000-4000-8000-000000000010';
insert into public.rubber_bill_items(bill_id,item_type,sequence_no,weight_in,net_weight,price,total)
select id,'weigh',1,weight,weight,average_price,rubber_value from public.rubber_bills where client_temp_id in('C-LIFE-20','C-LIFE-21');
insert into public.report_items(id,report_id,location_id,entity_type,entity_id,eligibility_at)
select ('ba060000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'ba050000-0000-4000-8000-000000000001',
 'ba020000-0000-4000-8000-000000000001','rubber_bill',('ba040000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'2020-01-04Z'
from generate_series(20,21) n;
insert into public.rubber_export_items(export_id,location_id,source_report_item_id,source_bill_id,bill_date,bill_no,customer_name,
 eligibility_at,net_weight,paid_amount,rubber_value_amount,age_source_at,age_is_estimated)
select ('ba030000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,location_id,
 ('ba060000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,('ba040000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,bill_date,bill_no,customer_name,
 eligibility_at,net_weight,paid_amount,rubber_value_amount,age_source_at,age_is_estimated
from public.rubber_export_items cross join generate_series(20,21) n where export_id='ba030000-0000-4000-8000-000000000010';
select extensions.lives_ok($$select public.verify_rubber_export_atomic('ba030000-0000-4000-8000-000000000020',90,0.5,0.25,'branch',1)$$,'dried_cassava verification creates existing payment lifecycle');
select extensions.is((select payment_status from public.rubber_export_payments where export_id='ba030000-0000-4000-8000-000000000020'),'pending','dried_cassava work waits for explicit payment');
select extensions.is((select count(*)::integer from private.rubber_export_financial_source where id='ba030000-0000-4000-8000-000000000020'),0,'pending dried_cassava work has no cash expense');
select extensions.lives_ok($$select public.confirm_rubber_export_payment('ba030000-0000-4000-8000-000000000020',1)$$,'dried_cassava payment confirmation succeeds');
select extensions.lives_ok($$select public.confirm_rubber_export_payment('ba030000-0000-4000-8000-000000000020',1)$$,'dried_cassava payment exact retry is idempotent');
select extensions.is((select work_total from private.rubber_export_financial_source where id='ba030000-0000-4000-8000-000000000020'),50.25::numeric,'dried_cassava cash recognizes paid work exactly once');
select extensions.is(public.get_rubber_export_payment_detail('ba030000-0000-4000-8000-000000000020')->>'productType','dried_cassava','shared payment reference identifies dried_cassava');
select extensions.lives_ok($$select public.receive_rubber_export('ba020000-0000-4000-8000-000000000002','ba030000-0000-4000-8000-000000000020')$$,'dried_cassava receives across branches through original export');
select extensions.ok((select product_type='dried_cassava' and net_total=0 and source_rubber_export_id is not null from public.rubber_bills where source_rubber_export_id='ba030000-0000-4000-8000-000000000020' and record_status='active'),'branch receipt preserves dried_cassava and zero new purchase payable');
select extensions.throws_like($$select public.receive_rubber_export('ba020000-0000-4000-8000-000000000002','ba030000-0000-4000-8000-000000000020')$$,'%','duplicate dried_cassava receipt cannot create new stock');
select public.verify_rubber_export_atomic('ba030000-0000-4000-8000-000000000021',90,0,0,null,1);
select extensions.lives_ok($$select public.receive_same_branch_yard_remainder('ba020000-0000-4000-8000-000000000001','ba030000-0000-4000-8000-000000000021',20)$$,'dried_cassava yard remainder uses existing return path');
select extensions.ok((select product_type='dried_cassava' and net_weight=20 and net_total=0 and customer_name='มันแห้งคงเหลือภายในสาขา' from public.rubber_bills where source_rubber_export_id='ba030000-0000-4000-8000-000000000021' and record_status='active'),'same-branch receipt retains product, weight and system label');
create temp table legacy_product_input as select '{"exportIds":["ba030000-0000-4000-8000-000000000010"],"excludedKeys":[],"excludedGroups":[],"rate":0.03,"metrics":{}}'::jsonb input;
select extensions.throws_like($$select public.preview_branch_bonus('ba020000-0000-4000-8000-000000000001',input) from legacy_product_input$$,'BONUS_INVALID: ใช้โบนัสรายบุคคล%','old bonus client cannot evaluate dried_cassava with its single rate');
insert into public.rubber_bills(id,client_temp_id,local_bill_no,server_bill_no,sync_status,location_id,bill_no,bill_date,
 customer_name,bill_type,weight,rubber_value,average_price,deduction_total,net_total,created_by_user_id,created_by_name,created_by_phone)
values('ba040000-0000-4000-8000-000000000099','C-LEGACY-FENCE','C-LEGACY-FENCE','C-LEGACY-FENCE','synced',
 'ba020000-0000-4000-8000-000000000001','C-LEGACY-FENCE','2020-01-04','Synthetic','weighing',1,2,2,0,2,
 'ba010000-0000-4000-8000-000000000001','Synthetic','0899111101');
select extensions.throws_like($$select public.preview_branch_bonus('ba020000-0000-4000-8000-000000000001',jsonb_set(input,'{exportIds}','["ba030000-0000-4000-8000-000000000001"]')) from legacy_product_input$$,'BONUS_INVALID: ช่วงนี้มีหัวมันและมันแห้ง%','old bonus cannot silently omit actual dried_cassava purchases in its period');
select * from extensions.finish();
rollback;
