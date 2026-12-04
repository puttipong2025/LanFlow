-- Retired branch-bonus assessments have one commodity rate. Keep saved receipts readable,
-- but require the individual model for any new evaluation containing cassava.
do $$ declare body text; seam text; begin
  body:=replace(pg_get_functiondef('private.branch_bonus_calculate(uuid,jsonb,timestamptz)'::regprocedure),E'\r','');
  seam:='if exists(select 1 from unnest(ids) x left join public.rubber_exports e on e.id=x';
  if position(seam in body)=0 then raise exception 'Legacy bonus product entry seam changed'; end if;
  body:=replace(body,seam,$guard$if exists(select 1 from public.rubber_exports where id=any(ids) and product_type='cassava') then
    raise exception 'BONUS_INVALID: ใช้โบนัสรายบุคคลเพื่อกำหนดอัตรายางและมันสำปะหลังแยกกัน';
  end if;
  $guard$||seam);
  seam:='age_days:=case when age_complete then age_weighted_hours/original/24 end;';
  if position(seam in body)=0 then raise exception 'Legacy bonus product period seam changed'; end if;
  body:=replace(body,seam,$guard$if exists(select 1 from public.rubber_bills where location_id=p_location and product_type='cassava'
      and record_status='active' and source_rubber_export_id is null and bill_date between a and b
      and (net_weight>0 or weight>0)) then
    raise exception 'BONUS_INVALID: ช่วงนี้มีมันสำปะหลัง ต้องใช้โบนัสรายบุคคลเพื่อรวมสินค้าครบ';
  end if;
  $guard$||seam);
  execute body;
end $$;
