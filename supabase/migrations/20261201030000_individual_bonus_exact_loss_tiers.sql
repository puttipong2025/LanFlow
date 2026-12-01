-- Decimal division of each REX ratio must not move an exact tier boundary.
create function private.individual_bonus_loss_tier(p_sources jsonb,p_target numeric,p_actual numeric)
returns numeric language plpgsql immutable set search_path='' as $$
declare
  relative numeric; r record; numerator numeric:=0; denominator numeric:=1;
  total_weight numeric:=0; term numeric; shared numeric;
begin
  if p_actual is null then return 0; end if;
  relative:=(p_target-p_actual)/p_target*100;
  -- Ordinary cases use the existing numeric path. Only the narrow boundary
  -- neighbourhood needs exact rational comparisons, never an epsilon score.
  if least(abs(relative-5),abs(relative+5),abs(relative-20),abs(relative+20))>0.00000001 then
    return private.individual_bonus_tier(relative);
  end if;
  -- Source weights have two decimals. Scale to integers, aggregate equal REX
  -- ratios, and reduce at each step to avoid redundant denominator growth.
  for r in
    select sum((s->>'weight')::numeric)*100 weight,
      (s->>'originalWeight')::numeric*100 original,
      (s->>'currentWeight')::numeric*100 current
    from jsonb_array_elements(p_sources) s group by 2,3
  loop
    if r.original is null or r.current is null or r.original<=0 then return 0; end if;
    total_weight:=total_weight+r.weight;
    term:=r.weight*(r.original-r.current);
    shared:=gcd(denominator,r.original);
    numerator:=numerator*div(r.original,shared)+term*div(denominator,shared);
    denominator:=denominator*div(r.original,shared);
    shared:=gcd(numerator,denominator);
    numerator:=div(numerator,shared); denominator:=div(denominator,shared);
  end loop;
  if total_weight=0 then return 0; end if;
  return case
    when 100*numerator<=p_target*0.80*total_weight*denominator then 20
    when 100*numerator<=p_target*0.95*total_weight*denominator then 10
    when 100*numerator>=p_target*1.20*total_weight*denominator then -20
    when 100*numerator>=p_target*1.05*total_weight*denominator then -10
    else 0 end;
end $$;
revoke all on function private.individual_bonus_loss_tier(jsonb,numeric,numeric) from public,anon,authenticated;

do $migration$
declare definition text;
begin
  definition:=replace(pg_get_functiondef('private.individual_bonus_calculate(jsonb,timestamptz)'::regprocedure),chr(13)||chr(10),chr(10));
  if strpos(definition,'e.id export_id,e.export_no,e.location_id export_location,e.age_cutoff_at,')=0
    or strpos(definition,'''loss'',r.loss,''ageHours'',age_hours')=0
    or strpos(definition,'((b->>''lossTarget'')::numeric-loss)/(b->>''lossTarget'')::numeric*100)')=0 then
    raise exception 'Unexpected individual calculator definition';
  end if;
  definition:=replace(definition,'e.id export_id,e.export_no,e.location_id export_location,e.age_cutoff_at,',
    'e.id export_id,e.export_no,e.location_id export_location,e.age_cutoff_at,
        e.original_weight_total original_weight,e.current_weight,');
  definition:=replace(definition,'''loss'',r.loss,''ageHours'',age_hours',
    '''originalWeight'',original_weight,''currentWeight'',current_weight,''loss'',r.loss,''ageHours'',age_hours');
  definition:=replace(definition,'then private.individual_bonus_tier(
      ((b->>''lossTarget'')::numeric-loss)/(b->>''lossTarget'')::numeric*100)',
    'then private.individual_bonus_loss_tier(sources,(b->>''lossTarget'')::numeric,loss)');
  if strpos(definition,'private.individual_bonus_loss_tier(sources,')=0 then
    raise exception 'Loss tier replacement failed';
  end if;
  execute definition;
end
$migration$;

-- v2 no longer reads attendance; saved v1 snapshots/receipts do not call it.
drop function private.individual_bonus_day(uuid,date,timestamptz);
notify pgrst,'reload schema';
