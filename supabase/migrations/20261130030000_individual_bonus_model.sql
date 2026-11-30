-- Individual bonuses own employee-days; source evidence is not exclusively consumed.
create table public.individual_bonuses (
  id uuid primary key,
  profile_id uuid not null references public.profiles(id),
  snapshot jsonb not null,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default clock_timestamp()
);
create index individual_bonuses_page on public.individual_bonuses(created_at desc,id desc);
alter table public.individual_bonuses enable row level security;
create policy individual_bonuses_manager_read on public.individual_bonuses for select to authenticated
  using (public.can_access_super_admin_features());
revoke all on public.individual_bonuses from public,anon,authenticated;
grant select on public.individual_bonuses to authenticated;
grant all on public.individual_bonuses to service_role;
create table private.individual_bonus_days (
  bonus_id uuid not null references public.individual_bonuses(id) on delete cascade,
  profile_id uuid not null references public.profiles(id),
  work_date date not null,
  location_id uuid not null references public.locations(id),
  primary key(profile_id,work_date)
);
create index individual_bonus_days_result on private.individual_bonus_days(bonus_id);
create table private.individual_bonus_exports (
  bonus_id uuid not null references public.individual_bonuses(id) on delete cascade,
  export_id uuid not null,
  primary key(bonus_id,export_id)
);
create index individual_bonus_exports_source on private.individual_bonus_exports(export_id);
create table private.individual_bonus_receipts (
  id uuid primary key, actor_id uuid not null, fingerprint text not null,
  bonus_id uuid references public.individual_bonuses(id) on delete set null
);
revoke all on private.individual_bonus_days,private.individual_bonus_exports,private.individual_bonus_receipts from public,anon,authenticated;

create function private.individual_bonus_require_manager() returns void
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not coalesce(public.can_access_super_admin_features(),false) then
    raise exception 'BONUS_FORBIDDEN: ไม่มีสิทธิ์จัดการโบนัส';
  end if;
end $$;

