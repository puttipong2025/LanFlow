-- Settings remain readable on locations. A group policy and its projections
-- are changed together, retaining branch-specific revisions and rate history.
create table public.branch_settings_groups (
 id uuid primary key default gen_random_uuid(),
 group_number bigint generated always as identity unique,
 revision integer not null default 1 check(revision>0),
 settings jsonb not null,
 updated_by uuid references public.profiles(id),
 updated_at timestamptz not null default now()
);
create table public.branch_settings_group_locations (
 location_id uuid primary key references public.locations(id),
 group_id uuid not null references public.branch_settings_groups(id) on delete cascade
);
create index branch_settings_group_members on public.branch_settings_group_locations(group_id);
create table private.branch_settings_group_commands (
 request_id uuid primary key,
 actor_id uuid not null references public.profiles(id),
 command jsonb not null, receipt jsonb not null,
 created_at timestamptz not null default now()
);
alter table public.branch_settings_groups enable row level security;
alter table public.branch_settings_group_locations enable row level security;
revoke all on public.branch_settings_groups,public.branch_settings_group_locations from public,anon,authenticated;
revoke all on private.branch_settings_group_commands from public,anon,authenticated;

create function private.branch_settings_values(l public.locations) returns jsonb
language sql immutable set search_path='' as $$
 select jsonb_build_object(
 'purchaseUi',jsonb_build_object('rubber',l.show_rubber_ui,'cassava',l.show_cassava_ui,'dried_cassava',l.show_dried_cassava_ui,'revision',0),
 'kipSettings',jsonb_build_object('visible',l.show_kip_ui,'rate',coalesce(l.kip_exchange_rate,0),'revision',0),
 'fscSettings',jsonb_strip_nulls(jsonb_build_object('enabled',l.show_fsc_coupon,'mode',l.rubber_bill_mode,'rate',l.fsc_rate,'notice',l.fsc_notice,'revision',0)))
$$;
create function private.branch_settings_location(l public.locations) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('id',l.id,'name',l.name,'code',coalesce(l.code,''),'active',l.is_active,
 'groupId',(select group_id from public.branch_settings_group_locations where location_id=l.id))
 || jsonb_build_object(
 'purchaseUi',private.branch_settings_values(l)->'purchaseUi'||jsonb_build_object('revision',l.purchase_ui_revision),
 'kipSettings',private.branch_settings_values(l)->'kipSettings'||jsonb_build_object('revision',l.kip_ui_revision),
 'fscSettings',private.branch_settings_values(l)->'fscSettings'||jsonb_build_object('revision',l.fsc_coupon_revision))
$$;
create function public.get_branch_settings_groups() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not coalesce(private.is_active_user() and private.can_access_super_admin_features(),false) then
  raise exception 'BRANCH_SETTINGS_FORBIDDEN' using errcode='42501'; end if;
 return jsonb_build_object(
 'groups',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'number',g.group_number,'revision',g.revision,
  'settings',g.settings,'locationIds',(select jsonb_agg(m.location_id order by m.location_id)
   from public.branch_settings_group_locations m where m.group_id=g.id)) order by g.group_number)
  from public.branch_settings_groups g),'[]'::jsonb),
 'locations',coalesce((select jsonb_agg(private.branch_settings_location(l) order by l.name,l.id) from public.locations l),'[]'::jsonb));
end $$;

create function public.get_branch_settings_group_command(p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 perform 1 from public.profiles where id=auth.uid() for share;
 if not coalesce(private.is_active_user() and private.can_access_super_admin_features(),false) then
  raise exception 'BRANCH_SETTINGS_FORBIDDEN' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('branch-settings-groups',0));
 select receipt into result from private.branch_settings_group_commands where request_id=p_request_id and actor_id=auth.uid();
 return result;
end $$;

