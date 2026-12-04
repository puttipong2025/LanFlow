begin;
create extension if not exists pgtap with schema extensions;
select extensions.no_plan();
insert into auth.users(id,aud,role) values
 ('fd010000-0000-4000-8000-000000000001','authenticated','authenticated'),
 ('fd010000-0000-4000-8000-000000000002','authenticated','authenticated');
insert into public.profiles(id,phone,name,role,is_active,can_access_super_admin_features) values
 ('fd010000-0000-4000-8000-000000000001','0899104001','Readout admin','admin',true,false),
 ('fd010000-0000-4000-8000-000000000002','0899104002','Readout manager','admin',true,true);
insert into public.locations(id,name,code,is_active) values
 ('fd020000-0000-4000-8000-000000000001','Readout A','ROA',true),
 ('fd020000-0000-4000-8000-000000000002','Readout B','ROB',true),
 ('fd020000-0000-4000-8000-000000000003','Readout C','ROC',true);
insert into public.user_locations(user_id,location_id,is_primary) values
 ('fd010000-0000-4000-8000-000000000001','fd020000-0000-4000-8000-000000000001',true);
insert into public.rubber_weight_alert_groups(id,threshold_kg,product_type) values
 ('fd030000-0000-4000-8000-000000000001',10000,'rubber');
insert into public.rubber_weight_alert_group_locations(group_id,location_id,product_type) values
 ('fd030000-0000-4000-8000-000000000001','fd020000-0000-4000-8000-000000000001','rubber'),
 ('fd030000-0000-4000-8000-000000000001','fd020000-0000-4000-8000-000000000002','rubber');
insert into public.dashboard_branch_snapshots(location_id,status,source_version,snapshot_version,summary,calculated_at)
 select id,'ready',1,1,private.calculate_dashboard_summary(id),now() from public.locations where id in
 ('fd020000-0000-4000-8000-000000000001','fd020000-0000-4000-8000-000000000002')
 on conflict(location_id) do update set status='ready',summary=excluded.summary,calculated_at=excluded.calculated_at;
update public.dashboard_branch_snapshots set summary=jsonb_set(jsonb_set(summary,
 '{rubberRemaining,netWeight}','6000'),'{cassava,rubberRemaining,netWeight}','6000')
 where location_id='fd020000-0000-4000-8000-000000000001';
