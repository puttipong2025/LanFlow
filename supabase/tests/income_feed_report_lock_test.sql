begin;
select extensions.no_plan();

insert into public.locations(id,name,code) values
 ('a1400000-0000-4000-8000-000000000001','Feed runtime A','FRA'),
 ('a1400000-0000-4000-8000-000000000002','Feed runtime B','FRB');
insert into public.profiles(id,phone,name,role,is_active) values
 ('a1400000-0000-4000-8000-000000000003','0891400001','Feed runtime admin','admin',true);
insert into public.user_locations(user_id,location_id,is_primary) values
 ('a1400000-0000-4000-8000-000000000003','a1400000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.sub','a1400000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"a1400000-0000-4000-8000-000000000003","role":"authenticated"}',true);

insert into public.rubber_bills(id,client_temp_id,local_bill_no,server_bill_no,sync_status,
 location_id,bill_no,bill_date,customer_name,bill_type,weight,rubber_value,average_price,deduction_total,net_total,
 created_by_user_id,created_by_name,created_by_phone,product_type)
select ('a1400000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'runtime-feed-'||n,'RUNTIME-'||n,'RUNTIME-'||n,'synced',
 'a1400000-0000-4000-8000-000000000001','RUNTIME-'||n,'2000-01-01','Fixture farmer','บิลเครื่องชั่งเล็ก',100,4000,40,0,4000,
 'a1400000-0000-4000-8000-000000000003','Feed runtime admin','0891400001',product
from (values(11,'rubber'),(12,'rubber'),(13,'cassava'),(14,'dried_cassava')) fixture(n,product);
insert into public.rubber_bill_items(bill_id,item_type,description,weight_in,weight_out,net_weight,price,total,sequence_no)
select id,'weigh','Fixture weight',100,0,100,40,4000,1
from public.rubber_bills where id::text like 'a1400000%';

insert into public.report_batches(id,report_no,report_date,sequence_no,location_id,cutoff_at,
 created_by_user_id,created_by_name,created_by_phone,created_at,status)
select ('a1400000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,label,'2000-01-01',n,
 case when n=22 then 'a1400000-0000-4000-8000-000000000002'::uuid else 'a1400000-0000-4000-8000-000000000001'::uuid end,
 '2000-01-02','a1400000-0000-4000-8000-000000000003','Feed runtime admin','0891400001',at,status
from (values(21,'Z-OLDER','2000-01-02'::timestamptz,'active'),
 (22,'A-NEWER','2000-01-03'::timestamptz,'active'),
 (23,'Z-DELETED','2000-01-04'::timestamptz,'deleted')) fixture(n,label,at,status);
insert into public.report_items(report_id,location_id,entity_type,entity_id,eligibility_at)
select id,location_id,'rubber_bill',case when sequence_no=23 then 'a1400000-0000-4000-8000-000000000012'::uuid
 else 'a1400000-0000-4000-8000-000000000011'::uuid end,'2000-01-01'
from public.report_batches where id::text like 'a1400000%';

select extensions.is(public.report_lock_no(b),'A-NEWER','reference lookup selects the latest report rather than lexical maximum')
from public.rubber_bills b where id='a1400000-0000-4000-8000-000000000011';
select extensions.is(public.report_lock_no(b),null::text,'deleted report does not lock a bill')
from public.rubber_bills b where id='a1400000-0000-4000-8000-000000000012';

create temp table daily_rows as
select product,private.income_expense_operational_row('a1400000-0000-4000-8000-000000000001',kind,null,'2000-01-01') payload
from (values('rubber','rubber_daily'),('cassava','cassava_daily'),('dried_cassava','dried_cassava_daily')) fixture(product,kind);
select extensions.is(payload->>'reportLockNo',case when product='rubber' then 'A-NEWER' else null end,product||' daily row preserves lock semantics') from daily_rows;
select extensions.is((payload->>'cost')::numeric,case when product='rubber' then 8000 else 4000 end::numeric,product||' totals are not multiplied by report joins') from daily_rows;

select extensions.ok(not has_function_privilege('anon','public.get_income_expense_operational_feed(uuid,text,text,text)','execute'),'anonymous feed execution remains denied');
select extensions.ok(not has_function_privilege('authenticated','public.get_income_expense_operational_feed_on_demand(uuid,text,text,text)','execute'),'on-demand implementation remains private');
select extensions.ok(not has_function_privilege('authenticated','private.income_expense_operational_row_before_currency(uuid,text,uuid,date)','execute'),'daily row helper remains private');

set local role authenticated;
select extensions.is(jsonb_array_length(public.get_income_expense_operational_feed('a1400000-0000-4000-8000-000000000001')->'rows'),3,'authorized feed returns one daily row per product');
select extensions.is((select row->>'reportLockNo' from jsonb_array_elements(public.get_income_expense_operational_feed(
 'a1400000-0000-4000-8000-000000000001','latest','RB-000101')->'rows') row where row->>'productType'='rubber'),'A-NEWER','search preserves latest report lock');
select extensions.throws_ok($$select public.get_income_expense_operational_feed('a1400000-0000-4000-8000-000000000002')$$,
 'P0001','Location access denied','branch scope remains enforced');
reset role;
select * from extensions.finish();
rollback;