-- Canonical identity is insensitive to ordering, but never silently drops fields.
create function private.individual_bonus_input(p_input jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare d jsonb; b jsonb; ds jsonb; bs jsonb; k text; n numeric;
begin
  if jsonb_typeof(p_input) is distinct from 'object' or p_input - array['profileId','days','branches'] <> '{}'::jsonb
    or jsonb_typeof(p_input->'days') is distinct from 'array' or jsonb_typeof(p_input->'branches') is distinct from 'array'
    or not coalesce(p_input->>'profileId' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$',false) then
    raise exception 'BONUS_INVALID: ข้อมูลประเมินไม่ถูกต้อง'; end if;
  if jsonb_array_length(p_input->'days') not between 1 and 366
    or jsonb_array_length(p_input->'branches') not between 1 and 50 then raise exception 'BONUS_INVALID: เลือกได้ไม่เกิน 366 วัน และ 50 สาขา'; end if;
  for d in select value from jsonb_array_elements(p_input->'days') loop
    if jsonb_typeof(d) is distinct from 'object' or d-array['date','locationId']<>'{}'::jsonb
      or not coalesce(d->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$',false)
      or to_char((d->>'date')::date,'YYYY-MM-DD')<>d->>'date'
      or not coalesce(d->>'locationId' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$',false) then
      raise exception 'BONUS_INVALID: วันหรือสาขาไม่ถูกต้อง'; end if;
  end loop;
  if (select count(distinct value->>'date') from jsonb_array_elements(p_input->'days'))<>jsonb_array_length(p_input->'days') then
    raise exception 'BONUS_INVALID: หนึ่งวันเลือกได้หนึ่งสาขา'; end if;
  for b in select value from jsonb_array_elements(p_input->'branches') loop
    if jsonb_typeof(b) is distinct from 'object' or b-array['locationId','rate','countRate','lossTarget','ageTarget','lossWeight','ageWeight']<>'{}'::jsonb
      or not coalesce(b->>'locationId' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$',false) then
      raise exception 'BONUS_INVALID: ค่ารายสาขาไม่ถูกต้อง'; end if;
    foreach k in array array['rate','countRate','lossWeight','ageWeight','lossTarget','ageTarget'] loop
      if jsonb_typeof(b->k) is distinct from 'number' then raise exception 'BONUS_INVALID: กรุณากรอกตัวเลข'; end if;
      n:=(b->>k)::numeric;
      if n<0 or n>99999999.99 or n<>round(n,2) or n::text in ('NaN','Infinity','-Infinity') then
        raise exception 'BONUS_INVALID: ตัวเลขต้องไม่ติดลบและไม่เกินสองตำแหน่ง'; end if;
    end loop;
    if (b->>'rate')::numeric>1000 or (b->>'lossWeight')::numeric+(b->>'ageWeight')::numeric<>100
      or ((b->>'lossWeight')::numeric>0 and (b->>'lossTarget')::numeric<=0)
      or ((b->>'ageWeight')::numeric>0 and (b->>'ageTarget')::numeric<=0) then
      raise exception 'BONUS_INVALID: ตรวจอัตรา เป้า และสัดส่วนรวม 100%%'; end if;
  end loop;
  select jsonb_agg(jsonb_build_object('date',value->>'date','locationId',(value->>'locationId')::uuid) order by value->>'date') into ds
    from jsonb_array_elements(p_input->'days');
  select jsonb_agg(value||jsonb_build_object('locationId',(value->>'locationId')::uuid) order by (value->>'locationId')::uuid) into bs
    from jsonb_array_elements(p_input->'branches');
  if (select count(distinct (value->>'locationId')::uuid) from jsonb_array_elements(bs))<>jsonb_array_length(bs)
    or exists(select 1 from jsonb_array_elements(ds) x where not exists(select 1 from jsonb_array_elements(bs) y where x->>'locationId'=y->>'locationId'))
    or exists(select 1 from jsonb_array_elements(bs) x where not exists(select 1 from jsonb_array_elements(ds) y where x->>'locationId'=y->>'locationId')) then
    raise exception 'BONUS_INVALID: สาขาต้องตรงกับวันที่เลือก'; end if;
  return jsonb_build_object('profileId',(p_input->>'profileId')::uuid,'days',ds,'branches',bs);
exception when invalid_text_representation or datetime_field_overflow or numeric_value_out_of_range then
  raise exception 'BONUS_INVALID: รูปแบบข้อมูลไม่ถูกต้อง';
end $$;

create function private.individual_bonus_day(p_profile uuid,p_day date,p_as_of timestamptz)
returns text language sql stable security definer set search_path='' as $$
  select case
    when not exists(select 1 from public.time_payroll_active_periods a where a.profile_id=p_profile
      and a.start_on<=p_day and (a.end_on is null or a.end_on>=p_day)) then 'INACTIVE'
    when p_day>(p_as_of at time zone 'Asia/Bangkok')::date or (p_day=(p_as_of at time zone 'Asia/Bangkok')::date
      and (p_as_of at time zone 'Asia/Bangkok')::time<(select workday_end_time from private.effective_time_payroll_settings())) then 'PENDING'
    else coalesce((select status from public.time_payroll_attendance_exceptions where profile_id=p_profile and work_date=p_day),'FULL') end;
$$;

create function private.individual_bonus_tier(p_relative numeric) returns numeric
language sql immutable set search_path='' as $$
  select case when p_relative>=20 then 20 when p_relative>=5 then 10
    when p_relative<=-20 then -20 when p_relative<=-5 then -10 else 0 end::numeric;
$$;
revoke all on function private.individual_bonus_require_manager(),private.individual_bonus_input(jsonb),
  private.individual_bonus_day(uuid,date,timestamptz),private.individual_bonus_tier(numeric) from public,anon,authenticated;
