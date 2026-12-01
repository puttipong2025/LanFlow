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
select extensions.is((result->'branches'->1->>'weight')::numeric,1000::numeric,'selected day uses full purchase weight regardless of half-day attendance') from individual_preview;
select extensions.is((result->'branches'->0->>'ageActual')::numeric,4::numeric,'official age per selected bill, not whole-export 99h') from individual_preview;
select extensions.is((result->'branches'->0->>'countDays')::integer,1,'two count receipts on same day capped') from individual_preview;
select extensions.is((result->'branches'->1->>'countAmount')::numeric,15::numeric,'completed selected-day count gets its branch day rate') from individual_preview;
select extensions.is((result->>'amount')::numeric,99::numeric,'A 30+10, B 44+15 = 99') from individual_preview;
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
select extensions.is(public.get_individual_bonus_context('ba010000-0000-4000-8000-000000000002','2020-01')->'calendar'->0->>'attendanceStatus','FULL','known regular workday remains full in calendar metadata');
select extensions.is(public.get_individual_bonus_context('ba010000-0000-4000-8000-000000000002','2020-01')->'calendar'->1->>'attendanceStatus','HALF_DAY','calendar reports selected employee half day');
select extensions.is(public.get_individual_bonus_context('ba010000-0000-4000-8000-000000000003','2020-01')->'calendar'->1->>'attendanceStatus','FULL','calendar never borrows another employee exception');
select extensions.ok(not exists(select 1 from jsonb_array_elements(public.get_individual_bonus_context('ba010000-0000-4000-8000-000000000002','2019-12')->'calendar') d where d->>'attendanceStatus'<>'NO_DATA'),'outside active periods has no attendance data');
select extensions.ok(not exists(select 1 from jsonb_array_elements(public.get_individual_bonus_context('ba010000-0000-4000-8000-000000000002','2099-01')->'calendar') d where d->>'attendanceStatus'<>'NO_DATA'),'future days have no completed attendance data');
select extensions.ok(not exists(select 1 from jsonb_array_elements(public.preview_individual_bonus(input)->'days') d where d ? 'attendanceStatus'),'display metadata never enters calculator snapshot') from individual_input;
savepoint attendance_badge;
update public.time_payroll_active_periods set end_on=null where profile_id='ba010000-0000-4000-8000-000000000002';
select extensions.ok(not exists(select 1 from jsonb_array_elements(public.get_individual_bonus_context('ba010000-0000-4000-8000-000000000002','2099-01')->'calendar') d where d->>'attendanceStatus'<>'NO_DATA'),'future attendance is unknown even inside an open active period');
update public.time_payroll_attendance_exceptions set status='OFF' where profile_id='ba010000-0000-4000-8000-000000000002' and work_date='2020-01-02';
select extensions.is(public.get_individual_bonus_context('ba010000-0000-4000-8000-000000000002','2020-01')->'calendar'->1->>'attendanceStatus','OFF','calendar displays current employee off-day data');
rollback to attendance_badge;
select extensions.throws_like($$select private.individual_bonus_input('{"days":[],"branches":[]}')$$,'%BONUS_INVALID:%','missing employee rejected');
select extensions.throws_like($$select private.individual_bonus_input(jsonb_set(input,'{days}',(input->'days')||(input->'days'))) from individual_input$$,'%หนึ่งวัน%','duplicate date invalid across all locations');
select extensions.throws_like($$select private.individual_bonus_input(input||'{"finalAmount":999}'::jsonb) from individual_input$$,'%BONUS_INVALID:%','SQL rejects override input');
create temporary table empty_input as select jsonb_build_object('profileId',input->'profileId',
 'days',jsonb_build_array(jsonb_build_object('date','2020-01-04','locationId','ba020000-0000-4000-8000-000000000001')),
 'branches',jsonb_build_array(input->'branches'->0)) input from individual_input;
select extensions.is((public.preview_individual_bonus(input)->>'amount')::numeric,0::numeric,'complete zero purchase day never divides by zero') from empty_input;
select extensions.ok((public.preview_individual_bonus(input)->>'canConfirm')::boolean,'known zero is usable') from empty_input;

