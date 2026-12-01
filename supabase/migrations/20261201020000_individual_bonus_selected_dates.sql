-- Selected bonus dates are independent of attendance and payroll.
-- Existing snapshots and exact receipt replays retain their saved amounts.
create or replace function public.get_individual_bonus_context(p_profile uuid default null,p_month text default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare month date; calendar jsonb:='[]';
begin
  perform private.individual_bonus_require_manager();
  if p_month is not null then
    if p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'BONUS_INVALID: เดือนไม่ถูกต้อง'; end if;
    month:=(p_month||'-01')::date;
  else month:=date_trunc('month',statement_timestamp() at time zone 'Asia/Bangkok')::date; end if;
  if p_profile is not null then
    if not exists(select 1 from public.profiles where id=p_profile and is_active) then raise exception 'BONUS_INVALID: ไม่พบพนักงาน'; end if;
    select jsonb_agg(jsonb_build_object('date',day::date,
      'bonusId',used.bonus_id,'locationId',used.location_id,'purchases',coalesce((
        select jsonb_agg(jsonb_build_object('locationId',x.location_id,'weight',x.weight,'pendingWeight',x.pending_weight)) from (
          select rb.location_id,sum(rb.net_weight) weight,sum(rb.net_weight) filter(where not exists(
            select 1 from public.rubber_export_items i join public.rubber_exports e on e.id=i.export_id
              where i.source_bill_id=rb.id and i.location_id=rb.location_id and i.active
              and private.branch_bonus_history(e.id) and e.current_weight>0 and e.current_weight<=e.original_weight_total)) pending_weight
          from public.rubber_bills rb where rb.bill_date=day::date and rb.record_status='active'
            and rb.source_rubber_export_id is null and rb.net_weight>0 group by rb.location_id
        ) x),'[]'::jsonb)) order by day)
      into calendar from generate_series(month,month+interval '1 month'-interval '1 day',interval '1 day') day
      left join private.individual_bonus_days used on used.profile_id=p_profile and used.work_date=day::date;
  end if;
  return jsonb_build_object('month',to_char(month,'YYYY-MM'),'calendar',calendar,
    'employees',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name) order by p.name,p.id),'[]'::jsonb)
      from public.profiles p where p.is_active),
    'locations',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name,id),'[]'::jsonb) from public.locations where is_active));
exception when datetime_field_overflow then raise exception 'BONUS_INVALID: เดือนไม่ถูกต้อง';
end $$;


create or replace function private.individual_bonus_calculate(p_input jsonb,p_as_of timestamptz)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare input jsonb:=private.individual_bonus_input(p_input); employee uuid; employee_name text;
  b jsonb; loc uuid; loc_name text; d jsonb; ds jsonb:='[]';
  branches jsonb:='[]'; issues jsonb:='[]'; sources jsonb; counts jsonb; gaps jsonb;
  q numeric; pending numeric; loss numeric; age numeric; age_complete boolean; adjustment numeric;
  loss_adjust numeric; age_adjust numeric; base numeric; rubber numeric; cash numeric; total numeric:=0; result jsonb;
