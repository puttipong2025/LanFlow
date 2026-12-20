-- Run on a disposable local database with the full app schema.
-- The transaction rolls back every fixture. Timings cover SQL only.
\set ON_ERROR_STOP on
begin;
set local statement_timeout = '60s';
create temporary table feed_fixture(actor uuid, branch uuid, code text);
insert into feed_fixture
select actor, gen_random_uuid(), 'F' || left(replace(gen_random_uuid()::text, '-', ''), 8)
from (select gen_random_uuid() actor offset 0) account cross join generate_series(1, 3);
insert into auth.users(id,aud,role)
select distinct actor,'authenticated','authenticated' from feed_fixture;
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features)
select distinct actor,'F'||left(actor::text,8),'Feed window fixture','admin'::public.app_role,true,true from feed_fixture;
insert into public.locations(id,name,code,show_dried_cassava_ui)
select branch,'Feed window fixture '||code,code,true from feed_fixture;
insert into public.user_locations(user_id,location_id)
select actor,branch from feed_fixture;
insert into public.rubber_bills(id,client_temp_id,local_bill_no,server_bill_no,idempotency_key,
  sync_status,record_status,location_id,bill_no,bill_date,customer_name,bill_type,product_type,
  weight,rubber_value,average_price,deduction_total,net_total,revision_no,created_at,client_created_at,
  created_by_user_id,created_by_name,created_by_phone)
select gen_random_uuid(), number, number, number, number, 'synced'::public.sync_status,'active'::public.record_status,branch,number,current_date,
  'Feed window fixture','weighing',product,100,100,1,0,100,1,now()+make_interval(secs=>n),
  now()+make_interval(secs=>n),actor,'Feed window fixture','fixture'
from feed_fixture cross join (values ('rubber'),('cassava'),('dried_cassava')) products(product)
cross join generate_series(1,101) n
cross join lateral (select code||'-'||product||'-'||n as number) bill;
create temporary table feed_sample(product text, branch uuid, page_size int, calls int, first_ms numeric, total_ms numeric);
do $$
declare scope record; product_name text; size int; run int; calls int; rows_seen int;
  first_ms numeric; started timestamptz; response jsonb; sort_at timestamptz; identity text;
begin
  for scope in select * from feed_fixture order by code loop
    perform set_config('request.jwt.claim.sub',scope.actor::text,true);
    foreach product_name in array array['rubber','cassava','dried_cassava'] loop
      perform set_config('request.headers',jsonb_build_object('x-lanflow-product',product_name)::text,true);
      for run in 0..12 loop
        foreach size in array (case when run%2=0 then array[150,50] else array[50,150] end) loop
          calls:=0; rows_seen:=0; sort_at:=null; identity:=null; started:=clock_timestamp();
          loop
            response:=public.get_rubber_bill_operational_feed_v2(scope.branch,'latest','any','',sort_at,identity,size);
            calls:=calls+1;
            if calls=1 then first_ms:=1000*extract(epoch from clock_timestamp()-started); end if;
            rows_seen:=rows_seen+jsonb_array_length(response->'rows');
            exit when not (response->>'hasMore')::boolean;
            sort_at:=(response->>'nextSortAt')::timestamptz;
            identity:=response->>'nextWorkIdentity';
            if calls>=3 or sort_at is null or identity is null then raise exception 'Unexpected cursor'; end if;
          end loop;
          if rows_seen is distinct from 101 then raise exception 'Expected 101 rows for %, got %',product_name,rows_seen; end if;
          if run>0 then
            insert into feed_sample values(product_name,scope.branch,size,calls,first_ms,1000*extract(epoch from clock_timestamp()-started));
          end if;
        end loop;
      end loop;
    end loop;
  end loop;
end $$;
select product,page_size,count(*) samples,count(distinct branch) branches,min(calls) min_calls,max(calls) max_calls,
  round(percentile_disc(.95) within group(order by first_ms),2) first_p95_ms,
  round(percentile_disc(.95) within group(order by total_ms),2) all_101_p95_ms
from feed_sample group by product,page_size order by product,page_size desc;
rollback;