-- Legacy writers participate in the same lock, including four-argument clients.
create function private.assert_branch_settings_ungrouped(p_location_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.profiles where id=auth.uid() for share;
 if not coalesce(private.is_active_user() and private.can_access_super_admin_features(),false) then
  raise exception 'BRANCH_SETTINGS_FORBIDDEN' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('branch-settings-groups',0));
 if exists(select 1 from public.branch_settings_group_locations where location_id=p_location_id) then
  raise exception 'BRANCH_SETTINGS_GROUPED: กรุณาโหลดหน้าใหม่และตั้งค่าผ่านกลุ่ม' using errcode='40001'; end if;
end $$;
do $$
declare signature text; definition text;
begin
 foreach signature in array array[
  'public.save_purchase_ui_visibility(uuid,boolean,boolean,integer)',
  'public.save_purchase_ui_visibility(uuid,boolean,boolean,integer,boolean)',
  'public.save_kip_settings(uuid,boolean,numeric,integer)',
  'public.save_fsc_coupon_settings(uuid,boolean,integer,text,numeric,jsonb)'] loop
  definition:=pg_get_functiondef(signature::regprocedure);
  -- Preserve each legacy RPC's authorization error contract before grouping.
  definition:=replace(definition,'perform private.assert_branch_settings_ungrouped(p_location_id);','');
  definition:=regexp_replace(definition,'\mend if;','end if;'||chr(10)||' perform private.assert_branch_settings_ungrouped(p_location_id);','i');
  execute definition;
 end loop;
end $$;

-- Also protect direct table writes: only a value matching the group policy may
-- be stored for a member. The policy is updated before its projections.
create function private.guard_branch_settings_projection() returns trigger
language plpgsql security definer set search_path='' as $$
declare policy jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('branch-settings-groups',0));
 select g.settings into policy from public.branch_settings_groups g
 join public.branch_settings_group_locations m on m.group_id=g.id where m.location_id=new.id;
 if policy is not null and (
  (new.purchase_ui_revision is distinct from old.purchase_ui_revision and
   ((new.show_rubber_ui,new.show_cassava_ui,new.show_dried_cassava_ui) is not distinct from (old.show_rubber_ui,old.show_cassava_ui,old.show_dried_cassava_ui) or new.purchase_ui_revision<>old.purchase_ui_revision+1))
  or (new.kip_ui_revision is distinct from old.kip_ui_revision and
   ((new.show_kip_ui,new.kip_exchange_rate) is not distinct from (old.show_kip_ui,old.kip_exchange_rate) or new.kip_ui_revision<>old.kip_ui_revision+1))
  or (new.fsc_coupon_revision is distinct from old.fsc_coupon_revision and
   ((new.show_fsc_coupon,new.rubber_bill_mode,new.fsc_rate,new.fsc_notice) is not distinct from (old.show_fsc_coupon,old.rubber_bill_mode,old.fsc_rate,old.fsc_notice) or new.fsc_coupon_revision<>old.fsc_coupon_revision+1))) then
  raise exception 'BRANCH_SETTINGS_REVISION_REQUIRED' using errcode='40001'; end if;
 if policy is not null and (
  ((new.show_rubber_ui,new.show_cassava_ui,new.show_dried_cassava_ui) is distinct from (old.show_rubber_ui,old.show_cassava_ui,old.show_dried_cassava_ui)
   and private.branch_settings_values(new)->'purchaseUi' is distinct from policy->'purchaseUi')
  or ((new.show_kip_ui,new.kip_exchange_rate) is distinct from (old.show_kip_ui,old.kip_exchange_rate)
   and private.branch_settings_values(new)->'kipSettings' is distinct from policy->'kipSettings')
  or ((new.show_fsc_coupon,new.rubber_bill_mode,new.fsc_rate,new.fsc_notice) is distinct from (old.show_fsc_coupon,old.rubber_bill_mode,old.fsc_rate,old.fsc_notice)
   and private.branch_settings_values(new)->'fscSettings' is distinct from policy->'fscSettings')) then
  raise exception 'BRANCH_SETTINGS_GROUPED' using errcode='40001'; end if;
 return new;
