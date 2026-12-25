begin;
\ir support/branch-settings.inc
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
select set_config('ui_test.super_id',(select id::text from public.profiles where role='super_admin'),true);
insert into public.locations(id,name,code,is_active) values
 ('fa020000-0000-4000-8000-000000000001','UI test A','UIA',true),
 ('fa020000-0000-4000-8000-000000000002','UI test B','UIB',true);
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features) values
 ('fa010000-0000-4000-8000-000000000001','0899103001','UI manager','admin',true,true),
 ('fa010000-0000-4000-8000-000000000002','0899103002','UI admin','admin',true,false);
select set_config('request.jwt.claim.sub','fa010000-0000-4000-8000-000000000001',true);
select extensions.ok((select bool_and(show_rubber_ui and not show_cassava_ui and purchase_ui_revision=0) from public.locations where id in ('fa020000-0000-4000-8000-000000000001','fa020000-0000-4000-8000-000000000002')), 'new branches default to rubber only');
set local role authenticated;
select extensions.is(pg_temp.save_purchase_ui_visibility('fa020000-0000-4000-8000-000000000001',false,true,0),
 '{"rubber":false,"cassava":true,"revision":1,"dried_cassava":false}'::jsonb, 'System Manager can hide rubber');
select extensions.is(pg_temp.save_purchase_ui_visibility('fa020000-0000-4000-8000-000000000001',true,false,1),
 '{"rubber":true,"cassava":false,"revision":2,"dried_cassava":false}'::jsonb, 'rubber only');
select extensions.is(pg_temp.save_purchase_ui_visibility('fa020000-0000-4000-8000-000000000001',false,false,2),
 '{"rubber":false,"cassava":false,"revision":3,"dried_cassava":false}'::jsonb, 'both hidden');
select extensions.throws_ok($$select pg_temp.save_purchase_ui_visibility('fa020000-0000-4000-8000-000000000001',true,true,2)$$,
 '40001','BRANCH_SETTINGS_CONFLICT','stale revision cannot overwrite');
select extensions.is((select purchase_ui_revision from public.locations where id='fa020000-0000-4000-8000-000000000001'),3,'failed save does not increment revision');
select extensions.ok((select show_rubber_ui and not show_cassava_ui and purchase_ui_revision=0 from public.locations where id='fa020000-0000-4000-8000-000000000002'),'B unaffected by A');
select extensions.is(pg_temp.save_purchase_ui_visibility('fa020000-0000-4000-8000-000000000001',true,true,3),
 '{"rubber":true,"cassava":true,"revision":4,"dried_cassava":false}'::jsonb, 'restore both');
select extensions.throws_ok($$select pg_temp.save_purchase_ui_visibility('fa020000-0000-4000-8000-000000000001',null,true,4)$$,
 '22023','BRANCH_SETTINGS_INVALID','null is not a visibility setting');
select extensions.throws_ok($$select pg_temp.save_purchase_ui_visibility('fa020000-0000-4000-8000-000000000099',false,false,0)$$,
 'P0002','BRANCH_SETTINGS_NOT_FOUND','unknown branch rejected');
select set_config('request.jwt.claim.sub','fa010000-0000-4000-8000-000000000002',true);
select extensions.throws_ok($$select pg_temp.save_purchase_ui_visibility('fa020000-0000-4000-8000-000000000001',false,false,4)$$,
 '42501','BRANCH_SETTINGS_FORBIDDEN','ordinary Admin cannot call RPC directly');
reset role;
update public.profiles set can_access_super_admin_features=false where id='fa010000-0000-4000-8000-000000000001';
select set_config('request.jwt.claim.sub','fa010000-0000-4000-8000-000000000001',true);
set local role authenticated;
select extensions.throws_ok($$select pg_temp.save_purchase_ui_visibility('fa020000-0000-4000-8000-000000000001',false,false,4)$$,
 '42501','BRANCH_SETTINGS_FORBIDDEN','revocation is checked at save time');
select set_config('request.jwt.claim.sub',current_setting('ui_test.super_id'),true);
select extensions.lives_ok($$select pg_temp.save_purchase_ui_visibility('fa020000-0000-4000-8000-000000000001',false,false,4)$$,'Super Admin can use RPC');
select extensions.throws_ok($$update public.locations set show_cassava_ui=true where id='fa020000-0000-4000-8000-000000000001'$$,
 '42501','PURCHASE_UI_RPC_REQUIRED','even Super Admin cannot bypass RPC with direct table UPDATE');
select extensions.throws_ok($$update public.locations set purchase_ui_revision=99 where id='fa020000-0000-4000-8000-000000000001'$$,
 '42501','PURCHASE_UI_RPC_REQUIRED','direct revision manipulation rejected');
select extensions.lives_ok($$update public.locations set name='UI test renamed' where id='fa020000-0000-4000-8000-000000000001'$$,'existing permitted location fields remain writable');
reset role;
update public.profiles set is_active=false where role='super_admin';
set local role authenticated;
select extensions.throws_ok($$select pg_temp.save_purchase_ui_visibility('fa020000-0000-4000-8000-000000000001',true,true,5)$$,
 '42501','BRANCH_SETTINGS_FORBIDDEN','inactive Super Admin is rejected');
reset role;
select extensions.ok(not has_function_privilege('anon','public.save_purchase_ui_visibility(uuid,boolean,boolean,integer)','execute'),'anonymous has no save grant');
select set_config('request.jwt.claim.sub','fa010000-0000-4000-8000-000000000002',true);
select extensions.ok(public.get_purchase_pending_approval_counts(array['fa020000-0000-4000-8000-000000000001'::uuid]) ? 'byLocation','header query has additive branch detail');
select extensions.is((public.get_purchase_pending_approval_counts(array['fa020000-0000-4000-8000-000000000001'::uuid])->>'cassava')::integer,0,'legacy complete count is retained');
update public.profiles set can_access_super_admin_features=true where id='fa010000-0000-4000-8000-000000000001';
select set_config('request.jwt.claim.sub','fa010000-0000-4000-8000-000000000001',true);
insert into public.rubber_bill_approval_requests(operation,location_id,client_temp_id,idempotency_key,base_revision_no,matched_reasons,proposed_payload,requested_by_user_id,requested_by_name,requested_by_phone)
select 'create',('fa020000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'UI-count-'||n||p,'UI-count-'||n||p,0,array['price'],jsonb_build_object('productType',p),
 'fa010000-0000-4000-8000-000000000001','UI manager','0899103001' from (values(1,'rubber'),(1,'cassava'),(2,'cassava')) v(n,p);
select extensions.is(public.get_purchase_pending_approval_counts(array['fa020000-0000-4000-8000-000000000001'::uuid,'fa020000-0000-4000-8000-000000000002'::uuid]),
 '{"rubber":1,"cassava":2,"dried_cassava":0,"byLocation":{"fa020000-0000-4000-8000-000000000001":{"rubber":1,"cassava":1,"dried_cassava":0},"fa020000-0000-4000-8000-000000000002":{"rubber":0,"cassava":1,"dried_cassava":0}}}'::jsonb,
 'hidden A retains complete business counts; additive branch projection can exclude only its UI');
select * from extensions.finish();
rollback;
