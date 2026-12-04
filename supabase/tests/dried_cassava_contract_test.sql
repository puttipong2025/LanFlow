begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
update public.rubber_bill_approval_settings set central_price=40,configured_price=40 where product_type='rubber';
update public.rubber_bill_approval_settings set central_price=0,configured_price=0,central_price_revision=1 where product_type='dried_cassava';

insert into public.locations(id,name,code,is_active) values
 ('ca020000-0000-4000-8000-000000000001','Purchase product fixture','CPROD',true);
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features) values
 ('ca010000-0000-4000-8000-000000000001','0899102001','Product manager','admin',true,true);
insert into public.user_locations(user_id,location_id,is_primary) values
 ('ca010000-0000-4000-8000-000000000001','ca020000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.sub','ca010000-0000-4000-8000-000000000001',true);

select extensions.is(private.purchase_product(),'rubber','legacy requests default to rubber');
select extensions.has_column('public','rubber_bills','product_type','bills discriminate products in the shared table');
select extensions.has_column('public','rubber_exports','product_type','exports discriminate products in the shared table');
select extensions.is((select count(*)::integer from public.rubber_bill_approval_settings where id),3,'one settings row per product');
select extensions.is((select product_ready from public.rubber_bill_approval_settings where product_type='dried_cassava'),false,'dried_cassava is not enabled by copying rubber prices');
select extensions.is((select central_price from public.rubber_bill_approval_settings where product_type='dried_cassava'),0::numeric,'unconfigured dried_cassava price is explicit zero');
select extensions.is((public.get_purchase_product_capabilities()->>'version')::integer,1,'capabilities fence exists');

select set_config('request.headers','{"x-lanflow-product":"dried_cassava"}',true);
select extensions.is(private.purchase_product(),'dried_cassava','dried_cassava routes select their own product');
select extensions.lives_ok($$select public.list_rubber_approval_groups()$$,'unconfigured dried_cassava settings can be managed');
select extensions.lives_ok($$select public.save_rubber_central_price(2,1)$$,'existing price writer configures dried_cassava independently');
select extensions.is((select central_price from public.rubber_bill_approval_settings where product_type='dried_cassava'),2::numeric,'dried_cassava central price saved');
select extensions.ok((select product_ready from public.rubber_bill_approval_settings where product_type='dried_cassava'),'dried_cassava becomes ready after setting its own price');
select extensions.is((public.get_effective_rubber_approval_settings('ca020000-0000-4000-8000-000000000001')->>'centralPrice')::numeric,2::numeric,'effective policy uses dried_cassava settings');

