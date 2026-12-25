-- The singleton is a policy, not a numbered group. Existing readers still use locations.
create table public.branch_settings_defaults (
 singleton boolean primary key default true check(singleton),
 revision integer not null default 1 check(revision>0), settings jsonb not null,
 updated_by uuid references public.profiles(id), updated_at timestamptz not null default now()
);
alter table public.branch_settings_defaults enable row level security;
revoke all on public.branch_settings_defaults from public,anon,authenticated;
alter table public.branch_settings_groups add constraint branch_settings_group_reserved_id check(id<>'00000000-0000-4000-8000-000000000000'::uuid);
insert into public.branch_settings_defaults(singleton,settings) values(true,
 '{"purchaseUi":{"rubber":true,"cassava":false,"dried_cassava":false,"revision":0},"kipSettings":{"visible":false,"rate":0,"revision":0},"fscSettings":{"enabled":false,"mode":"legacy","rate":1.5,"revision":0}}');

create function private.project_branch_settings(ids uuid[],policy jsonb,actor uuid) returns void
language plpgsql security definer set search_path='' as $$
declare branch_id uuid; l public.locations; old_policy jsonb; purchase jsonb:=policy->'purchaseUi'; kip jsonb:=policy->'kipSettings'; fsc jsonb:=policy->'fscSettings'; new_rate numeric:=(kip->>'rate')::numeric;
begin
 foreach branch_id in array coalesce(ids,array[]::uuid[]) loop
  perform pg_advisory_xact_lock(hashtextextended(branch_id::text,0));
 end loop;
 perform 1 from public.locations where id=any(ids) order by id for update;
 foreach branch_id in array coalesce(ids,array[]::uuid[]) loop
  select * into strict l from public.locations where id=branch_id;
  old_policy:=private.branch_settings_values(l);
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
end $$;

-- Old stored receipts predate the singleton. Add only missing metadata; never replay them.
create function private.branch_settings_receipt(receipt jsonb) returns jsonb
language sql stable set search_path='' as $$
 select case when receipt is null or receipt->'state' ? 'ungrouped' then receipt else
  jsonb_set(receipt,'{state,ungrouped}',(select jsonb_build_object('revision',revision,'settings',settings) from public.branch_settings_defaults where singleton)) end
$$;

create or replace function public.get_branch_settings_groups() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not coalesce(private.is_active_user() and private.can_access_super_admin_features(),false) then
  raise exception 'BRANCH_SETTINGS_FORBIDDEN' using errcode='42501'; end if;
 return jsonb_build_object(
 'ungrouped',(select jsonb_build_object('revision',revision,'settings',settings) from public.branch_settings_defaults where singleton),
 'groups',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'number',g.group_number,'revision',g.revision,
  'settings',g.settings,'locationIds',(select jsonb_agg(m.location_id order by m.location_id)
   from public.branch_settings_group_locations m where m.group_id=g.id)) order by g.group_number)
  from public.branch_settings_groups g),'[]'::jsonb),
 'locations',coalesce((select jsonb_agg(private.branch_settings_location(l) order by l.name,l.id) from public.locations l),'[]'::jsonb));
end $$;
create or replace function public.get_branch_settings_group_command(p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 perform 1 from public.profiles where id=auth.uid() for share;
 if not coalesce(private.is_active_user() and private.can_access_super_admin_features(),false) then
  raise exception 'BRANCH_SETTINGS_FORBIDDEN' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('branch-settings-groups',0));
 select receipt into result from private.branch_settings_group_commands where request_id=p_request_id and actor_id=auth.uid();
 return private.branch_settings_receipt(result);
