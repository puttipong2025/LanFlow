-- Only installed by the loopback-only benchmark in its dedicated disposable database.
truncate auth.users, public.profiles, public.locations cascade;
select cron.alter_job(jobid, active:=false) from cron.job;
insert into auth.users(id,aud,role) values('ba010000-0000-4000-8000-000000000001','authenticated','authenticated');
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features)
values('ba010000-0000-4000-8000-000000000001','badge-benchmark','Badge benchmark','admin',true,true);
insert into public.locations(id,name,code,is_active)
select ('ba020000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'Badge fixture '||n,'BADGE'||n,true
from generate_series(1,6) n;
insert into public.user_locations(user_id,location_id,is_primary)
select 'ba010000-0000-4000-8000-000000000001',id,code='BADGE1' from public.locations;

-- Real relational work: 100 unpriced bills and 100 pending approvals per branch.
insert into public.rubber_bills(id,client_temp_id,local_bill_no,server_bill_no,idempotency_key,
 sync_status,record_status,location_id,bill_no,bill_date,customer_name,bill_type,weight,
 rubber_value,average_price,deduction_total,net_total,revision_no,created_by_user_id,created_by_name,created_by_phone)
select ('ba030000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'badge-bill-'||n,'BADGE-'||n,'BADGE-'||n,'badge-bill-'||n,
 'synced','active',('ba020000-0000-4000-8000-'||lpad((1+(n-1)%6)::text,12,'0'))::uuid,'BADGE-'||n,current_date,
 'Synthetic benchmark','weighing',100,0,0,0,0,1,'ba010000-0000-4000-8000-000000000001','Badge benchmark','badge-benchmark'
from generate_series(1,600) n;
insert into public.rubber_bill_items(bill_id,item_type,price,net_weight,sequence_no)
select id,'weigh',0,100,1 from public.rubber_bills;
insert into public.rubber_bill_approval_requests(id,operation,location_id,client_temp_id,idempotency_key,base_revision_no,
 matched_reasons,proposed_payload,requested_by_user_id,requested_by_name,requested_by_phone)
select ('ba040000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'create',
 ('ba020000-0000-4000-8000-'||lpad((1+(n-1)%6)::text,12,'0'))::uuid,'badge-request-'||n,'badge-request-'||n,0,array['price'],
 '{}','ba010000-0000-4000-8000-000000000001','Badge benchmark','badge-benchmark'
from generate_series(1,600) n;