create temp table product_groups(product_type text,id uuid);
insert into product_groups select 'dried_cassava',(public.create_rubber_approval_group_v2(array['ca020000-0000-4000-8000-000000000001'::uuid],30,0)#>>'{group,id}')::uuid;
select set_config('request.headers','{}',true);
insert into product_groups select 'rubber',(public.create_rubber_approval_group_v2(array['ca020000-0000-4000-8000-000000000001'::uuid],30,0)#>>'{group,id}')::uuid;
select extensions.is((select count(*)::integer from public.rubber_approval_group_locations where location_id='ca020000-0000-4000-8000-000000000001'),2,'same branch can belong to independent product groups');
select extensions.is((select count(distinct product_type)::integer from public.rubber_approval_group_locations where location_id='ca020000-0000-4000-8000-000000000001'),2,'group membership carries the parent product');
select extensions.ok((public.get_effective_rubber_approval_settings('ca020000-0000-4000-8000-000000000001')->>'centralPrice')::numeric<>2,'rubber price did not change when configuring dried_cassava');

insert into public.rubber_bills(id,client_temp_id,local_bill_no,server_bill_no,sync_status,location_id,bill_no,bill_date,
 customer_name,bill_type,weight,rubber_value,average_price,deduction_total,net_total,created_by_user_id,created_by_name,created_by_phone)
values('ca040000-0000-4000-8000-000000000001','CP-R','CP-R','CP-R','synced','ca020000-0000-4000-8000-000000000001','CP-R',current_date,
 'Synthetic rubber','weighing',10,500,50,0,500,'ca010000-0000-4000-8000-000000000001','Synthetic','0899102001');
select set_config('request.headers','{"x-lanflow-product":"dried_cassava"}',true);
insert into public.rubber_bills(id,client_temp_id,local_bill_no,server_bill_no,sync_status,location_id,bill_no,bill_date,
 customer_name,bill_type,weight,rubber_value,average_price,deduction_total,net_total,created_by_user_id,created_by_name,created_by_phone)
values('ca040000-0000-4000-8000-000000000002','CP-C','CP-C','CP-C','synced','ca020000-0000-4000-8000-000000000001','CP-C',current_date,
 'Synthetic dried_cassava','weighing',20,40,2,0,40,'ca010000-0000-4000-8000-000000000001','Synthetic','0899102001');
select extensions.is((select product_type from public.rubber_bills where client_temp_id='CP-C'),'dried_cassava','existing insert path stores dried_cassava');
select extensions.is((select product_type from public.rubber_bills where client_temp_id='CP-R'),'rubber','legacy insert remains rubber');
select extensions.throws_like($$update public.rubber_bills set product_type='rubber' where client_temp_id='CP-C'$$,'PURCHASE_PRODUCT_IMMUTABLE','saved product cannot be changed');
select extensions.throws_like($$select private.assert_purchase_payload('{"productType":"potato"}')$$,'PURCHASE_PRODUCT_INVALID','unknown products are rejected');
select extensions.throws_like($$select private.assert_purchase_payload('{"productType":null}')$$,'PURCHASE_PRODUCT_INVALID','explicit null product is rejected');
select extensions.throws_like($$select private.assert_purchase_payload('{"productType":"rubber","clientTempId":"CP-C"}')$$,'PURCHASE_PRODUCT_IMMUTABLE','an old unaware command cannot reclassify dried_cassava');
select extensions.lives_ok($$select private.assert_purchase_payload('{"productType":"dried_cassava","clientTempId":"CP-C"}')$$,'explicit product replay retains identity');
select extensions.throws_like($$select private.assert_purchase_payload('{"productType":"dried_cassava","inputMethod":"ocr"}')$$,'PURCHASE_OCR_NOT_SUPPORTED','dried_cassava OCR is deliberately outside the first release');
select set_config('request.headers','{}',true);
select extensions.lives_ok($$select private.assert_purchase_payload('{"clientTempId":"CP-R"}')$$,'legacy payload is not rewritten to add a product');

-- One existing checker reads separate product metrics for the same branch.
set constraints all deferred;
select public.create_rubber_weight_alert_group(array['ca020000-0000-4000-8000-000000000001'::uuid],100);
select set_config('request.headers','{"x-lanflow-product":"dried_cassava"}',true);
select extensions.throws_like($$select public.create_rubber_weight_alert_group(array['ca020000-0000-4000-8000-000000000001'::uuid],100)$$,
 'RUBBER_WEIGHT_ALERT_GROUP_BRANCH_CONFLICT:%','dried_cassava settings cannot duplicate an existing shared weight group');
insert into public.dashboard_branch_snapshots(location_id,status,source_version,snapshot_version,summary,calculated_at)
values('ca020000-0000-4000-8000-000000000001','ready',1,1,
 '{"rubberRemaining":{"netWeight":50},"dried_cassava":{"rubberRemaining":{"netWeight":150}}}',now())
on conflict(location_id) do update set status='ready',source_version=1,snapshot_version=1,summary=excluded.summary,calculated_at=now();
select extensions.ok(exists(select 1 from jsonb_array_elements(public.get_branch_threshold_alert_check()->'candidates') c
 where c->>'kind'='dried_cassava_weight' and c->>'locationId'='ca020000-0000-4000-8000-000000000001' and (c->>'value')::numeric=150),'shared checker alerts on dried_cassava weight');
select extensions.ok(not exists(select 1 from jsonb_array_elements(public.get_branch_threshold_alert_check()->'candidates') c
 where c->>'kind'='weight' and c->>'locationId'='ca020000-0000-4000-8000-000000000001'),'rubber below threshold does not borrow dried_cassava weight');

-- One customer's shared payment bundle may contain all three product sources.
select set_config('request.headers','{"x-lanflow-product":"cassava"}',true);
insert into public.rubber_bills(id,client_temp_id,local_bill_no,server_bill_no,sync_status,location_id,bill_no,bill_date,
 customer_name,bill_type,weight,rubber_value,average_price,deduction_total,net_total,created_by_user_id,created_by_name,created_by_phone)
values('ca040000-0000-4000-8000-000000000003','CP-H','CP-H','CP-H','synced','ca020000-0000-4000-8000-000000000001','CP-H',current_date,
 'Synthetic head cassava','weighing',20,60,3,0,60,'ca010000-0000-4000-8000-000000000001','Synthetic','0899102001');
select set_config('request.headers','{}',true);
update public.profiles set can_access_money_transfer=true where id='ca010000-0000-4000-8000-000000000001';
insert into public.customers(id,main_name,default_location_id,created_by_user_id,created_by_name,created_by_phone,client_temp_id,idempotency_key)
values('ca030000-0000-4000-8000-000000000001','Product customer','ca020000-0000-4000-8000-000000000001',
 'ca010000-0000-4000-8000-000000000001','Synthetic','0899102001','CP-customer','CP-customer');
insert into public.customer_bank_accounts(customer_id,bank_name,account_name,account_number,is_primary)
values('ca030000-0000-4000-8000-000000000001','Test bank','Product customer','CP-account',true);
insert into public.money_transfers(id,client_temp_id,idempotency_key,location_id,customer_id,customer_name,account_number,account_name,bank_name,
 net_amount_to_pay,transfer_status,sync_status,record_status,created_by_user_id,created_by_name,created_by_phone,server_received_at,transfer_type,transfer_method)
select ('ca050000-0000-4000-8000-'||right(id::text,12))::uuid,client_temp_id||'-transfer',client_temp_id||'-transfer',location_id,
 'ca030000-0000-4000-8000-000000000001','Product customer','CP-account','Product customer','Test bank',net_total,'pending','synced','active',
 created_by_user_id,created_by_name,created_by_phone,now(),'customer','bank'
from public.rubber_bills where client_temp_id in('CP-R','CP-C','CP-H');
insert into public.rubber_bill_items(bill_id,item_type,sequence_no,weight_in,net_weight,price,total)
select id,'weigh',1,weight,weight,average_price,rubber_value from public.rubber_bills where client_temp_id in('CP-R','CP-C','CP-H');
insert into public.money_transfer_items(transfer_id,source_type,source_id,rubber_bill_id,customer_name,amount)
select ('ca050000-0000-4000-8000-'||right(id::text,12))::uuid,'rubber_bill',id,id,customer_name,net_total
from public.rubber_bills where client_temp_id in('CP-R','CP-C','CP-H');
select extensions.lives_ok($$select public.create_or_update_payment_bundle('ca020000-0000-4000-8000-000000000001','customer',
 'ca030000-0000-4000-8000-000000000001','CP-account')$$,'shared payment bundle accepts rubber and dried_cassava sources');
select extensions.is((select net_amount_to_pay from public.money_transfers where is_payment_bundle and account_number='CP-account'),600::numeric,'mixed-product bundle pays each original source exactly once');
select extensions.is(public.get_money_transfer_receipt_source_details('ca050000-0000-4000-8000-000000000002')#>>'{items,0,productType}','dried_cassava','shared transfer receipt retains actual dried_cassava source');


select set_config('request.jwt.claim.sub',(select id::text from public.profiles where role='super_admin' and is_active limit 1),true);
select set_config('request.headers','{"x-lanflow-product":"dried_cassava"}',true);
select extensions.lives_ok($$select public.save_rubber_approval_control('editWindowMinutes',45,(public.get_rubber_approval_controls()->>'revision')::bigint)$$,'global edit window can be changed from dried_cassava controls');
select extensions.is((select count(*)::integer from public.rubber_bill_approval_settings where edit_window_minutes=45),3,'global edit window propagates to all products');
select extensions.is((select central_price from public.rubber_bill_approval_settings where product_type='dried_cassava'),2::numeric,'global editing-time changes leave dried_cassava prices unchanged');
select extensions.is(public.save_rubber_bill_date_approval_setting(true),true,'one date rule can be saved while viewing dried_cassava');
select extensions.is((select count(*)::integer from public.rubber_bill_approval_settings where non_current_date_requires_approval),3,'global date rule propagates to all products');
select * from extensions.finish();
rollback;
