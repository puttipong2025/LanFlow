-- Fixture adapter: configure one branch through the production group RPC.
-- This file is included inside each test transaction and creates no app API.
-- Group settings tests use the caller's actual authorization below. Unrelated
-- business fixtures can use seed_branch_policy only while running as postgres.
create function pg_temp.configure_branch(loc uuid,section text,patch jsonb,expected integer) returns jsonb
language plpgsql as $$
declare s jsonb; l jsonb; g jsonb; policy jsonb; target uuid; result jsonb; expectations jsonb;
begin
 s:=public.get_branch_settings_groups();
 select v into l from jsonb_array_elements(s->'locations') v where v->>'id'=loc::text;
 if l is null then raise exception 'BRANCH_SETTINGS_NOT_FOUND' using errcode='P0002'; end if;
 select v into g from jsonb_array_elements(s->'groups') v where v->>'id'=l->>'groupId';
 target:=coalesce((g->>'id')::uuid,loc);
 policy:=coalesce(g->'settings',jsonb_build_object('purchaseUi',l->'purchaseUi','kipSettings',l->'kipSettings','fscSettings',l->'fscSettings'));
 policy:=jsonb_set(policy,array[section],policy->section||patch);
 select jsonb_agg(jsonb_build_object('id',v->'id','groupId',v->'groupId',
  'purchase',case when section='purchaseUi' then expected else (v->'purchaseUi'->>'revision')::integer end,
  'kip',case when section='kipSettings' then expected else (v->'kipSettings'->>'revision')::integer end,
  'fsc',case when section='fscSettings' then expected else (v->'fscSettings'->>'revision')::integer end)) into expectations
 from jsonb_array_elements(s->'locations') v where v->>'id'=loc::text;
 result:=public.save_branch_settings_group(jsonb_build_object('requestId',gen_random_uuid(),'groupId',target,'action','save',
  'revision',g->'revision','locationIds',jsonb_build_array(loc),'settings',policy,'expectedLocations',expectations,
  'expectedGroups',jsonb_build_object('00000000-0000-4000-8000-000000000000',s->'ungrouped'->'revision')
   ||case when g is null then '{}'::jsonb else jsonb_build_object(target::text,g->'revision') end));
 select v->section into result from jsonb_array_elements(result->'state'->'locations') v where v->>'id'=loc::text;
 return result;
end $$;
create function pg_temp.seed_branch_policy(loc uuid,section text,patch jsonb) returns jsonb
language plpgsql as $$
declare previous_actor text:=current_setting('request.jwt.claim.sub',true); revision integer; result jsonb;
begin
 if current_user not in ('postgres','supabase_admin') then raise exception 'Fixture setup requires postgres'; end if;
 select case section when 'purchaseUi' then purchase_ui_revision when 'kipSettings' then kip_ui_revision else fsc_coupon_revision end
 into strict revision from public.locations where id=loc;
 perform set_config('request.jwt.claim.sub',(select id::text from public.profiles where role='super_admin' and is_active limit 1),true);
 result:=pg_temp.configure_branch(loc,section,patch,revision);
 perform set_config('request.jwt.claim.sub',coalesce(previous_actor,''),true);
 return result;
end $$;
create function pg_temp.save_kip_settings(loc uuid,visible boolean,rate numeric,revision integer) returns jsonb
language sql as $$select pg_temp.configure_branch(loc,'kipSettings',jsonb_build_object('visible',visible,'rate',rate),revision)$$;
create function pg_temp.save_purchase_ui_visibility(loc uuid,rubber boolean,cassava boolean,revision integer,dried boolean default null) returns jsonb
language sql as $$select pg_temp.configure_branch(loc,'purchaseUi',jsonb_build_object('rubber',rubber,'cassava',cassava)
 ||case when dried is null then '{}'::jsonb else jsonb_build_object('dried_cassava',dried) end,revision)$$;
create function pg_temp.save_fsc_coupon_settings(loc uuid,enabled boolean,revision integer,mode text default null,rate numeric default null,notice jsonb default null) returns jsonb
language sql as $$select pg_temp.configure_branch(loc,'fscSettings',jsonb_build_object('enabled',enabled)
 ||case when mode is null then '{}'::jsonb else jsonb_build_object('mode',mode) end
 ||case when rate is null then '{}'::jsonb else jsonb_build_object('rate',rate) end
 ||case when notice is null then '{}'::jsonb else jsonb_build_object('notice',notice) end,revision)$$;