select set_config('request.jwt.claim.sub','fd010000-0000-4000-8000-000000000001',true);
set local role authenticated;
select extensions.is((public.get_branch_threshold_alert_check()->>'configuredWeightCount')::integer,1,'ordinary admin checks only its assigned shared weight group');
select extensions.is((select count(*)::integer from jsonb_array_elements(public.get_branch_threshold_alert_check()->'candidates') c where c->>'kind' in('weight','cassava_weight')),0,'6000 + 6000 is not aggregated into a 12000 alert');
select extensions.is((select (r->>'weightThresholdKg')::integer from jsonb_array_elements(public.get_dashboard_branch_summaries()) r where r->>'locationId'='fd020000-0000-4000-8000-000000000001'),10000,'branch readout uses the canonical shared threshold');
select extensions.is((select (r#>>'{summary,products,cassava,remainingWeight}')::numeric from jsonb_array_elements(public.get_dashboard_branch_summaries()) r where r->>'locationId'='fd020000-0000-4000-8000-000000000001'),6000::numeric,'cassava has its own branch readout');
select extensions.is((select count(*)::integer from jsonb_array_elements(public.get_dashboard_branch_summaries()) r where r->>'locationId'='fd020000-0000-4000-8000-000000000002'),0,'branch B is not exposed to admin A');
select extensions.throws_ok($$select public.list_rubber_weight_alert_groups()$$,'P0001',null,'ordinary admin cannot edit shared weight settings');
reset role;
update public.dashboard_branch_snapshots set summary=jsonb_set(summary,'{rubberRemaining,netWeight}','11000') where location_id='fd020000-0000-4000-8000-000000000001';
set local role authenticated;
select extensions.is((select string_agg(c->>'kind',',' order by c->>'kind') from jsonb_array_elements(public.get_branch_threshold_alert_check()->'candidates') c),'weight','only rubber exceeds the shared threshold');
reset role;
update public.dashboard_branch_snapshots set summary=jsonb_set(jsonb_set(summary,'{rubberRemaining,netWeight}','6000'),'{cassava,rubberRemaining,netWeight}','11000') where location_id='fd020000-0000-4000-8000-000000000001';
set local role authenticated;
select extensions.is((select string_agg(c->>'kind',',' order by c->>'kind') from jsonb_array_elements(public.get_branch_threshold_alert_check()->'candidates') c),'cassava_weight','only cassava exceeds the shared threshold');
reset role;
update public.dashboard_branch_snapshots set summary=jsonb_set(summary,'{rubberRemaining,netWeight}','11000') where location_id='fd020000-0000-4000-8000-000000000001';
set local role authenticated;
select extensions.is((select count(*)::integer from jsonb_array_elements(public.get_branch_threshold_alert_check()->'candidates') c where c->>'kind' in('weight','cassava_weight')),2,'one branch has separate rubber and cassava candidates');
reset role;
update public.dashboard_branch_snapshots set summary=jsonb_set(jsonb_set(summary,'{rubberRemaining,netWeight}','10000'),'{cassava,rubberRemaining,netWeight}','10000') where location_id='fd020000-0000-4000-8000-000000000001';
set local role authenticated;
select extensions.is((select count(*)::integer from jsonb_array_elements(public.get_branch_threshold_alert_check()->'candidates') c where c->>'kind' in('weight','cassava_weight')),0,'equality is not over threshold');
reset role;
update public.dashboard_branch_snapshots set summary=summary-'cassava' where location_id='fd020000-0000-4000-8000-000000000001';
set local role authenticated;
select extensions.is((select r#>'{summary,products,cassava}' from jsonb_array_elements(public.get_dashboard_branch_summaries()) r where r->>'locationId'='fd020000-0000-4000-8000-000000000001'),'null'::jsonb,'legacy snapshot marks missing cassava as unavailable instead of zero');
select extensions.is((select count(*)::integer from jsonb_array_elements(public.get_branch_threshold_alert_check()->'unavailable') c where c->>'kind'='cassava_weight'),1,'legacy cassava alert remains unavailable');
select set_config('request.jwt.claim.sub','fd010000-0000-4000-8000-000000000002',true);
select set_config('lanflow.purchase_product','',true);
select set_config('request.headers','{"x-lanflow-product":"cassava"}',true);
select extensions.ok((select exists(select 1 from jsonb_array_elements(public.list_rubber_weight_alert_groups()->'groups') g where g->>'id'='fd030000-0000-4000-8000-000000000001')),'cassava settings read the same canonical groups');
select extensions.is(current_setting('lanflow.purchase_product',true),'','shared list restores the caller product context');
select public.create_rubber_weight_alert_group(array['fd020000-0000-4000-8000-000000000003'::uuid],12000);
select extensions.is(current_setting('lanflow.purchase_product',true),'','shared create restores the caller product context');
reset role;
select extensions.is((select count(*)::integer from public.rubber_weight_alert_groups where product_type='cassava'),0,'cassava-header create did not duplicate product-specific groups');
select extensions.is((select g.threshold_kg from public.rubber_weight_alert_groups g join public.rubber_weight_alert_group_locations m on m.group_id=g.id where m.location_id='fd020000-0000-4000-8000-000000000003'),12000,'new shared group retains requested threshold');
select extensions.ok(not has_function_privilege('anon','public.get_dashboard_branch_summaries()','execute'),'anonymous readout RPC stays denied');
select extensions.ok(not has_function_privilege('authenticated','private.get_money_weight_threshold_alert_check()','execute'),'private alert implementation remains inaccessible');
select * from extensions.finish();
rollback;
