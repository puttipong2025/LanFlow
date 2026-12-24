begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
select extensions.ok((select i.indisvalid and i.indisready and pg_get_expr(i.indpred,i.indrelid) = '(state <> ''done''::text)'
 from pg_index i where i.indexrelid=to_regclass('private.rubber_queue_actionable')),'valid partial index covers every non-done state');

insert into public.locations(id,name,code,is_active) values
 ('ba120000-0000-4000-8000-000000000001','Badge test assigned','BADGETEST1',true),
 ('ba120000-0000-4000-8000-000000000002','Badge test unassigned','BADGETEST2',true),
 ('ba120000-0000-4000-8000-000000000003','Badge test closed','BADGETEST3',false);
insert into auth.users(id,aud,role)
select ('ba110000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'authenticated','authenticated' from generate_series(1,7)n;
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features,can_approve_rubber_bills)
select id,'badge-test-'||right(id::text,1),'Badge test actor',
 (case when right(id::text,1)='1' and not exists(select 1 from public.profiles where role='super_admin') then 'super_admin'
   when right(id::text,1)='5' then 'user' else 'admin' end)::public.app_role,
 right(id::text,1)<>'6',right(id::text,1)='2',right(id::text,1)='3'
from auth.users where id::text like 'ba110000-%';
insert into public.user_locations(user_id,location_id,is_primary)
select id,'ba120000-0000-4000-8000-000000000001',true from public.profiles where id::text like 'ba110000-%' and right(id::text,1)<>'7';
insert into public.user_locations(user_id,location_id,is_primary)
select id,'ba120000-0000-4000-8000-000000000001',false from public.profiles where role='super_admin'
on conflict(user_id,location_id) do nothing;
insert into private.rubber_queue_jobs(command_id,location_id,actor_user_id,client_temp_id,action,fingerprint,payload,policy,state,product_type,next_attempt_at)
select gen_random_uuid(),l.id,'ba110000-0000-4000-8000-000000000004','badge-test-'||p||'-'||s,
 'create','badge-test','{}','{}',s,p,now()+interval '1 day'
from public.locations l cross join unnest(array['rubber','cassava','dried_cassava'])p
cross join unnest(array['queued','retry_wait','paused','correction_required','done'])s
where l.id::text like 'ba120000-%';
insert into public.rubber_bills(id,client_temp_id,local_bill_no,server_bill_no,idempotency_key,
 sync_status,record_status,location_id,bill_no,bill_date,customer_name,bill_type,weight,
 rubber_value,average_price,deduction_total,net_total,revision_no,created_by_user_id,created_by_name,created_by_phone)
values('ba130000-0000-4000-8000-000000000001','badge-test-rubber-queued','BADGE-TEST','BADGE-TEST','badge-test-bill',
 'synced','active','ba120000-0000-4000-8000-000000000001','BADGE-TEST',current_date,'Badge fixture','weighing',100,
 0,0,0,0,1,'ba110000-0000-4000-8000-000000000004','Badge test','badge-test');
insert into public.rubber_bill_items(bill_id,item_type,price,net_weight,sequence_no)
values('ba130000-0000-4000-8000-000000000001','weigh',0,100,1);
insert into public.rubber_bill_approval_requests(id,operation,location_id,client_temp_id,idempotency_key,base_revision_no,
 matched_reasons,proposed_payload,requested_by_user_id,requested_by_name,requested_by_phone)
