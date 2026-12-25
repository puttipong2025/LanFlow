begin;
\ir support/branch-settings.inc
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
update public.rubber_bill_approval_settings set central_price=0,configured_price=0,central_price_revision=1 where product_type in('cassava','dried_cassava');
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
select set_config('request.headers','{"x-lanflow-product":"cassava"}',true);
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
select set_config('request.headers','{"x-lanflow-product":"dried_cassava"}',true);
select public.save_rubber_central_price(2,1);
insert into public.rubber_bills(id,client_temp_id,local_bill_no,server_bill_no,sync_status,location_id,bill_no,bill_date,
 customer_name,bill_type,weight,rubber_value,average_price,deduction_total,net_total,created_by_user_id,created_by_name,created_by_phone,created_at)
select 'ba040000-0000-4000-8000-000000000020','DRIED-10','DRIED-10','DRIED-10','synced',location_id,'DRIED-10',bill_date,
 customer_name,bill_type,weight,rubber_value,average_price,deduction_total,net_total,created_by_user_id,created_by_name,created_by_phone,created_at
from public.rubber_bills where id='ba040000-0000-4000-8000-000000000001';
insert into public.rubber_bill_items(bill_id,item_type,sequence_no,weight_in,net_weight,price,total)
values('ba040000-0000-4000-8000-000000000020','weigh',1,1000,1000,10,10000);
insert into public.report_items(id,report_id,location_id,entity_type,entity_id,eligibility_at)
values('ba060000-0000-4000-8000-000000000020','ba050000-0000-4000-8000-000000000001','ba020000-0000-4000-8000-000000000001','rubber_bill','ba040000-0000-4000-8000-000000000020','2020-01-04Z');
insert into public.rubber_exports(id,export_no,export_date,sequence_no,location_id,status,original_weight_total,paid_total,rubber_value_total,
 average_price,current_weight,weight_loss_percent,work_rate,other_operating_cost,work_total,expense_destination,
 created_by_user_id,created_by_name,created_by_phone,verified_by_user_id,verified_by_name,verified_at,
 age_cutoff_at,average_age_hours,oldest_age_hours,estimated_age_item_count,created_at,sold_out_at,sold_out_by_user_id,sold_out_by_name)
select 'ba030000-0000-4000-8000-000000000020','REX-DRIED-10',export_date,20,location_id,status,1000,10000,10000,
 average_price,980,2,work_rate,other_operating_cost,work_total,expense_destination,
 created_by_user_id,created_by_name,created_by_phone,verified_by_user_id,verified_by_name,verified_at,
 age_cutoff_at,96,96,0,created_at,sold_out_at,sold_out_by_user_id,sold_out_by_name
from public.rubber_exports where id='ba030000-0000-4000-8000-000000000001';
insert into public.rubber_export_items(export_id,location_id,source_report_item_id,source_bill_id,bill_date,bill_no,customer_name,
 eligibility_at,net_weight,paid_amount,rubber_value_amount,age_source_at,age_is_estimated)
select 'ba030000-0000-4000-8000-000000000020',location_id,'ba060000-0000-4000-8000-000000000020',id,bill_date,bill_no,customer_name,
 '2020-01-04Z',net_weight,net_total,rubber_value,created_at,false from public.rubber_bills where id='ba040000-0000-4000-8000-000000000020';
