begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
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
create temporary table individual_input as select '{"profileId":"ba010000-0000-4000-8000-000000000002","days":[{"date":"2020-01-01","locationId":"ba020000-0000-4000-8000-000000000001"},{"date":"2020-01-02","locationId":"ba020000-0000-4000-8000-000000000002"}],"branches":[{"locationId":"ba020000-0000-4000-8000-000000000001","rate":0.03,"countRate":10,"lossTarget":2,"ageTarget":4,"lossWeight":70,"ageWeight":30},{"locationId":"ba020000-0000-4000-8000-000000000002","rate":0.04,"countRate":15,"lossTarget":2,"ageTarget":3,"lossWeight":50,"ageWeight":50}]}'::jsonb input;
create temporary table individual_preview as select public.preview_individual_bonus(input) result from individual_input;
select extensions.ok((result->>'canConfirm')::boolean,'ready history including zero loss can confirm') from individual_preview;
select extensions.is((result->'branches'->0->>'weight')::numeric,1000::numeric,'only selected bill weight, not entire REX') from individual_preview;
select extensions.is((result->'branches'->1->>'weight')::numeric,500::numeric,'half day halves purchase weight') from individual_preview;
select extensions.is((result->'branches'->0->>'ageActual')::numeric,4::numeric,'official age per selected bill, not whole-export 99h') from individual_preview;
select extensions.is((result->'branches'->0->>'countDays')::integer,1,'two count receipts on same day capped') from individual_preview;
select extensions.is((result->'branches'->1->>'countAmount')::numeric,15::numeric,'half-day completed count gets full day rate') from individual_preview;
select extensions.is((result->>'amount')::numeric,77::numeric,'A 30+10, B 22+15 = 77') from individual_preview;
select extensions.lives_ok($$select public.confirm_individual_bonus('ba080000-0000-4000-8000-000000000001',i.input,p.result->>'fingerprint') from individual_input i,individual_preview p$$,'atomic confirmation');
select extensions.is((select count(*) from private.individual_bonus_days where profile_id='ba010000-0000-4000-8000-000000000002'),2::bigint,'all branch days saved');
select extensions.lives_ok($$select public.confirm_individual_bonus('ba080000-0000-4000-8000-000000000001',i.input,p.result->>'fingerprint') from individual_input i,individual_preview p$$,'exact replay works after day consumption');
select extensions.ok(not (public.preview_individual_bonus(input)->>'canConfirm')::boolean,'same employee days unavailable') from individual_input;
select extensions.ok((public.preview_individual_bonus(jsonb_set(input,'{profileId}','"ba010000-0000-4000-8000-000000000003"'))->>'canConfirm')::boolean,'different employee may reuse every bill and REX') from individual_input;
select extensions.throws_like($$select public.set_rubber_export_sold_out('ba030000-0000-4000-8000-000000000001',false)$$,'%BONUS_HISTORY_LOCKED:%','REX history protected');
select extensions.lives_ok($$select public.delete_individual_bonus('ba080000-0000-4000-8000-000000000001')$$,'delete releases only this result');
select extensions.throws_like($$select public.confirm_individual_bonus('ba080000-0000-4000-8000-000000000001',i.input,p.result->>'fingerprint') from individual_input i,individual_preview p$$,'%ถูกลบแล้ว%','retry never resurrects deleted result');
select extensions.ok((public.preview_individual_bonus(input)->>'canConfirm')::boolean,'deleted employee days available again') from individual_input;
select extensions.is(private.individual_bonus_tier(5),10::numeric,'exact +5');
select extensions.is(private.individual_bonus_tier(-5),(-10)::numeric,'exact -5');
select extensions.is(private.individual_bonus_tier(20),20::numeric,'exact +20');
select extensions.is(private.individual_bonus_tier(-20),(-20)::numeric,'exact -20');
select extensions.is(private.individual_bonus_tier(4.999),0::numeric,'no rounded scoring');
select extensions.is(jsonb_array_length(public.get_individual_bonus_context('ba010000-0000-4000-8000-000000000002','2020-01')->'calendar'),31,'context calendar uses real month');
select extensions.throws_like($$select private.individual_bonus_input('{"days":[],"branches":[]}')$$,'%BONUS_INVALID:%','missing employee rejected');
select extensions.throws_like($$select private.individual_bonus_input(jsonb_set(input,'{days}',(input->'days')||(input->'days'))) from individual_input$$,'%หนึ่งวัน%','duplicate date invalid across all locations');
select extensions.throws_like($$select private.individual_bonus_input(input||'{"finalAmount":999}'::jsonb) from individual_input$$,'%BONUS_INVALID:%','SQL rejects override input');
create temporary table empty_input as select jsonb_build_object('profileId',input->'profileId',
 'days',jsonb_build_array(jsonb_build_object('date','2020-01-04','locationId','ba020000-0000-4000-8000-000000000001')),
 'branches',jsonb_build_array(input->'branches'->0)) input from individual_input;