end $$;
create or replace function private.guard_branch_settings_projection() returns trigger
language plpgsql security definer set search_path='' as $$
declare policy jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('branch-settings-groups',0));
 select g.settings into policy from public.branch_settings_groups g
 join public.branch_settings_group_locations m on m.group_id=g.id where m.location_id=new.id;
 if policy is null then select settings into policy from public.branch_settings_defaults where singleton; end if;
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
-- Preserve the legacy direct-write authorization errors before projection validation.
alter trigger guard_branch_settings_projection on public.locations rename to zz_guard_branch_settings_projection;
create or replace function public.save_branch_settings_group(p_command jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 command_id uuid; target uuid; actor uuid:=auth.uid(); action text; policy jsonb;
 members uuid[]; affected uuid[]; previous uuid[]; released uuid[]; branch_id uuid;
 group_row public.branch_settings_groups; l public.locations; e jsonb; receipt jsonb; cached private.branch_settings_group_commands;
 purchase jsonb; kip jsonb; fsc jsonb; new_rate numeric; dirty boolean:=false; is_default boolean; defaults public.branch_settings_defaults;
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
  return private.branch_settings_receipt(cached.receipt);
 end if;
 select * into defaults from public.branch_settings_defaults where singleton;
 is_default:=target='00000000-0000-4000-8000-000000000000'::uuid;
 if (p_command->'expectedGroups'->>'00000000-0000-4000-8000-000000000000')::integer is distinct from defaults.revision then
  raise exception 'BRANCH_SETTINGS_CONFLICT' using errcode='40001'; end if;
 if is_default then
  if action<>'save' then raise exception 'BRANCH_SETTINGS_INVALID' using errcode='22023'; end if;
  group_row.id:=target; group_row.revision:=defaults.revision; group_row.settings:=defaults.settings;
 else
  select * into group_row from public.branch_settings_groups where id=target;
 end if;
 if group_row.id is not null then
  if (p_command->>'revision')::integer is distinct from group_row.revision then raise exception 'BRANCH_SETTINGS_CONFLICT' using errcode='40001'; end if;
 elsif p_command->'revision' is distinct from 'null'::jsonb or action='delete' then
  raise exception 'BRANCH_SETTINGS_NOT_FOUND' using errcode='P0002';
 end if;
 select coalesce(array_agg((v#>>'{}')::uuid order by v#>>'{}'),array[]::uuid[]) into members from jsonb_array_elements(p_command->'locationIds') v;
 if exists(select 1 from unnest(members) id group by id having count(*)>1) or array_position(members,null) is not null
  or (action='save' and not is_default and cardinality(members)=0) or (action='delete' and (cardinality(members)>0 or p_command->'settings' is distinct from 'null'::jsonb)) then
  raise exception 'BRANCH_SETTINGS_INVALID' using errcode='22023'; end if;
 if is_default then
  select coalesce(array_agg(loc.id order by loc.id),array[]::uuid[]) into previous from public.locations loc
  where not exists(select 1 from public.branch_settings_group_locations m where m.location_id=loc.id);
  if not(previous @> members and members @> previous) then raise exception 'BRANCH_SETTINGS_CONFLICT' using errcode='40001'; end if;
 else
  select coalesce(array_agg(location_id),array[]::uuid[]) into previous from public.branch_settings_group_locations where group_id=target;
 end if;
 if exists(select 1 from public.branch_settings_group_locations m where m.location_id=any(members) and m.group_id<>target) then
  raise exception 'BRANCH_SETTINGS_ALREADY_GROUPED' using errcode='40001'; end if;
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
 if not is_default and group_row.id is not null and
  (p_command->'expectedGroups'->>target::text)::integer is distinct from group_row.revision then
  raise exception 'BRANCH_SETTINGS_CONFLICT' using errcode='40001'; end if;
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
  if is_default then
   if dirty then update public.branch_settings_defaults set settings=policy,revision=revision+1,updated_by=actor,updated_at=now() where singleton; end if;
  elsif group_row.id is null then
   insert into public.branch_settings_groups(id,settings,updated_by) values(target,policy,actor);
  elsif dirty then
   update public.branch_settings_groups set settings=policy,revision=revision+1,updated_by=actor,updated_at=now() where id=target;
  end if;
  if not is_default then
  delete from public.branch_settings_group_locations where group_id=target and not(location_id=any(members));
  insert into public.branch_settings_group_locations(location_id,group_id) select id,target from unnest(members) id
  on conflict(location_id) do update set group_id=excluded.group_id;
  end if;
  perform private.project_branch_settings(members,policy,actor);
 else
  delete from public.branch_settings_groups where id=target;
 end if;
 if not is_default then
  select coalesce(array_agg(id),array[]::uuid[]) into released from unnest(previous) id
   where action='delete' or not(id=any(members));
  perform private.project_branch_settings(released,defaults.settings,actor);
 end if;
 receipt:=jsonb_build_object('requestId',command_id,'state',public.get_branch_settings_groups());
 insert into private.branch_settings_group_commands(request_id,actor_id,command,receipt) values(command_id,actor,p_command,receipt);
 return receipt;
exception when invalid_text_representation or numeric_value_out_of_range then
 raise exception 'BRANCH_SETTINGS_INVALID' using errcode='22023';
end $$;

-- No legacy branch writer can silently change shared settings for every branch.
create or replace function private.assert_branch_settings_ungrouped(p_location_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.profiles where id=auth.uid() for share;
 if not coalesce(private.is_active_user() and private.can_access_super_admin_features(),false) then
  raise exception 'BRANCH_SETTINGS_FORBIDDEN' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('branch-settings-groups',0));
 if exists(select 1 from public.branch_settings_group_locations where location_id=p_location_id) then
  raise exception 'BRANCH_SETTINGS_GROUPED' using errcode='40001'; end if;
 raise exception 'BRANCH_SETTINGS_SHARED: กรุณาโหลดหน้าใหม่และตั้งค่าผ่านการ์ดยังไม่จัดกลุ่ม' using errcode='40001';
end $$;

create function private.initialize_branch_settings() returns trigger
language plpgsql security definer set search_path='' as $$
declare policy jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('branch-settings-groups',0));
 select settings into strict policy from public.branch_settings_defaults where singleton;
 if tg_when='BEFORE' then
  new.show_rubber_ui:=(policy->'purchaseUi'->>'rubber')::boolean;
  new.show_cassava_ui:=(policy->'purchaseUi'->>'cassava')::boolean;
  new.show_dried_cassava_ui:=(policy->'purchaseUi'->>'dried_cassava')::boolean;
  new.show_kip_ui:=(policy->'kipSettings'->>'visible')::boolean;
  new.kip_exchange_rate:=nullif((policy->'kipSettings'->>'rate')::numeric,0);
  new.show_fsc_coupon:=(policy->'fscSettings'->>'enabled')::boolean;
  new.rubber_bill_mode:=policy->'fscSettings'->>'mode'; new.fsc_rate:=(policy->'fscSettings'->>'rate')::numeric;
  new.fsc_notice:=policy->'fscSettings'->'notice';
 elsif new.kip_exchange_rate>0 then
  insert into private.kip_rate_history(location_id,revision,rate,actor_id) values(new.id,new.kip_ui_revision,new.kip_exchange_rate,auth.uid());
 end if;
 return new;
end $$;
create trigger initialize_branch_settings before insert on public.locations for each row execute function private.initialize_branch_settings();
create trigger initialize_branch_settings_history after insert on public.locations for each row execute function private.initialize_branch_settings();

-- One-time reset is limited to existing ungrouped branches and keeps all history.
do $$
declare ids uuid[]; policy jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('branch-settings-groups',0));
 select settings into policy from public.branch_settings_defaults where singleton;
 select array_agg(l.id order by l.id) into ids from public.locations l where not exists(select 1 from public.branch_settings_group_locations m where m.location_id=l.id);
 perform private.project_branch_settings(ids,policy,null);
end $$;
revoke all on function private.project_branch_settings(uuid[],jsonb,uuid),private.branch_settings_receipt(jsonb),private.initialize_branch_settings() from public,anon,authenticated;
notify pgrst,'reload schema';
