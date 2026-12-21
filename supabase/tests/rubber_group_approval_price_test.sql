begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
insert into auth.users(id,aud,role) select ('7d000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'authenticated','authenticated' from generate_series(1,3) n;
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features,can_approve_rubber_bills) values
('7d000000-0000-4000-8000-000000000001','0897110031','Limit Approver','admin',true,false,true),
('7d000000-0000-4000-8000-000000000002','0897110032','Limit Manager','admin',true,true,false),
('7d000000-0000-4000-8000-000000000003','0897110033','Limit User','user',true,false,false);
insert into public.locations(id,name,code,is_active) values
('7d000000-0000-4000-8000-000000000011','Limit Assigned','CAP1',true),('7d000000-0000-4000-8000-000000000012','Limit Other','CAP2',true);
insert into public.user_locations(user_id,location_id,is_primary) values ('7d000000-0000-4000-8000-000000000001','7d000000-0000-4000-8000-000000000011',true);
create function pg_temp.actor(n integer) returns void language plpgsql as $$ declare actor_id text; begin
 actor_id:=case when n=4 then (select id::text from public.profiles where role='super_admin' and is_active limit 1) else '7d000000-0000-4000-8000-'||lpad(n::text,12,'0') end;
 perform set_config('request.jwt.claim.sub',actor_id,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor_id,'role','authenticated')::text,true);
end $$;
update public.rubber_bill_approval_settings set max_price_allowance=5,central_price=39.50,admin_approval_allowance=1.50,ungrouped_price_allowance=0.25 where product_type='rubber';
create function pg_temp.proposal(n integer,price numeric) returns jsonb language sql as $$ select jsonb_build_object(
 'operation','create','expectedRevisionNo',0,'locationId','7d000000-0000-4000-8000-000000000011',
 'clientTempId','group-cap-'||n,'localBillNo','group-cap-'||n,'idempotencyKey','group-cap-'||n,
 'billDate',(clock_timestamp() at time zone 'Asia/Bangkok')::date,'billType','weighing',
 'customerName','Limit Fixture','inputMethod','manual','deductWeight',0,'acidPackCount',0,
 'items',jsonb_build_array(jsonb_build_object('itemType','weigh','title','Weigh','netWeight',100,'inWeight',100,'outWeight',0,'unitPrice',price,'sequenceNo',1))) $$;
create function pg_temp.command(n integer,target integer) returns jsonb language sql as $$ select jsonb_build_object(
 'contractVersion',2,'commandId','7d000000-0000-4000-8000-'||lpad(n::text,12,'0'),
 'idempotencyKey','7d000000-0000-4000-8000-'||lpad(n::text,12,'0'),'locationId','7d000000-0000-4000-8000-000000000011',
 'clientTempId','request:7d000000-0000-4000-8000-'||lpad(target::text,12,'0'),'queueAction','approve','operation','update',
 'targetRequestId','7d000000-0000-4000-8000-'||lpad(target::text,12,'0')) $$;