begin
  perform private.individual_bonus_require_manager();
  employee:=(input->>'profileId')::uuid;
  select name into employee_name from public.profiles where id=employee and is_active;
  if not found then raise exception 'BONUS_INVALID: ไม่พบพนักงานที่ใช้งาน'; end if;
  for d in select value from jsonb_array_elements(input->'days') loop
    if exists(select 1 from private.individual_bonus_days where profile_id=employee and work_date=(d->>'date')::date) then
      issues:=issues||jsonb_build_array('วันที่ยืนยันโบนัสแล้ว: '||(d->>'date')); end if;
    ds:=ds||jsonb_build_array(d);
  end loop;
  for b in select value from jsonb_array_elements(input->'branches') loop
    loc:=(b->>'locationId')::uuid;
    select name into loc_name from public.locations where id=loc and is_active;
    if not found then raise exception 'BONUS_INVALID: สาขาไม่พร้อมใช้งาน'; end if;
    with days as (select (v->>'date')::date work_date from jsonb_array_elements(ds) v where v->>'locationId'=loc::text),
    rows as (
      select rb.id,coalesce(rb.server_bill_no,rb.bill_no) bill_no,rb.bill_date,rb.net_weight,rb.net_weight weight,
        e.id export_id,e.export_no,e.location_id export_location,e.age_cutoff_at,
        case when e.original_weight_total>0 and e.current_weight>0 and e.current_weight<=e.original_weight_total
          then (e.original_weight_total-e.current_weight)/e.original_weight_total*100 end loss,
        case when e.age_cutoff_at is not null then private.rubber_export_item_age_hours(
          i.bill_date,i.age_source_at,i.carried_age_hours,e.age_cutoff_at) end age_hours,i.age_is_estimated,
        private.rubber_bill_is_export_reportable(rb.id) and not private.rubber_bill_has_pending_approval(rb.id)
          and i.id is not null and private.branch_bonus_history(e.id)
          and e.current_weight>0 and e.current_weight<=e.original_weight_total
          and i.net_weight=rb.net_weight ready
      from days join public.rubber_bills rb on rb.location_id=loc and rb.bill_date=days.work_date
        and rb.record_status='active' and rb.source_rubber_export_id is null
        and (rb.net_weight>0 or rb.weight>0)
      left join public.rubber_export_items i on i.location_id=loc and i.source_bill_id=rb.id and i.active
      left join public.rubber_exports e on e.id=i.export_id
    ) select coalesce(jsonb_agg(jsonb_build_object('id',id,'billNo',bill_no,'date',bill_date,'netWeight',net_weight,
        'weight',weight,'exportId',export_id,'exportNo',export_no,'exportLocationId',export_location,
        'loss',r.loss,'ageHours',age_hours,'ageCutoffAt',age_cutoff_at,'ageEstimated',age_is_estimated,
        'ready',coalesce(ready,false)) order by bill_date,id),'[]'::jsonb),
      coalesce(sum(weight),0),coalesce(sum(weight) filter(where not coalesce(ready,false)),0),
      sum(weight*r.loss)/nullif(sum(weight),0),sum(weight*age_hours)/nullif(sum(weight),0)/24,
      coalesce(bool_and(age_hours is not null and age_hours>=0),true)
      into sources,q,pending,loss,age,age_complete from rows r;
    if exists(select 1 from jsonb_array_elements(sources) v where not (v->>'ready')::boolean) then
      issues:=issues||jsonb_build_array('รอผลส่งออกครบทุกบิล: '||loc_name); end if;
    if q>0 and (b->>'ageWeight')::numeric>0 and not age_complete then
      issues:=issues||jsonb_build_array('อายุยางไม่ครบ: '||loc_name); end if;
    -- Completed count date, never cutoff date or checker identity. Cap by day.
    select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'date',v->>'date','countNo',c.count_no) order by c.created_at,c.id),'[]'::jsonb)
      into counts from jsonb_array_elements(ds) v join public.cash_counts c
      on c.location_id=loc and c.created_by_user_id=employee and c.status='active'
      and c.created_at>=((v->>'date')::date::timestamp at time zone 'Asia/Bangkok')
      and c.created_at<(((v->>'date')::date+1)::timestamp at time zone 'Asia/Bangkok')
      where v->>'locationId'=loc::text;
    select coalesce(jsonb_agg(jsonb_build_object('date',g.business_date,'kind',g.kind) order by g.business_date,g.kind),'[]'::jsonb)
      into gaps from private.branch_bonus_source_gaps g where g.location_id=loc and g.kind in ('purchase','count')
      and exists(select 1 from jsonb_array_elements(ds) v where v->>'locationId'=loc::text and (v->>'date')::date=g.business_date);
    if gaps<>'[]'::jsonb then issues:=issues||jsonb_build_array('ข้อมูลต้นทางไม่ครบ: '||loc_name); end if;
    loss_adjust:=case when q>0 and (b->>'lossWeight')::numeric>0 then private.individual_bonus_tier(
      ((b->>'lossTarget')::numeric-loss)/(b->>'lossTarget')::numeric*100) else 0 end;
    age_adjust:=case when q>0 and age_complete and (b->>'ageWeight')::numeric>0 then private.individual_bonus_tier(
      (age-(b->>'ageTarget')::numeric)/(b->>'ageTarget')::numeric*100) else 0 end;
    adjustment:=coalesce(loss_adjust,0)*(b->>'lossWeight')::numeric/100+coalesce(age_adjust,0)*(b->>'ageWeight')::numeric/100;
    base:=round(q*(b->>'rate')::numeric,2);
    rubber:=round(q*(b->>'rate')::numeric*(1+adjustment/100),2);
    select count(distinct v->>'date')*(b->>'countRate')::numeric into cash from jsonb_array_elements(counts) v;
    total:=total+rubber+cash;
    branches:=branches||jsonb_build_array(jsonb_build_object('locationId',loc,'locationName',loc_name,'settings',b,
      'days',(select jsonb_agg(v order by v->>'date') from jsonb_array_elements(ds) v where v->>'locationId'=loc::text),
      'purchases',sources,'counts',counts,'gaps',gaps,'weight',q,'pendingWeight',pending,'lossActual',loss,'ageActual',age,
      'lossAdjustment',loss_adjust,'ageAdjustment',age_adjust,'adjustment',adjustment,
      'base',base,'rubberAmount',rubber,'countAmount',cash,'amount',rubber+cash,
      'countDays',(select count(distinct v->>'date') from jsonb_array_elements(counts) v)));
  end loop;
  if total>9999999999.99 then issues:=issues||jsonb_build_array('ยอดโบนัสเกินขอบเขตที่รองรับ'); end if;
  result:=jsonb_build_object('input',input,'profileId',employee,'profileName',employee_name,'branches',branches,
    'days',ds,'amount',total,'formulaVersion','individual-bonus-v2','canConfirm',issues='[]'::jsonb,'issues',issues);
  return result||jsonb_build_object('asOf',p_as_of,'fingerprint',md5(result::text));
