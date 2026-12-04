begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
insert into public.locations(id,name,code,is_active,show_kip_ui,kip_exchange_rate,kip_ui_revision) values
 ('74400000-0000-4000-8000-000000000001','Currency boundary fixture','KIPZ',true,true,999999,3);
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features) values
 ('74400000-0000-4000-8000-000000000002','0897440002','Currency boundary actor','admin',true,false),
 ('74400000-0000-4000-8000-000000000003','0897440003','Currency boundary manager','admin',true,true);
insert into public.user_locations(user_id,location_id,is_primary) values
 ('74400000-0000-4000-8000-000000000002','74400000-0000-4000-8000-000000000001',true);
insert into private.kip_rate_history(location_id,revision,rate,actor_id)
select '74400000-0000-4000-8000-000000000001',revision,rate,'74400000-0000-4000-8000-000000000003'
from (values(1,600),(2,999.9999),(3,999999)) v(revision,rate);
insert into public.income_expense_approval_settings(id) values(true) on conflict do nothing;
update public.income_expense_approval_settings set approval_min_amount=null,non_current_date_requires_approval=false;
update public.income_expense_approval_keywords set is_active=false;
select set_config('request.jwt.claim.sub','74400000-0000-4000-8000-000000000002',true);
create temp table boundary_command(payload jsonb,result jsonb);
insert into boundary_command(payload) values(jsonb_build_object('operation','create','expectedRevisionNo',0,'clientTempId','currency-one-kip',
 'idempotencyKey','create:currency-one-kip:0','locationId','74400000-0000-4000-8000-000000000001','recordStatus','active',
 'localBillNo','LOCAL-KIP-ZERO','txDate',(now() at time zone 'Asia/Bangkok')::date,'type','income','title','Native kip below one satang','cost',0,'billOption','รายรับ',
 'clientRecordedAt',now(),'clientCreatedAt',now(),'currencyPayment',jsonb_build_object('kind','direct','mode','kip','rate',999999,'rateRevision',3,
 'baht',0,'kip',1,'kipBeforeRounding',1,'roundingDifference',0)));