select extensions.is((public.preview_individual_bonus(input)->>'amount')::numeric,0::numeric,'complete zero purchase day never divides by zero') from empty_input;
select extensions.ok((public.preview_individual_bonus(input)->>'canConfirm')::boolean,'known zero is usable') from empty_input;
insert into private.branch_bonus_source_gaps(location_id,business_date,kind) values('ba020000-0000-4000-8000-000000000001','2020-01-04','purchase');
select extensions.ok(not (public.preview_individual_bonus(input)->>'canConfirm')::boolean,'unknown coverage is not known zero') from empty_input;
delete from private.branch_bonus_source_gaps where location_id='ba020000-0000-4000-8000-000000000001';
select public.set_rubber_export_sold_out('ba030000-0000-4000-8000-000000000001',false);
select extensions.ok(not (public.preview_individual_bonus(input)->>'canConfirm')::boolean,'unfinished REX blocks whole result') from individual_input;
select public.set_rubber_export_sold_out('ba030000-0000-4000-8000-000000000001',true);
create temporary table before_change as select public.preview_individual_bonus(input) result from individual_input;
delete from public.cash_counts where id='ba070000-0000-4000-8000-000000000003';
select extensions.throws_like($$select public.confirm_individual_bonus('ba080000-0000-4000-8000-000000000002',i.input,p.result->>'fingerprint') from individual_input i,before_change p$$,'%BONUS_SOURCE_CHANGED:%','deleted matching count forces review');
select extensions.is((select count(*) from public.individual_bonuses where id::text like 'ba080000%'),0::bigint,'stale confirms write nothing');
insert into public.time_payroll_attendance_exceptions(profile_id,work_date,status,created_by,updated_by)
values('ba010000-0000-4000-8000-000000000002','2020-01-20','OFF','ba010000-0000-4000-8000-000000000001','ba010000-0000-4000-8000-000000000001');
create temporary table before_unrelated as select public.preview_individual_bonus(input) result from individual_input;
update public.time_payroll_attendance_exceptions set status='HALF_DAY' where profile_id='ba010000-0000-4000-8000-000000000002' and work_date='2020-01-20';
select extensions.is(public.preview_individual_bonus(i.input)->>'fingerprint',p.result->>'fingerprint','unselected calendar date never invalidates bonus') from individual_input i,before_unrelated p;
create temporary table before_selected_change as select public.preview_individual_bonus(input) result from individual_input;
update public.time_payroll_attendance_exceptions set status='OFF' where profile_id='ba010000-0000-4000-8000-000000000002' and work_date='2020-01-02';
select extensions.throws_like($$select public.confirm_individual_bonus('ba080000-0000-4000-8000-000000000004',i.input,p.result->>'fingerprint') from individual_input i,before_selected_change p$$,'%BONUS_SOURCE_CHANGED:%','selected attendance change requires review');
update public.time_payroll_attendance_exceptions set status='HALF_DAY' where profile_id='ba010000-0000-4000-8000-000000000002' and work_date='2020-01-02';
create temporary table fixed_input as select i.input,public.preview_individual_bonus(i.input) result from individual_input i;
select public.confirm_individual_bonus('ba080000-0000-4000-8000-000000000005',input,result->>'fingerprint') from fixed_input;
create temporary table before_finance as select count(*) n from public.income_expense;
-- A newly synced original bill is in a different verified REX, after capture.
insert into public.rubber_bills(id,client_temp_id,local_bill_no,server_bill_no,sync_status,location_id,bill_no,bill_date,
 customer_name,bill_type,weight,rubber_value,average_price,deduction_total,net_total,created_by_user_id,created_by_name,created_by_phone,created_at)
select 'ba040000-0000-4000-8000-000000000004','IND-4','IND-4','IND-4','synced',location_id,'IND-4',bill_date,
 customer_name,bill_type,weight,rubber_value,average_price,deduction_total,net_total,created_by_user_id,created_by_name,created_by_phone,created_at
