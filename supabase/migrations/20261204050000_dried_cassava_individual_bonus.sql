-- Keep normalization and exact receipts for old inputs. Extend the existing product calculator.
alter function private.individual_bonus_input(jsonb) rename to individual_bonus_input_before_dried;
alter function private.individual_bonus_calculate(jsonb,timestamptz) rename to individual_bonus_calculate_before_dried;
revoke all on function private.individual_bonus_input_before_dried(jsonb),private.individual_bonus_calculate_before_dried(jsonb,timestamptz) from public,anon,authenticated;

-- The saved two-product path must call its saved normalizer and keep its fingerprint.
do $$ declare body text; begin
  body:=pg_get_functiondef('private.individual_bonus_calculate_before_dried(jsonb,timestamptz)'::regprocedure);
  execute replace(body,'private.individual_bonus_input(p_input)','private.individual_bonus_input_before_dried(p_input)');
end $$;

create function private.individual_bonus_input(p_input jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare base jsonb; checked jsonb; b jsonb; branches jsonb:='[]';
begin
  if jsonb_typeof(p_input->'branches') is distinct from 'array' then
    return private.individual_bonus_input_before_dried(p_input); end if;
  base:=private.individual_bonus_input_before_dried(p_input||jsonb_build_object('branches',
    (select jsonb_agg(v-'dried_cassava') from jsonb_array_elements(p_input->'branches') v)));
  for b in select value from jsonb_array_elements(base->'branches') loop
    select v->'dried_cassava' into checked from jsonb_array_elements(p_input->'branches') v
      where (v->>'locationId')::uuid=(b->>'locationId')::uuid;
    if checked is not null then
      if jsonb_typeof(checked) is distinct from 'object'
        or checked-array['rate','lossTarget','ageTarget','lossWeight','ageWeight']<>'{}'::jsonb then
        raise exception 'BONUS_INVALID: ค่ามันแห้งไม่ถูกต้อง'; end if;
      checked:=private.individual_bonus_input_before_products(base||jsonb_build_object('branches',
        (select jsonb_agg(case when v->>'locationId'=b->>'locationId'
          then checked||jsonb_build_object('locationId',v->'locationId','countRate',0) else v-'cassava' end)
          from jsonb_array_elements(base->'branches') v)));
      select v-array['locationId','countRate'] into checked from jsonb_array_elements(checked->'branches') v
        where v->>'locationId'=b->>'locationId';
      b:=b||jsonb_build_object('dried_cassava',checked);
    end if;
    branches:=branches||jsonb_build_array(b);
  end loop;
  return base||jsonb_build_object('branches',branches);
end $$;

create function private.individual_bonus_calculate(p_input jsonb,p_as_of timestamptz) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare input jsonb:=private.individual_bonus_input(p_input); base_input jsonb; result jsonb; d jsonb;
  b jsonb; rb jsonb; db jsonb; branches jsonb:='[]'; issues jsonb; total numeric; dried_input jsonb;
begin
  perform private.individual_bonus_require_manager();
  base_input:=input||jsonb_build_object('branches',(select jsonb_agg(v-'dried_cassava') from jsonb_array_elements(input->'branches') v));
  if not exists(select 1 from jsonb_array_elements(input->'branches') v where v ? 'dried_cassava')
    and not exists(select 1 from public.rubber_bills x join jsonb_array_elements(input->'days') day
      on x.location_id=(day->>'locationId')::uuid and x.bill_date=(day->>'date')::date
      where x.product_type='dried_cassava' and x.record_status='active' and x.source_rubber_export_id is null
        and (x.net_weight>0 or x.weight>0)) then
    return private.individual_bonus_calculate_before_dried(base_input,p_as_of);
  end if;
  -- Ensure the two-product path cannot take its unfiltered legacy shortcut when only dried exists.
  base_input:=jsonb_set(base_input,'{branches}',(select jsonb_agg(case when v ? 'cassava' then v else
    v||jsonb_build_object('cassava',jsonb_build_object('rate',0,'lossTarget',1,'ageTarget',1,'lossWeight',0,'ageWeight',100)) end)
    from jsonb_array_elements(base_input->'branches') v));
  result:=private.individual_bonus_calculate_before_dried(base_input,p_as_of);
  dried_input:=jsonb_set(input,'{branches}',(select jsonb_agg(coalesce(v->'dried_cassava',
    jsonb_build_object('rate',0,'lossTarget',1,'ageTarget',1,'lossWeight',0,'ageWeight',100))
    ||jsonb_build_object('locationId',v->'locationId','countRate',0)) from jsonb_array_elements(input->'branches') v));
  d:=private.individual_bonus_product_calculate(dried_input,p_as_of,'dried_cassava');
  select coalesce(jsonb_agg(distinct v),'[]') into issues from jsonb_array_elements((result->'issues')||(d->'issues')) v;
  total:=(result->>'amount')::numeric+(d->>'amount')::numeric;
  for b in select value from jsonb_array_elements(input->'branches') loop
    select v into rb from jsonb_array_elements(result->'branches') v where v->>'locationId'=b->>'locationId';
    select v into db from jsonb_array_elements(d->'branches') v where v->>'locationId'=b->>'locationId';
    if not (b ? 'dried_cassava') and (db->>'weight')::numeric>0 then
      issues:=issues||jsonb_build_array('กรุณาตั้งค่าโบนัสมันแห้ง: '||(rb->>'locationName')); end if;
    if not (b ? 'cassava') and exists(select 1 from jsonb_array_elements(rb->'products') v
      where v->>'productType'='cassava' and (v->>'weight')::numeric>0) then
      issues:=issues||jsonb_build_array('กรุณาตั้งค่าโบนัสหัวมัน: '||(rb->>'locationName')); end if;
    branches:=branches||jsonb_build_array(rb||jsonb_build_object('settings',b,
      'products',(rb->'products')||jsonb_build_array(db||jsonb_build_object('productType','dried_cassava')),
      'purchases',(rb->'purchases')||(db->'purchases'),
      'weight',(rb->>'weight')::numeric+(db->>'weight')::numeric,
      'pendingWeight',(rb->>'pendingWeight')::numeric+(db->>'pendingWeight')::numeric,
      'base',(rb->>'base')::numeric+(db->>'base')::numeric,
      'rubberAmount',(rb->>'rubberAmount')::numeric+(db->>'rubberAmount')::numeric,
      'amount',(rb->>'amount')::numeric+(db->>'amount')::numeric));
  end loop;
  if total>9999999999.99 then issues:=issues||jsonb_build_array('ยอดโบนัสเกินขอบเขตที่รองรับ'); end if;
  result:=(result-array['asOf','fingerprint'])||jsonb_build_object('input',input,'branches',branches,'amount',total,
    'formulaVersion','individual-bonus-products-v2','issues',issues,'canConfirm',issues='[]'::jsonb);
  return result||jsonb_build_object('asOf',p_as_of,'fingerprint',md5(result::text));
end $$;
revoke all on function private.individual_bonus_input(jsonb),private.individual_bonus_calculate(jsonb,timestamptz) from public,anon,authenticated;
notify pgrst,'reload schema';
