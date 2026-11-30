create function private.individual_bonus_calculate(p_input jsonb,p_as_of timestamptz)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare input jsonb:=private.individual_bonus_input(p_input); employee uuid; employee_name text;
  b jsonb; loc uuid; loc_name text; d jsonb; state text; factor numeric; ds jsonb:='[]';
  branches jsonb:='[]'; issues jsonb:='[]'; sources jsonb; counts jsonb; gaps jsonb;
  q numeric; pending numeric; loss numeric; age numeric; age_complete boolean; adjustment numeric;
  loss_adjust numeric; age_adjust numeric; base numeric; rubber numeric; cash numeric; total numeric:=0; result jsonb;
begin
  perform private.individual_bonus_require_manager();
  employee:=(input->>'profileId')::uuid;
  select name into employee_name from public.profiles where id=employee and is_active;
  if not found then raise exception 'BONUS_INVALID: ไม่พบพนักงานที่ใช้งาน'; end if;
  for d in select value from jsonb_array_elements(input->'days') loop
    state:=private.individual_bonus_day(employee,(d->>'date')::date,p_as_of);
    factor:=case state when 'FULL' then 1 when 'HALF_DAY' then .5 else 0 end;
    if factor=0 then issues:=issues||jsonb_build_array('วันทำงานไม่พร้อม: '||(d->>'date')); end if;
    if exists(select 1 from private.individual_bonus_days where profile_id=employee and work_date=(d->>'date')::date) then
      issues:=issues||jsonb_build_array('วันที่ยืนยันโบนัสแล้ว: '||(d->>'date')); end if;
    ds:=ds||jsonb_build_array(d||jsonb_build_object('status',state,'factor',factor));
  end loop;
  for b in select value from jsonb_array_elements(input->'branches') loop
    loc:=(b->>'locationId')::uuid;
    select name into loc_name from public.locations where id=loc and is_active;
    if not found then raise exception 'BONUS_INVALID: สาขาไม่พร้อมใช้งาน'; end if;
    with days as (select (v->>'date')::date work_date,(v->>'factor')::numeric f from jsonb_array_elements(ds) v where v->>'locationId'=loc::text),
    rows as (
      select rb.id,coalesce(rb.server_bill_no,rb.bill_no) bill_no,rb.bill_date,rb.net_weight,rb.net_weight*days.f weight,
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
      where v->>'locationId'=loc::text and (v->>'factor')::numeric>0;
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
    'days',ds,'amount',total,'formulaVersion','individual-bonus-v1','canConfirm',issues='[]'::jsonb,'issues',issues);
  return result||jsonb_build_object('asOf',p_as_of,'fingerprint',md5(result::text));
end $$;
revoke all on function private.individual_bonus_calculate(jsonb,timestamptz) from public,anon,authenticated;

create function public.preview_individual_bonus(p_input jsonb) returns jsonb
language sql stable security definer set search_path='' as $$
  select private.individual_bonus_calculate(p_input,statement_timestamp());
$$;
revoke all on function public.preview_individual_bonus(jsonb) from public,anon;
grant execute on function public.preview_individual_bonus(jsonb) to authenticated;