create function pg_temp.cid(n int) returns uuid language sql as $$ select ('7d000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $$;
insert into public.rubber_bill_approval_requests(id,operation,location_id,client_temp_id,idempotency_key,base_revision_no,matched_reasons,proposed_payload,requested_by_user_id,requested_by_name,requested_by_phone)
select pg_temp.cid(n),'create',pg_temp.cid(11),'group-cap-'||n,'group-cap-'||n,0,array['price'],
  pg_temp.proposal(n,price)||jsonb_build_object('productType',product),pg_temp.cid(1),'Limit Approver','0897110031'
from (values (21,41.50,'rubber'),(22,42,'rubber'),(23,42.00001,'rubber'),(24,41.50,'rubber'),
  (25,0.05,'cassava'),(26,0.05,'dried_cassava'),(27,41.50,'rubber')) v(n,price,product);
create function pg_temp.access(n int) returns jsonb language sql as $$ select public.get_rubber_approval_price_access(array[pg_temp.cid(n)])->0 $$;
select pg_temp.actor(1);
select extensions.is((pg_temp.access(21)->>'priceCap')::numeric,41.25,'ungrouped uses its own purchase allowance');
select extensions.throws_like($$select public.approve_rubber_bill_approval_request(pg_temp.cid(21))$$,'APPROVAL_PRICE_LIMIT_EXCEEDED:%','ungrouped rejects 41.50');
select pg_temp.actor(2);
select public.create_rubber_approval_group_v2(array[pg_temp.cid(11)],5,1.00);
select pg_temp.actor(1);
select extensions.is((pg_temp.access(21)->>'priceCap')::numeric,42.00,'pending request moves into current group');
select extensions.is(pg_temp.access(21)->>'allowed','true','group allows 41.50');
select extensions.is(pg_temp.access(22)->>'allowed','true','exact cap allowed');
select extensions.is(pg_temp.access(23)->>'allowed','false','0.00001 above rejected');
select extensions.lives_ok($$select public.approve_rubber_bill_approval_request(pg_temp.cid(21))$$,'actual approval follows group');
select extensions.is((select request_status from public.rubber_bill_approval_requests where id=pg_temp.cid(21)),'approved','proposal executed');
select extensions.throws_like($$select public.approve_rubber_bill_approval_request(pg_temp.cid(23))$$,'APPROVAL_PRICE_LIMIT_EXCEEDED:%','actual approval catches fifth decimal');
-- Multiple items, malformed input and pending approval after a real reset.
update public.rubber_bill_approval_requests set proposed_payload=jsonb_set(proposed_payload,'{items}',
  (proposed_payload->'items')||(pg_temp.proposal(28,42.00001)->'items')) where id=pg_temp.cid(27);
select extensions.is(pg_temp.access(27)->>'reason','OVER_LIMIT','highest adjusted item wins over lower average');
update public.rubber_bill_approval_requests set proposed_payload=proposed_payload#-'{items,1,unitPrice}' where id=pg_temp.cid(27);
select extensions.is(pg_temp.access(27)->>'reason','MISSING_PRICE','one incomplete item blocks approval');
select extensions.throws_like($$select private.assert_rubber_approval_price(pg_temp.cid(27))$$,'APPROVAL_PRICE_LIMIT_EXCEEDED:%','missing price cannot be submitted');
select extensions.is(public.submit_rubber_queue(pg_temp.command(31,24))->>'state','queued','41.50 initially allowed');
update public.rubber_bill_approval_settings set price_allowance_auto_reset_enabled=true where product_type='rubber';
update public.rubber_approval_groups g set updated_at=clock_timestamp()-interval '25 hours'
  from public.rubber_approval_group_locations gl where gl.group_id=g.id and gl.location_id=pg_temp.cid(11);
select private.reset_rubber_price_allowances();
select extensions.is((pg_temp.access(24)->>'priceCap')::numeric,41.00,'reset reduces the live cap');
create function pg_temp.process() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub','',true);
  perform set_config('request.jwt.claims','{}',true);
  perform private.process_rubber_queue_batch(20,pg_temp.cid(11));
  perform pg_temp.actor(1);
end $$;
select pg_temp.process();
select extensions.is((select state||':'||error_code from private.rubber_queue_jobs where command_id=pg_temp.cid(31)),'done:APPROVAL_PRICE_LIMIT_EXCEEDED','worker ignores old group snapshot');
select extensions.is(public.submit_rubber_queue(pg_temp.command(31,24))->>'state','done','retry returns original receipt');
select extensions.is((select request_status from public.rubber_bill_approval_requests where id=pg_temp.cid(24)),'pending','request remains pending');
select extensions.is((pg_temp.access(24)->>'maxPrice')::numeric,41.50,'original proposed price preserved');
select pg_temp.actor(2);
select extensions.is(public.approve_rubber_bill_approval_request(pg_temp.cid(24))->>'status','approved','manager can finish once');
select extensions.is((select count(*) from public.rubber_bills where client_temp_id='group-cap-24'),1::bigint,'one bill created');
select extensions.is((public.list_rubber_approval_groups_with_revision()->>'priceRuleRevision'),public.get_rubber_approval_controls()->>'priceRuleRevision','group and controls revisions agree');
select extensions.ok(not has_function_privilege('anon','public.list_rubber_approval_groups_with_revision()','execute'),'anonymous cannot read groups');
select extensions.ok(not has_function_privilege('authenticated','private.rubber_request_price_access(public.rubber_bill_approval_requests)','execute'),'only authorized RPCs may invoke helper');

-- Same location, independent products. A positive allowance alone must never confer approval.
update public.rubber_bill_approval_settings set max_price_allowance=5,central_price=0,ungrouped_price_allowance=0.1,admin_approval_allowance=0.20 where product_type<>'rubber';
select pg_temp.actor(1);
select extensions.is(pg_temp.access(25)->>'reason','NOT_READY','cassava has no central price');
select extensions.is(pg_temp.access(26)->>'reason','NOT_READY','dried cassava has no central price');
select extensions.is(pg_temp.access(26)->>'allowed','false','unconfigured product denied despite allowances');
select extensions.throws_like($$select public.approve_rubber_bill_approval_request(pg_temp.cid(25))$$,'APPROVAL_PRICE_LIMIT_EXCEEDED: ยังไม่ตั้งราคากลาง','direct unconfigured rejected');
select set_config('lanflow.purchase_product','dried_cassava',true);
select extensions.throws_like($$select public.submit_rubber_queue(pg_temp.command(32,26)||'{"productType":"dried_cassava"}'::jsonb)$$,'APPROVAL_PRICE_LIMIT_EXCEEDED: ยังไม่ตั้งราคากลาง','admission unconfigured rejected');
update public.rubber_bill_approval_settings set central_price=4.80,admin_approval_allowance=0.30,ungrouped_price_allowance=0.20 where product_type='dried_cassava';
update public.rubber_bill_approval_settings set central_price=2.40 where product_type='cassava';
select pg_temp.actor(2);
select public.create_rubber_approval_group_v2(array[pg_temp.cid(11)],5,0.20);
select pg_temp.actor(1);
select extensions.is((select array_agg((x->>'priceCap')::numeric order by x->>'requestId') from jsonb_array_elements(
  public.get_rubber_approval_price_access(array[pg_temp.cid(22),pg_temp.cid(25),pg_temp.cid(26)])) x),
  array[41.00,2.70,5.30]::numeric[],'mixed ids resolve their own group or ungrouped product');
select extensions.is(public.submit_rubber_queue(pg_temp.command(32,26)||'{"productType":"dried_cassava"}'::jsonb)->>'state','queued','configured product admitted');
update public.rubber_bill_approval_settings set central_price=0 where product_type='dried_cassava';
select pg_temp.process();
select extensions.is((select state||':'||error_code from private.rubber_queue_jobs where command_id=pg_temp.cid(32)),'done:APPROVAL_PRICE_NOT_READY','unconfigured at execution returns terminal reason');
select extensions.is(pg_temp.access(26)->>'reason','NOT_READY','unconfigured request still pending');
select extensions.is(pg_temp.access(25)->>'allowed','true','other product unaffected');
select pg_temp.actor(4);
select extensions.is(pg_temp.access(26)->>'allowed','true','super admin retains permission');
select pg_temp.actor(3);
select extensions.is(pg_temp.access(26),null::jsonb,'unprivileged user cannot read price');
select pg_temp.actor(1);
delete from public.user_locations where location_id=pg_temp.cid(11) and user_id=pg_temp.cid(1);
select extensions.is(pg_temp.access(25),null::jsonb,'out of scope request hidden');
select extensions.throws_like($$select private.assert_rubber_approval_price(pg_temp.cid(25))$$,'FORBIDDEN:%','scope enforced on write');
-- Guard all three sums while keeping the two independent allowance limits separate.
select pg_temp.actor(4);
select set_config('lanflow.purchase_product','cassava',true);
update public.rubber_bill_approval_settings set central_price=10,admin_approval_allowance=9999999988.99,ungrouped_price_allowance=1
  where product_type='cassava';
select extensions.lives_ok($$select private.validate_rubber_effective_price_cap(10,1)$$,'exact numeric(12,2) maximum is valid');
select extensions.throws_like($$select public.save_rubber_approval_control('adminAllowance',9999999989.00,
  (public.get_rubber_approval_controls()->>'revision')::bigint)$$,'RUBBER_CONTROL_INVALID:%','admin allowance cannot overflow ungrouped total');
select extensions.throws_like($$select public.save_rubber_central_price(10.01,
  (select central_price_revision from private.purchase_approval_settings))$$,'RUBBER_EFFECTIVE_PRICE_CAP_INVALID:%','central change cannot overflow total');
select extensions.throws_like($$select public.save_rubber_ungrouped_defaults(30,1.01,
  (select ungrouped_revision from private.purchase_approval_settings))$$,'RUBBER_EFFECTIVE_PRICE_CAP_INVALID:%','ungrouped cannot overflow total');
select extensions.throws_like($$select public.create_rubber_approval_group_v2(array[pg_temp.cid(12)],5,1.01)$$,
  'RUBBER_EFFECTIVE_PRICE_CAP_INVALID:%','group cannot overflow total');
select extensions.lives_ok($$select public.create_rubber_approval_group_v2(array[pg_temp.cid(12)],5,1)$$,'group at exact upper boundary');
update public.rubber_bill_approval_settings set ungrouped_price_allowance=0 where product_type='cassava';
select extensions.throws_like($$select public.save_rubber_approval_control('adminAllowance',9999999989.00,
  (public.get_rubber_approval_controls()->>'revision')::bigint)$$,'RUBBER_CONTROL_INVALID:%','admin allowance cannot overflow grouped total');

select * from extensions.finish();
rollback;