savepoint independent_dates;
delete from public.time_payroll_active_periods where profile_id='ba010000-0000-4000-8000-000000000002';
select extensions.ok(not exists(select 1 from jsonb_array_elements(public.get_individual_bonus_context('ba010000-0000-4000-8000-000000000002','2020-01')->'calendar') d where d->>'attendanceStatus'<>'NO_DATA'),'employee without periods remains selectable with informational no-data labels');
select extensions.ok(exists(select 1 from jsonb_array_elements(public.get_individual_bonus_context()->'employees') p where p->>'id'='ba010000-0000-4000-8000-000000000002'),'active employee without payroll periods remains selectable');
update public.time_payroll_attendance_exceptions set status='OFF' where profile_id='ba010000-0000-4000-8000-000000000002' and work_date='2020-01-02';
select extensions.ok((public.preview_individual_bonus(input)->>'canConfirm')::boolean,'off day without payroll period can be selected') from individual_input;
select extensions.is((public.preview_individual_bonus(input)->'branches'->1->>'weight')::numeric,1000::numeric,'off day uses the complete purchase quantity') from individual_input;
select extensions.ok(not exists(select 1 from jsonb_array_elements(public.get_individual_bonus_context('ba010000-0000-4000-8000-000000000002','2020-01')->'calendar') d where d ? 'status' or d ? 'factor'),'calendar metadata never adds eligibility statuses or day factors');
select extensions.ok((public.preview_individual_bonus(jsonb_set(input,'{days}',jsonb_build_array(jsonb_build_object('date','2099-01-01','locationId','ba020000-0000-4000-8000-000000000001')))) ->>'canConfirm')::boolean,'future valid date with known-zero sources is selectable') from empty_input;
rollback to independent_dates;
savepoint legacy_snapshot;
insert into public.individual_bonuses(id,profile_id,snapshot,created_by) values('ba080000-0000-4000-8000-000000000090','ba010000-0000-4000-8000-000000000002','{"formulaVersion":"individual-bonus-v1","amount":77,"days":[{"date":"2020-01-02","status":"HALF_DAY","factor":0.5}]}','ba010000-0000-4000-8000-000000000001');
insert into private.individual_bonus_receipts select 'ba080000-0000-4000-8000-000000000090','ba010000-0000-4000-8000-000000000001',md5(jsonb_build_object('input',private.individual_bonus_input(input),'expected',repeat('a',32))::text),'ba080000-0000-4000-8000-000000000090' from individual_input;
select extensions.is((public.confirm_individual_bonus('ba080000-0000-4000-8000-000000000090',input,repeat('a',32))->>'amount')::numeric,77::numeric,'exact committed v1 receipt keeps old saved amount without recalculation') from individual_input;
select extensions.is(public.get_individual_bonus('ba080000-0000-4000-8000-000000000090')->'days'->0->>'factor','0.5','old saved day evidence remains unchanged');
rollback to legacy_snapshot;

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
select extensions.is(public.preview_individual_bonus(i.input)->>'fingerprint',p.result->>'fingerprint','selected payroll attendance change never invalidates bonus') from individual_input i,before_selected_change p;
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
select extensions.is((public.get_individual_bonus('ba080000-0000-4000-8000-000000000005')->>'amount')::numeric,84::numeric,'late bill never changes saved amount');
select extensions.is((public.confirm_individual_bonus('ba080000-0000-4000-8000-000000000005',input,result->>'fingerprint')->>'amount')::numeric,84::numeric,'exact retry ignores later source commits') from fixed_input;
select public.delete_individual_bonus('ba080000-0000-4000-8000-000000000005');
select extensions.is((public.preview_individual_bonus(input)->'branches'->0->>'weight')::numeric,2000::numeric,'delete and recalculate includes late bill from another REX') from individual_input;
select extensions.is((public.preview_individual_bonus(input)->'branches'->0->>'lossActual')::numeric,1::numeric,'different REX loss weighted by selected bill quantities') from individual_input;
select extensions.is((public.preview_individual_bonus(input)->>'amount')::numeric,122.40::numeric,'branch rounding and sum use latest eligible sources') from individual_input;
select extensions.lives_ok($$select public.confirm_individual_bonus('ba080000-0000-4000-8000-000000000006',input,public.preview_individual_bonus(input)->>'fingerprint') from individual_input$$,'fresh identity can confirm latest complete sources');
select extensions.is((select count(*) from public.income_expense),(select n from before_finance),'confirm and delete never create financial rows');

-- Two valid REX ratios yield exactly 0.0095% loss at the +5% boundary.
savepoint exact_loss_boundary;
insert into public.rubber_bills(id,client_temp_id,local_bill_no,server_bill_no,sync_status,location_id,bill_no,bill_date,
 customer_name,bill_type,weight,rubber_value,average_price,deduction_total,net_total,created_by_user_id,created_by_name,created_by_phone,created_at)
select ('ba040000-0000-4000-8000-'||lpad((90+n)::text,12,'0'))::uuid,'BOUND-'||n,'BOUND-'||n,'BOUND-'||n,'synced',
 'ba020000-0000-4000-8000-000000000001','BOUND-'||n,case when n<=2 then '2020-01-06'::date else '2020-01-07'::date end,
 'Synthetic boundary','ยางก้อนถ้วย',w,w*10,10,0,w*10,'ba010000-0000-4000-8000-000000000001','Synthetic','0899111101',
 case when n<=2 then '2020-01-06Z'::timestamptz else '2020-01-07Z'::timestamptz end