from public.rubber_bills where id='ba040000-0000-4000-8000-000000000001';
insert into public.rubber_bill_items(bill_id,item_type,sequence_no,weight_in,net_weight,price,total)
values('ba040000-0000-4000-8000-000000000004','weigh',1,1000,1000,10,10000);
insert into public.report_items(id,report_id,location_id,entity_type,entity_id,eligibility_at)
values('ba060000-0000-4000-8000-000000000004','ba050000-0000-4000-8000-000000000001','ba020000-0000-4000-8000-000000000001','rubber_bill','ba040000-0000-4000-8000-000000000004','2020-01-04Z');
insert into public.rubber_exports(id,export_no,export_date,sequence_no,location_id,status,original_weight_total,paid_total,rubber_value_total,
 average_price,current_weight,weight_loss_percent,work_rate,other_operating_cost,work_total,expense_destination,
 created_by_user_id,created_by_name,created_by_phone,verified_by_user_id,verified_by_name,verified_at,
 age_cutoff_at,average_age_hours,oldest_age_hours,estimated_age_item_count,created_at,sold_out_at,sold_out_by_user_id,sold_out_by_name)
select 'ba030000-0000-4000-8000-000000000004','REX-IND-4',export_date,4,location_id,status,1000,10000,10000,
 average_price,1000,0,work_rate,other_operating_cost,work_total,expense_destination,
 created_by_user_id,created_by_name,created_by_phone,verified_by_user_id,verified_by_name,verified_at,
 age_cutoff_at,96,96,0,created_at,sold_out_at,sold_out_by_user_id,sold_out_by_name
from public.rubber_exports where id='ba030000-0000-4000-8000-000000000001';
insert into public.rubber_export_items(export_id,location_id,source_report_item_id,source_bill_id,bill_date,bill_no,customer_name,
 eligibility_at,net_weight,paid_amount,rubber_value_amount,age_source_at,age_is_estimated)
select 'ba030000-0000-4000-8000-000000000004',location_id,'ba060000-0000-4000-8000-000000000004',id,bill_date,bill_no,customer_name,
 '2020-01-04Z',net_weight,net_total,rubber_value,created_at,false from public.rubber_bills where id='ba040000-0000-4000-8000-000000000004';
select extensions.is((public.get_individual_bonus('ba080000-0000-4000-8000-000000000005')->>'amount')::numeric,62::numeric,'late bill never changes saved amount');
select extensions.is((public.confirm_individual_bonus('ba080000-0000-4000-8000-000000000005',input,result->>'fingerprint')->>'amount')::numeric,62::numeric,'exact retry ignores later source commits') from fixed_input;
select public.delete_individual_bonus('ba080000-0000-4000-8000-000000000005');
select extensions.is((public.preview_individual_bonus(input)->'branches'->0->>'weight')::numeric,2000::numeric,'delete and recalculate includes late bill from another REX') from individual_input;
select extensions.is((public.preview_individual_bonus(input)->'branches'->0->>'lossActual')::numeric,1::numeric,'different REX loss weighted by selected bill quantities') from individual_input;
select extensions.is((public.preview_individual_bonus(input)->>'amount')::numeric,100.40::numeric,'branch rounding and sum use latest eligible sources') from individual_input;
select extensions.lives_ok($$select public.confirm_individual_bonus('ba080000-0000-4000-8000-000000000006',input,public.preview_individual_bonus(input)->>'fingerprint') from individual_input$$,'fresh identity can confirm latest complete sources');
select extensions.is((select count(*) from public.income_expense),(select n from before_finance),'confirm and delete never create financial rows');
select set_config('request.jwt.claim.sub','ba010000-0000-4000-8000-000000000003',true);
select extensions.throws_like($$select public.get_individual_bonus_context()$$,'%BONUS_FORBIDDEN:%','ordinary employee denied at DB boundary');
select set_config('request.jwt.claim.sub','ba010000-0000-4000-8000-000000000001',true);
select extensions.ok(not has_table_privilege('authenticated','private.individual_bonus_days','INSERT'),'cannot forge day claims');
set local role authenticated;
select extensions.lives_ok($$select public.get_individual_bonus_context('ba010000-0000-4000-8000-000000000002','2020-01')$$,'authenticated manager may invoke public context');
select extensions.throws_like($$insert into public.individual_bonuses(id,profile_id,snapshot,created_by) values(gen_random_uuid(),'ba010000-0000-4000-8000-000000000002','{}','ba010000-0000-4000-8000-000000000001')$$,'%permission denied%','manager cannot bypass atomic RPC with direct writes');
reset role;
select set_config('request.jwt.claim.sub','ba010000-0000-4000-8000-000000000003',true);
set local role authenticated;
select extensions.throws_like($$select public.get_individual_bonus_context()$$,'%BONUS_FORBIDDEN:%','authenticated ordinary user denied');
select extensions.is((select count(*) from public.individual_bonuses),0::bigint,'ordinary user RLS hides results');
reset role;
select * from extensions.finish();
rollback;