grant all on boundary_command to authenticated;
set local role authenticated;
update boundary_command set result=public.sync_income_expense(payload);
select extensions.is((select result->>'status' from boundary_command),'synced','positive actual kip may have zero rounded THB reference: '||(select result::text from boundary_command));
select extensions.is((select public.sync_income_expense(payload)->>'status' from boundary_command),'synced','tiny native amount replays once');
select extensions.is((select public.sync_income_expense((payload-'currencyPayment')||'{"clientTempId":"legacy-zero","idempotencyKey":"create:legacy-zero:0"}'::jsonb)->>'status' from boundary_command),'failed','ordinary legacy zero remains denied');
reset role;
select extensions.is((select cost from public.income_expense where client_temp_id='currency-one-kip'),0::numeric,'reference rounds to zero without inventing satang');
select extensions.is((private.calculate_dashboard_summary('74400000-0000-4000-8000-000000000001')->>'netCashFlowKip')::numeric,1::numeric,'tiny actual kip stays in canonical balance');
select extensions.is((private.income_expense_operational_row('74400000-0000-4000-8000-000000000001','actual',(select id from public.income_expense where client_temp_id='currency-one-kip'),null)#>>'{cashEffects,incomeKip}')::numeric,1::numeric,'tiny kip remains visible in operational feed');
select extensions.ok(private.validate_currency_payment('{"kind":"bill","mode":"baht","rate":600,"rateRevision":1,"baht":0,"kip":0,"kipBeforeRounding":0,"roundingDifference":0}',0,'74400000-0000-4000-8000-000000000001','income',true,null) is not null,'zero-price bill can explicitly reconcile prior payment to zero');
select extensions.is((private.validate_currency_payment('{"kind":"bill","mode":"kip","rate":999.9999,"rateRevision":2,"baht":0,"kip":999999900000,"kipBeforeRounding":999999899990,"roundingDifference":10}',999999999.99,'74400000-0000-4000-8000-000000000001','expense',true,null)->>'kipBeforeRounding')::numeric,999999899990.000001::numeric,'server stores exact decimal metadata at maximum value');
select extensions.throws_ok($$select private.validate_currency_payment('{"kind":"bill","mode":"kip","rate":999.9999,"rateRevision":2,"baht":0,"kip":999999900500,"kipBeforeRounding":999999899990,"roundingDifference":510}',999999999.99,'74400000-0000-4000-8000-000000000001','expense',true,null)$$,'P0001',null,'transport tolerance never changes actual kip');
select extensions.throws_ok($$select private.validate_currency_payment('{"kind":"bill","mode":"kip","rate":999.9999,"rateRevision":2,"baht":0,"kip":999999900000,"kipBeforeRounding":999999899991,"roundingDifference":9}',999999999.99,'74400000-0000-4000-8000-000000000001','expense',true,null)$$,'P0001',null,'metadata beyond binary transport noise is rejected');
select extensions.throws_ok($$select private.validate_currency_payment('null',0,'74400000-0000-4000-8000-000000000001','income',false,null)$$,'P0001',null,'explicit null cannot erase a confirmed allocation');
select set_config('request.jwt.claim.sub','74400000-0000-4000-8000-000000000003',true);
select public.create_report_batch('74400000-0000-4000-8000-000000000001');
select extensions.is((select sum((x->>'income_kip')::numeric) from public.report_batches b cross join lateral jsonb_array_elements(public.get_report_income_expense_rows_json(b.id)) x where b.location_id='74400000-0000-4000-8000-000000000001'),1::numeric,'report includes actual kip even with zero THB reference');
create temp table currency_reports(seq integer,id uuid);
insert into currency_reports select 1,id from public.report_batches where location_id='74400000-0000-4000-8000-000000000001';
-- Distinct HTTP transactions have distinct created_at values. Avoid a synthetic
-- transaction-time tie between the two reports in this rolled-back fixture.
update public.report_batches set created_at=now()-interval '1 minute' where id=(select id from currency_reports where seq=1);
select set_config('request.jwt.claim.sub','74400000-0000-4000-8000-000000000002',true);
update boundary_command set payload=payload||jsonb_build_object('clientTempId','currency-second-kip','idempotencyKey','create:currency-second-kip:0','type','expense','billOption','ค่าใช้จ่าย',
 'currencyPayment',jsonb_build_object('kind','direct','mode','kip','rate',999999,'rateRevision',3,'baht',0,'kip',2,'kipBeforeRounding',2,'roundingDifference',0));
set local role authenticated;
update boundary_command set result=public.sync_income_expense(payload);
select extensions.is((select result->>'status' from boundary_command),'synced','second period contains actual kip expense');
reset role;
select set_config('request.jwt.claim.sub','74400000-0000-4000-8000-000000000003',true);
insert into currency_reports select 2,(public.create_report_batch('74400000-0000-4000-8000-000000000001')->>'id')::uuid;
select extensions.is((select sum((x->>'income_kip')::numeric) from currency_reports r cross join lateral jsonb_array_elements(public.get_report_income_expense_rows_json(r.id)) x where r.seq=2),1::numeric,'second report brings forward first native balance');
select extensions.is((select sum((x->>'expense_kip')::numeric) from currency_reports r cross join lateral jsonb_array_elements(public.get_report_income_expense_rows_json(r.id)) x where r.seq=2),2::numeric,'second report includes only new native expense');
select extensions.is((select jsonb_array_length(public.get_report_income_expense_rows_json(id)) from currency_reports where seq=2),2,'opening and one new source are not duplicated');
select extensions.throws_ok($$select public.delete_report_batch((select id from currency_reports where seq=1))$$,'P0001',null,'earlier report cannot be deleted out of order');
select public.delete_report_batch(id) from currency_reports where seq=2;
insert into currency_reports select 3,(public.create_report_batch('74400000-0000-4000-8000-000000000001')->>'id')::uuid;
select extensions.is((select sum((x->>'income_kip')::numeric-(x->>'expense_kip')::numeric) from currency_reports r cross join lateral jsonb_array_elements(public.get_report_income_expense_rows_json(r.id)) x where r.seq=3),-1::numeric,'recreated latest report retains exact opening and closing kip');
select extensions.is((private.calculate_dashboard_summary('74400000-0000-4000-8000-000000000001')->>'netCashFlowKip')::numeric,-1::numeric,'reports never alter actual cash balance');
select * from extensions.finish();
rollback;