select set_config('request.headers','{}',true);
-- Forward contracts and legacy compatibility.
select extensions.is(public.get_purchase_product_capabilities()->>'driedCassavaReady','true','dried price readiness reported separately');
select extensions.is(private.purchase_daily_source_id('rubber','2020-01-01'),'2020-01-01','rubber daily ID unchanged');
select extensions.is(private.purchase_daily_source_id('cassava','2020-01-01'),'cassava:2020-01-01','head cassava daily ID unchanged');
select extensions.is(private.purchase_daily_source_id('dried_cassava','2020-01-01'),'dried_cassava:2020-01-01','dried daily ID unique');
select extensions.is((select show_dried_cassava_ui from public.locations where id='ba020000-0000-4000-8000-000000000001'),false,'new branches hide dried by default');
select pg_temp.save_purchase_ui_visibility('ba020000-0000-4000-8000-000000000001',true,true,0,true);
select pg_temp.save_purchase_ui_visibility('ba020000-0000-4000-8000-000000000001',false,true,1);
select extensions.is((select show_dried_cassava_ui from public.locations where id='ba020000-0000-4000-8000-000000000001'),true,'legacy four-argument save preserves dried flag');
select extensions.throws_like($$select pg_temp.save_purchase_ui_visibility('ba020000-0000-4000-8000-000000000001',true,true,1,false)$$,'%BRANCH_SETTINGS_CONFLICT%','stale revision cannot overwrite flags');
select extensions.throws_like($$update public.rubber_bills set product_type='rubber' where id='ba040000-0000-4000-8000-000000000020'$$,'%PURCHASE_PRODUCT_IMMUTABLE%','persisted dried product is immutable');
select extensions.throws_like($$update public.rubber_export_items set export_id='ba030000-0000-4000-8000-000000000001' where source_bill_id='ba040000-0000-4000-8000-000000000020'$$,'%PURCHASE_PRODUCT_MISMATCH%','dried cannot join rubber export');
select set_config('request.headers','{"x-lanflow-product":"dried_cassava"}',true);
select extensions.throws_like($$select private.assert_purchase_payload('{
  "productType":"dried_cassava","inputMethod":"ocr","operation":"create","clientTempId":"dried-ocr"}')$$,'%PURCHASE_OCR_NOT_SUPPORTED%','dried manual-only contract retained');
select set_config('request.headers','{}',true);
select extensions.is((private.calculate_dashboard_summary('ba020000-0000-4000-8000-000000000001')->>'netCashFlow')::numeric,-120000::numeric,'shared cash contains three purchases once');
select extensions.ok(jsonb_typeof(private.calculate_dashboard_summary('ba020000-0000-4000-8000-000000000001')->'dried_cassava')='object','dried metrics present');
select extensions.is((select count(*)::integer from jsonb_array_elements(public.get_income_expense_operational_feed('ba020000-0000-4000-8000-000000000001')->'rows') v
  where v->>'relationSourceType'='rubber_bill_daily' and v->>'relationSourceDate'='2020-01-01'),3,'bounded daily feed separates three products in the same branch/day');
select extensions.is((select count(*)::integer from jsonb_array_elements(public.get_income_expense_operational_feed('ba020000-0000-4000-8000-000000000001','latest','มันแห้ง')->'rows') v
  where v->>'productType'='dried_cassava'),1,'live daily search returns the dried source');
select extensions.ok(not exists(select 1 from jsonb_array_elements(public.get_income_expense_operational_feed('ba020000-0000-4000-8000-000000000001','latest','มันแห้ง')->'rows') v
  where v->>'productType' is distinct from 'dried_cassava'),'dried search never labels rubber or head as dried');

create temp table dried_input as select '{"profileId":"ba010000-0000-4000-8000-000000000002","days":[{"date":"2020-01-01","locationId":"ba020000-0000-4000-8000-000000000001"}],"branches":[{"locationId":"ba020000-0000-4000-8000-000000000001","rate":0.03,"countRate":10,"lossTarget":2,"ageTarget":4,"lossWeight":70,"ageWeight":30,"cassava":{"rate":0.1,"lossTarget":2,"ageTarget":4,"lossWeight":70,"ageWeight":30},"dried_cassava":{"rate":0.2,"lossTarget":2,"ageTarget":4,"lossWeight":70,"ageWeight":30}}]}'::jsonb input;
do $$ declare mask integer; p jsonb; expected numeric; begin
  for mask in 1..7 loop
    -- Select synthetic fixture subsets only; calculation/assertions run with all guards enabled.
    alter table public.rubber_bills disable trigger report_lock_rubber_bills;
    update public.rubber_bills set record_status=case when
      (product_type='rubber' and (mask&1)>0) or (product_type='cassava' and (mask&2)>0) or (product_type='dried_cassava' and (mask&4)>0)
      then 'active'::public.record_status else 'deleted'::public.record_status end where id in('ba040000-0000-4000-8000-000000000001','ba040000-0000-4000-8000-000000000010','ba040000-0000-4000-8000-000000000020');
    alter table public.rubber_bills enable trigger report_lock_rubber_bills;
    p:=public.preview_individual_bonus((select input from dried_input));
    expected:=10+case when (mask&1)>0 then 30 else 0 end+case when (mask&2)>0 then 100 else 0 end+case when (mask&4)>0 then 200 else 0 end;
    if not (p->>'canConfirm')::boolean or (p->>'amount')::numeric<>expected or (p#>>'{branches,0,countAmount}')::numeric<>10 then
      raise exception 'dried subset %: expected %, actual %',mask,expected,p;
    end if;
  end loop;
end $$;
select extensions.pass('all seven nonempty product subsets retain rates and one daily count');
create temp table dried_preview as select public.preview_individual_bonus(input) result from dried_input;
select extensions.is((result->>'amount')::numeric,340::numeric,'three independent bonus rates plus one daily count') from dried_preview;
select extensions.is(jsonb_array_length(result#>'{branches,0,purchases}'),3,'all three authoritative sources included') from dried_preview;
select extensions.ok(not(public.preview_individual_bonus(jsonb_set(input,'{branches,0}',(input#>'{branches,0}')-'dried_cassava'))->>'canConfirm')::boolean,'old input cannot omit actual dried settings') from dried_input;
select extensions.lives_ok($$select public.confirm_individual_bonus('ba080000-0000-4000-8000-000000000020',input,result->>'fingerprint') from dried_input,dried_preview$$,'combined dried confirmation succeeds');
select extensions.lives_ok($$select public.confirm_individual_bonus('ba080000-0000-4000-8000-000000000020',input,result->>'fingerprint') from dried_input,dried_preview$$,'dried exact receipt replay succeeds');
select extensions.is((select count(*)::integer from private.individual_bonus_days where bonus_id='ba080000-0000-4000-8000-000000000020'),1,'one employee/day claim for all products');
select public.delete_individual_bonus('ba080000-0000-4000-8000-000000000020');
alter table public.rubber_bills disable trigger report_lock_rubber_bills;
update public.rubber_bills set record_status='deleted' where product_type='dried_cassava' and id='ba040000-0000-4000-8000-000000000020';
alter table public.rubber_bills enable trigger report_lock_rubber_bills;
select extensions.is(public.preview_individual_bonus(input)->>'fingerprint',private.individual_bonus_calculate_before_dried(input,now())->>'fingerprint','legacy two-product preview fingerprint unchanged')
from (select jsonb_set(input,'{branches,0}',(input#>'{branches,0}')-'dried_cassava') input from dried_input) legacy;
select * from extensions.finish();
rollback;