select ('ba140000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'create','ba120000-0000-4000-8000-000000000001',
 'badge-test-request-'||n,'badge-test-request-'||n,0,array['price'],'{}','ba110000-0000-4000-8000-000000000004','Badge test','badge-test'
from generate_series(1,2)n;
update private.rubber_queue_jobs set target_request_id='ba140000-0000-4000-8000-000000000001'
where location_id='ba120000-0000-4000-8000-000000000001' and product_type='rubber' and state='retry_wait';

-- All assertions call the real public RPC, with PostgreSQL authenticated role.
create function pg_temp.badge_count(branch uuid, module text) returns bigint language sql as $$
 select coalesce((select item_count from public.get_actionable_badge_counts() where location_id=branch and module_id=module),0)
$$;
grant execute on function pg_temp.badge_count(uuid,text) to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','ba110000-0000-4000-8000-000000000004',true);
select extensions.is(pg_temp.badge_count('ba120000-0000-4000-8000-000000000001','rubber'),4::bigint,'ordinary admin: unpriced bill replaces duplicate queued work; target request remains work');
select extensions.is(pg_temp.badge_count('ba120000-0000-4000-8000-000000000001','cassava'),4::bigint,'cassava counts all four unfinished states, excludes done');
select extensions.is(pg_temp.badge_count('ba120000-0000-4000-8000-000000000001','dried-cassava'),4::bigint,'dried cassava counts correction_required as well as due states');
select extensions.is(pg_temp.badge_count('ba120000-0000-4000-8000-000000000002','rubber'),0::bigint,'unassigned branch stays hidden');
select extensions.is(pg_temp.badge_count('ba120000-0000-4000-8000-000000000003','rubber'),0::bigint,'closed branch stays hidden');
select extensions.is(pg_temp.badge_count('ba120000-0000-4000-8000-000000000001','cash'),0::bigint,'empty module stays absent/zero');
select set_config('request.jwt.claim.sub','ba110000-0000-4000-8000-000000000003',true);
select extensions.is(pg_temp.badge_count('ba120000-0000-4000-8000-000000000001','rubber'),5::bigint,'scoped approver sees extra approval and excludes queue target duplicate');
select set_config('request.jwt.claim.sub','ba110000-0000-4000-8000-000000000002',true);
select extensions.is(pg_temp.badge_count('ba120000-0000-4000-8000-000000000001','rubber'),5::bigint,'system manager retains approval count');
select extensions.is(pg_temp.badge_count('ba120000-0000-4000-8000-000000000002','cassava'),4::bigint,'system manager queue branch scope is preserved');
select set_config('request.jwt.claim.sub',(select id::text from public.profiles where role='super_admin' and is_active),true);
select extensions.is(pg_temp.badge_count('ba120000-0000-4000-8000-000000000001','rubber'),5::bigint,'super admin preserves exact distinct count');
select set_config('request.jwt.claim.sub','ba110000-0000-4000-8000-000000000005',true);
select extensions.is(pg_temp.badge_count('ba120000-0000-4000-8000-000000000001','cassava'),0::bigint,'user cannot read queue business work');
select set_config('request.jwt.claim.sub','ba110000-0000-4000-8000-000000000007',true);
select extensions.is(pg_temp.badge_count('ba120000-0000-4000-8000-000000000001','rubber'),0::bigint,'admin with no assigned branch gets no queue or bill work');
select set_config('request.jwt.claim.sub','ba110000-0000-4000-8000-000000000006',true);
select extensions.throws_ok($$select public.get_actionable_badge_counts()$$,'P0001','Inactive profile','inactive account rejected at SQL boundary');
reset role;
set local role anon;
select extensions.throws_ok($$select public.get_actionable_badge_counts()$$,'42501','permission denied for function get_actionable_badge_counts','anonymous cannot execute RPC');
reset role;
select extensions.ok(not has_function_privilege('authenticated','public.get_actionable_badge_counts_before_rex_payment()','execute'),'internal helper remains inaccessible');
select extensions.ok((select bool_and(provolatile='s' and prosecdef and proconfig=array['search_path=""']) from pg_proc where oid in (
 'public.get_actionable_badge_counts()'::regprocedure,'public.get_actionable_badge_counts_before_rex_payment()'::regprocedure)),
 'stable definer functions retain empty search_path');
select * from extensions.finish();
rollback;