end $$;
create trigger guard_branch_settings_projection before update of show_rubber_ui,show_cassava_ui,show_dried_cassava_ui,
 show_kip_ui,kip_exchange_rate,show_fsc_coupon,rubber_bill_mode,fsc_rate,fsc_notice,purchase_ui_revision,kip_ui_revision,fsc_coupon_revision on public.locations
for each row execute function private.guard_branch_settings_projection();

create function public.save_branch_settings_group(p_command jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 command_id uuid; target uuid; actor uuid:=auth.uid(); action text; policy jsonb; old_policy jsonb;
 members uuid[]; affected uuid[]; previous uuid[]; source_groups uuid[]; branch_id uuid;
 group_row public.branch_settings_groups; l public.locations; e jsonb; receipt jsonb; cached private.branch_settings_group_commands;
 purchase jsonb; kip jsonb; fsc jsonb; new_rate numeric; changed boolean; dirty boolean:=false;
begin
 perform 1 from public.profiles where id=actor for share;
 if not coalesce(private.is_active_user() and private.can_access_super_admin_features(),false) then
  raise exception 'BRANCH_SETTINGS_FORBIDDEN' using errcode='42501'; end if;
 if jsonb_typeof(p_command) is distinct from 'object' or jsonb_typeof(p_command->'locationIds') is distinct from 'array'
  or jsonb_typeof(p_command->'expectedLocations') is distinct from 'array' or jsonb_typeof(p_command->'expectedGroups') is distinct from 'object'
  or jsonb_array_length(p_command->'locationIds')>1000 or jsonb_array_length(p_command->'expectedLocations')>1000
  or exists(select 1 from jsonb_object_keys(p_command) k where k not in ('requestId','groupId','action','revision','locationIds','settings','expectedLocations','expectedGroups')) then
  raise exception 'BRANCH_SETTINGS_INVALID' using errcode='22023'; end if;
 command_id:=(p_command->>'requestId')::uuid; target:=(p_command->>'groupId')::uuid; action:=p_command->>'action';
 if command_id is null or target is null or action is null or action not in ('save','delete') then
  raise exception 'BRANCH_SETTINGS_INVALID' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('branch-settings-groups',0));
 select * into cached from private.branch_settings_group_commands where request_id=command_id;
 if found then
  if cached.actor_id<>actor or cached.command<>p_command then raise exception 'BRANCH_SETTINGS_COMMAND_CONFLICT' using errcode='40001'; end if;
  return cached.receipt;
 end if;
 select * into group_row from public.branch_settings_groups where id=target;
 if found then
  if (p_command->>'revision')::integer is distinct from group_row.revision then raise exception 'BRANCH_SETTINGS_CONFLICT' using errcode='40001'; end if;
 elsif p_command->'revision' is distinct from 'null'::jsonb or action='delete' then
  raise exception 'BRANCH_SETTINGS_NOT_FOUND' using errcode='P0002';
 end if;
 select coalesce(array_agg((v#>>'{}')::uuid order by v#>>'{}'),array[]::uuid[]) into members from jsonb_array_elements(p_command->'locationIds') v;
 if exists(select 1 from unnest(members) id group by id having count(*)>1) or array_position(members,null) is not null
  or (action='save' and cardinality(members)=0) or (action='delete' and (cardinality(members)>0 or p_command->'settings' is distinct from 'null'::jsonb)) then
  raise exception 'BRANCH_SETTINGS_INVALID' using errcode='22023'; end if;
 select coalesce(array_agg(location_id),array[]::uuid[]) into previous from public.branch_settings_group_locations where group_id=target;
 select array_agg(distinct id order by id) into affected from unnest(previous||members) id;
 -- Follow the existing FSC writer's advisory-before-row order, sorted by UUID.
 foreach branch_id in array coalesce(affected,array[]::uuid[]) loop
  perform pg_advisory_xact_lock(hashtextextended(branch_id::text,0));
 end loop;
 perform 1 from public.locations where id=any(affected) order by id for update;
 if exists(select 1 from unnest(members) requested(location_id) left join public.locations loc on loc.id=requested.location_id
  where loc.id is null or (not loc.is_active and not(requested.location_id=any(previous)))) then
  raise exception 'BRANCH_SETTINGS_LOCATION_NOT_FOUND' using errcode='P0002'; end if;
 if jsonb_array_length(p_command->'expectedLocations')<>coalesce(cardinality(affected),0)
  or (select count(distinct v->>'id') from jsonb_array_elements(p_command->'expectedLocations') v)<>coalesce(cardinality(affected),0) then
  raise exception 'BRANCH_SETTINGS_CONFLICT' using errcode='40001'; end if;
 foreach branch_id in array coalesce(affected,array[]::uuid[]) loop
  select * into l from public.locations where id=branch_id;
  select v into e from jsonb_array_elements(p_command->'expectedLocations') v where (v->>'id')::uuid=branch_id;
  if e is null or (e->>'purchase')::integer is distinct from l.purchase_ui_revision
   or (e->>'kip')::integer is distinct from l.kip_ui_revision or (e->>'fsc')::integer is distinct from l.fsc_coupon_revision
   or (e->>'groupId')::uuid is distinct from (select group_id from public.branch_settings_group_locations where location_id=branch_id) then
   raise exception 'BRANCH_SETTINGS_CONFLICT' using errcode='40001'; end if;
 end loop;
 select coalesce(array_agg(distinct group_id),array[]::uuid[]) into source_groups
 from public.branch_settings_group_locations where location_id=any(affected);
 foreach branch_id in array source_groups loop
  if (p_command->'expectedGroups'->>branch_id::text)::integer is distinct from (select revision from public.branch_settings_groups where id=branch_id) then
   raise exception 'BRANCH_SETTINGS_CONFLICT' using errcode='40001'; end if;
 end loop;
 if action='save' then
  policy:=p_command->'settings'; purchase:=policy->'purchaseUi'; kip:=policy->'kipSettings'; fsc:=policy->'fscSettings';
  if jsonb_typeof(policy) is distinct from 'object' or jsonb_typeof(purchase) is distinct from 'object'
   or jsonb_typeof(kip) is distinct from 'object' or jsonb_typeof(fsc) is distinct from 'object'
   or exists(select 1 from unnest(array['rubber','cassava','dried_cassava']) k where jsonb_typeof(purchase->k) is distinct from 'boolean')
   or jsonb_typeof(kip->'visible') is distinct from 'boolean' or jsonb_typeof(kip->'rate') is distinct from 'number'
   or jsonb_typeof(fsc->'enabled') is distinct from 'boolean' or fsc->>'mode' is null or fsc->>'mode' not in ('legacy','normal','choice')
   or jsonb_typeof(fsc->'rate') is distinct from 'number' or (fsc->>'rate')::numeric<0 or (fsc->>'rate')::numeric>9999
   or (fsc->>'rate')::numeric<>round((fsc->>'rate')::numeric,2)
   or (fsc ? 'notice' and not coalesce(private.valid_fsc_notice(fsc->'notice'),false)) then
   raise exception 'BRANCH_SETTINGS_INVALID' using errcode='22023'; end if;
  new_rate:=(kip->>'rate')::numeric;
  if new_rate<0 or new_rate>999999 or new_rate<>round(new_rate,4) or ((kip->>'visible')::boolean and new_rate=0) then
   raise exception 'BRANCH_SETTINGS_INVALID_RATE' using errcode='22023'; end if;
  -- Store only validated keys; branch revisions are never group policy.
  policy:=jsonb_build_object('purchaseUi',jsonb_build_object('rubber',(purchase->>'rubber')::boolean,'cassava',(purchase->>'cassava')::boolean,
   'dried_cassava',(purchase->>'dried_cassava')::boolean,'revision',0),
   'kipSettings',jsonb_build_object('visible',(kip->>'visible')::boolean,'rate',new_rate,'revision',0),
   'fscSettings',jsonb_strip_nulls(jsonb_build_object('enabled',(fsc->>'enabled')::boolean,'mode',fsc->>'mode','rate',(fsc->>'rate')::numeric,'notice',fsc->'notice','revision',0)));
  dirty:=group_row.id is null or group_row.settings is distinct from policy or previous @> members is not true or members @> previous is not true;
  if group_row.id is null then
   insert into public.branch_settings_groups(id,settings,updated_by) values(target,policy,actor);
  elsif dirty then
   update public.branch_settings_groups set settings=policy,revision=revision+1,updated_by=actor,updated_at=now() where id=target;
  end if;
  delete from public.branch_settings_group_locations where group_id=target and not(location_id=any(members));
  insert into public.branch_settings_group_locations(location_id,group_id) select id,target from unnest(members) id
  on conflict(location_id) do update set group_id=excluded.group_id;
  foreach branch_id in array members loop
   select * into l from public.locations where id=branch_id; old_policy:=private.branch_settings_values(l);
   if old_policy->'purchaseUi' is distinct from policy->'purchaseUi' then
    update public.locations set show_rubber_ui=(purchase->>'rubber')::boolean,show_cassava_ui=(purchase->>'cassava')::boolean,
     show_dried_cassava_ui=(purchase->>'dried_cassava')::boolean,purchase_ui_revision=purchase_ui_revision+1 where id=branch_id;
   end if;
   if old_policy->'kipSettings' is distinct from policy->'kipSettings' then
    update public.locations set show_kip_ui=(kip->>'visible')::boolean,kip_exchange_rate=nullif(new_rate,0),kip_ui_revision=kip_ui_revision+1
     where id=branch_id returning * into l;
    if new_rate>0 then insert into private.kip_rate_history(location_id,revision,rate,actor_id) values(branch_id,l.kip_ui_revision,new_rate,actor); end if;
   end if;
   if old_policy->'fscSettings' is distinct from policy->'fscSettings' then
    update public.locations set show_fsc_coupon=(fsc->>'enabled')::boolean,rubber_bill_mode=fsc->>'mode',fsc_rate=(fsc->>'rate')::numeric,
     fsc_notice=fsc->'notice',fsc_coupon_revision=fsc_coupon_revision+1 where id=branch_id;
   end if;
  end loop;
 else
  delete from public.branch_settings_groups where id=target;
 end if;
 -- A move updates source memberships and drops empty sources atomically.
 update public.branch_settings_groups set revision=revision+1,updated_by=actor,updated_at=now()
 where id=any(source_groups) and id<>target and exists(select 1 from public.branch_settings_group_locations where group_id=id);
 delete from public.branch_settings_groups g where not exists(select 1 from public.branch_settings_group_locations m where m.group_id=g.id);
 receipt:=jsonb_build_object('requestId',command_id,'state',public.get_branch_settings_groups());
 insert into private.branch_settings_group_commands(request_id,actor_id,command,receipt) values(command_id,actor,p_command,receipt);
 return receipt;
exception when invalid_text_representation or numeric_value_out_of_range then
 raise exception 'BRANCH_SETTINGS_INVALID' using errcode='22023';
end $$;

revoke all on function private.branch_settings_values(public.locations),private.branch_settings_location(public.locations),
 private.assert_branch_settings_ungrouped(uuid),private.guard_branch_settings_projection() from public,anon,authenticated;
revoke all on function public.get_branch_settings_groups(),public.save_branch_settings_group(jsonb),public.get_branch_settings_group_command(uuid) from public,anon;
grant execute on function public.get_branch_settings_groups(),public.save_branch_settings_group(jsonb),public.get_branch_settings_group_command(uuid) to authenticated;
notify pgrst,'reload schema';