from (values(1,201),(2,119),(3,29799),(4,69881)) v(n,w);
insert into public.rubber_bill_items(bill_id,item_type,sequence_no,weight_in,net_weight,price,total)
select id,'weigh',1,weight,weight,10,weight*10 from public.rubber_bills where id::text like 'ba040000%' and client_temp_id like 'BOUND-%';
insert into public.report_batches(id,report_no,report_date,sequence_no,location_id,cutoff_at,created_by_user_id,created_by_name,created_by_phone)
values('ba050000-0000-4000-8000-000000000090','R-BOUND','2020-01-08',90,'ba020000-0000-4000-8000-000000000001','2020-01-08Z','ba010000-0000-4000-8000-000000000001','Synthetic','0899111101');
insert into public.report_items(id,report_id,location_id,entity_type,entity_id,eligibility_at)
select ('ba060000-0000-4000-8000-'||right(id::text,12))::uuid,'ba050000-0000-4000-8000-000000000090',location_id,'rubber_bill',id,'2020-01-08Z'
from public.rubber_bills where client_temp_id like 'BOUND-%' and id::text like 'ba040000%';
insert into public.rubber_exports(id,export_no,export_date,sequence_no,location_id,status,original_weight_total,paid_total,rubber_value_total,
 average_price,current_weight,weight_loss_percent,work_rate,other_operating_cost,work_total,expense_destination,
 created_by_user_id,created_by_name,created_by_phone,verified_by_user_id,verified_by_name,verified_at,
 age_cutoff_at,average_age_hours,oldest_age_hours,estimated_age_item_count,created_at,sold_out_at,sold_out_by_user_id,sold_out_by_name)
select ('ba030000-0000-4000-8000-'||lpad((90+n)::text,12,'0'))::uuid,'REX-BOUND-'||n,'2020-01-08',90+n,
 'ba020000-0000-4000-8000-000000000001','verified',original,original*10,original*10,10,original-lost,lost/original*100,0,0,0,'branch',
 'ba010000-0000-4000-8000-000000000001','Synthetic','0899111101','ba010000-0000-4000-8000-000000000001','Synthetic','2020-01-09Z',
 '2020-01-09Z',72,72,0,'2020-01-08Z','2020-01-09Z','ba010000-0000-4000-8000-000000000001','Synthetic'
from (values(1,30000::numeric,2::numeric),(2,70000::numeric,10::numeric)) v(n,original,lost);
insert into public.rubber_export_items(export_id,location_id,source_report_item_id,source_bill_id,bill_date,bill_no,customer_name,
 eligibility_at,net_weight,paid_amount,rubber_value_amount,age_source_at,age_is_estimated)
select ('ba030000-0000-4000-8000-'||lpad(case when client_temp_id in('BOUND-1','BOUND-3') then '91' else '92' end,12,'0'))::uuid,
 location_id,('ba060000-0000-4000-8000-'||right(id::text,12))::uuid,id,bill_date,bill_no,customer_name,
 '2020-01-08Z',net_weight,net_total,rubber_value,created_at,false
from public.rubber_bills where client_temp_id like 'BOUND-%' and id::text like 'ba040000%';
create temporary table exact_boundary_preview as select public.preview_individual_bonus(jsonb_build_object('profileId','ba010000-0000-4000-8000-000000000002',
 'days',jsonb_build_array(jsonb_build_object('date','2020-01-06','locationId','ba020000-0000-4000-8000-000000000001')),
 'branches',jsonb_build_array(jsonb_build_object('locationId','ba020000-0000-4000-8000-000000000001','rate',1,'countRate',0,'lossTarget',0.01,'ageTarget',0,'lossWeight',100,'ageWeight',0)))) v;
select (v->'branches'->0->>'lossAdjustment')::numeric exact_loss_adjustment,(v->>'amount')::numeric exact_loss_amount,(v->>'canConfirm')::boolean exact_loss_ready from exact_boundary_preview \gset
rollback to exact_loss_boundary;
select extensions.ok(:'exact_loss_ready'::boolean,'boundary fixture has complete, legitimate source evidence');
select extensions.is(:'exact_loss_adjustment'::numeric,10::numeric,'exact +5% loss boundary gets +10 even for repeating REX ratios');
select extensions.is(:'exact_loss_amount'::numeric,352::numeric,'exact loss boundary produces correct 352 baht total');
select extensions.is(private.individual_bonus_loss_tier(jsonb_build_array(
 jsonb_build_object('weight',a,'originalWeight',30000,'currentWeight',29998),
 jsonb_build_object('weight',b,'originalWeight',70000,'currentWeight',69990)),0.01,
 ((2::numeric/30000*100)*a+(10::numeric/70000*100)*b)/(a+b)),expected,label)
from (values
 (33::numeric,7::numeric,20::numeric,'exact +20 loss boundary'),
 (201,119,10,'exact +5 loss boundary'),
 (159,161,-10,'exact -5 loss boundary'),
 (3,7,-20,'exact -20 loss boundary'),
 (201.01,119,10,'slightly better than +5 retains +10'),
 (201,119.01,0,'slightly worse than +5 never rounds into +10'),
 (159.01,161,0,'slightly better than -5 never rounds into -10'),
 (159,161.01,-10,'slightly worse than -5 retains -10')) cases(a,b,expected,label);
select extensions.ok(not has_function_privilege('authenticated','private.individual_bonus_loss_tier(jsonb,numeric,numeric)','EXECUTE'),'exact-loss helper is not a public write/calculation bypass');
select extensions.ok(to_regprocedure('private.individual_bonus_day(uuid,date,timestamptz)') is null,'unused payroll-day helper removed after selected-date migration');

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