end $$;

create or replace function public.confirm_individual_bonus(p_id uuid,p_input jsonb,p_expected text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare input jsonb:=private.individual_bonus_input(p_input); employee uuid; snap jsonb;
  receipt private.individual_bonus_receipts%rowtype; fingerprint text; locations uuid[];
begin
  perform private.individual_bonus_require_manager();
  if p_id is null or p_expected is null or p_expected !~ '^[a-f0-9]{32}$' then raise exception 'BONUS_INVALID: ข้อมูลยืนยันไม่ถูกต้อง'; end if;
  fingerprint:=md5(jsonb_build_object('input',input,'expected',p_expected)::text);
  perform pg_advisory_xact_lock(hashtextextended('individual-bonus-request:'||p_id::text,0));
  select * into receipt from private.individual_bonus_receipts where id=p_id;
  if found then
    if receipt.actor_id<>auth.uid() or receipt.fingerprint<>fingerprint then raise exception 'BONUS_CONFLICT: คำขอเดิมมีข้อมูลต่างกัน'; end if;
    if receipt.bonus_id is null then raise exception 'BONUS_CONFLICT: ผลโบนัสนี้ถูกลบแล้ว กรุณาเริ่มใหม่'; end if;
    return public.get_individual_bonus(receipt.bonus_id);
  end if;
  employee:=(input->>'profileId')::uuid;
  -- Serialize bonus claims for this employee independently of payroll.
  perform pg_advisory_xact_lock(hashtextextended('individual-bonus-employee:'||employee::text,0));
  select array_agg((v->>'locationId')::uuid order by v->>'locationId') into locations from jsonb_array_elements(input->'branches') v;
  perform private.lock_report_locations(locations);
  -- STABLE calculator observes one statement snapshot at this capture point.
  snap:=private.individual_bonus_calculate(input,clock_timestamp());
  if snap->>'fingerprint'<>p_expected then raise exception 'BONUS_SOURCE_CHANGED: ข้อมูลเปลี่ยนแล้ว กรุณาคำนวณและตรวจยอดใหม่'; end if;
  if not (snap->>'canConfirm')::boolean then raise exception 'BONUS_INVALID: %',
    (select string_agg(value,'; ') from jsonb_array_elements_text(snap->'issues')); end if;
  snap:=snap||jsonb_build_object('createdByName',(select name from public.profiles where id=auth.uid()));
  insert into public.individual_bonuses(id,profile_id,snapshot,created_by) values(p_id,employee,snap,auth.uid());
  insert into private.individual_bonus_days(bonus_id,profile_id,work_date,location_id)
    select p_id,employee,(v->>'date')::date,(v->>'locationId')::uuid from jsonb_array_elements(input->'days') v;
  insert into private.individual_bonus_exports(bonus_id,export_id)
    select distinct p_id,(p->>'exportId')::uuid from jsonb_array_elements(snap->'branches') b
    cross join lateral jsonb_array_elements(b->'purchases') p where p->>'exportId' is not null;
  insert into private.individual_bonus_receipts values(p_id,auth.uid(),fingerprint,p_id);
  return public.get_individual_bonus(p_id);
exception when unique_violation then raise exception 'BONUS_CONFLICT: วันของพนักงานนี้ถูกยืนยันแล้ว กรุณาตรวจใหม่';
end $$;

create or replace function public.delete_individual_bonus(p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare employee uuid; locations uuid[];
begin
  perform private.individual_bonus_require_manager();
  select profile_id into employee from public.individual_bonuses where id=p_id;
  if employee is null then return jsonb_build_object('deleted',true); end if;
  perform pg_advisory_xact_lock(hashtextextended('individual-bonus-employee:'||employee::text,0));
  select array_agg(distinct location_id order by location_id) into locations from private.individual_bonus_days where bonus_id=p_id;
  perform private.lock_report_locations(locations);
  delete from public.individual_bonuses where id=p_id;
  return jsonb_build_object('deleted',true);
end $$;


notify pgrst,'reload schema';
