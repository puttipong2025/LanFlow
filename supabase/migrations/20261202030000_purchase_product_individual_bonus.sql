-- Keep historical inputs and committed receipts readable; new evaluations include both products.
alter function private.individual_bonus_input(jsonb) rename to individual_bonus_input_before_products;
alter function private.individual_bonus_calculate(jsonb,timestamptz) rename to individual_bonus_calculate_before_products;

create function private.individual_bonus_input(p_input jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare base jsonb; checked jsonb; b jsonb; branches jsonb:='[]';
begin
  if jsonb_typeof(p_input->'branches') is distinct from 'array' then
    return private.individual_bonus_input_before_products(p_input);
  end if;
  -- Validate both configurations with the original numeric/date contract.
  base:=private.individual_bonus_input_before_products(p_input||jsonb_build_object('branches',
    (select jsonb_agg(v-'cassava') from jsonb_array_elements(p_input->'branches') v)));
  for b in select value from jsonb_array_elements(base->'branches') loop
    select v->'cassava' into checked from jsonb_array_elements(p_input->'branches') v
      where (v->>'locationId')::uuid=(b->>'locationId')::uuid;
    if checked is not null then
      if jsonb_typeof(checked) is distinct from 'object'
        or checked-array['rate','lossTarget','ageTarget','lossWeight','ageWeight']<>'{}'::jsonb then
        raise exception 'BONUS_INVALID: ค่ามันสำปะหลังไม่ถูกต้อง';
      end if;
      checked:=private.individual_bonus_input_before_products(base||jsonb_build_object('branches',
        (select jsonb_agg(case when v->>'locationId'=b->>'locationId'
          then checked||jsonb_build_object('locationId',v->'locationId','countRate',0) else v end)
          from jsonb_array_elements(base->'branches') v)));
      select v-array['locationId','countRate'] into checked from jsonb_array_elements(checked->'branches') v
        where v->>'locationId'=b->>'locationId';
      b:=b||jsonb_build_object('cassava',checked);
    end if;
    branches:=branches||jsonb_build_array(b);
  end loop;
  return base||jsonb_build_object('branches',branches);
end $$;

-- Reuse the existing tiers/source readiness logic; a product is a mandatory argument, never a user-selected exclusion.
do $$ declare body text; begin
  body:=replace(pg_get_functiondef('private.individual_bonus_calculate_before_products(jsonb,timestamptz)'::regprocedure),E'\r','');
  body:=replace(body,'private.individual_bonus_calculate_before_products(p_input jsonb, p_as_of timestamp with time zone)',
    'private.individual_bonus_product_calculate(p_input jsonb, p_as_of timestamp with time zone, p_product text)');
  body:=replace(body,'private.individual_bonus_input(p_input)','private.individual_bonus_input_before_products(p_input)');
  body:=replace(body,'and rb.record_status=''active''','and rb.product_type=p_product and rb.record_status=''active''');
  body:=replace(body,'''id'',id,''billNo'',bill_no','''id'',id,''productType'',p_product,''billNo'',bill_no');
  execute body;
end $$;

create function private.individual_bonus_calculate(p_input jsonb,p_as_of timestamptz) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare input jsonb:=private.individual_bonus_input(p_input); r jsonb; c jsonb; b jsonb; rb jsonb; cb jsonb;
  branches jsonb:='[]'; issues jsonb; total numeric:=0; result jsonb; legacy jsonb; cassava_input jsonb;
begin
  perform private.individual_bonus_require_manager();
  -- Exact legacy output/fingerprint remains available when no cassava is involved.
  if not exists(select 1 from jsonb_array_elements(input->'branches') v where v ? 'cassava')
    and not exists(select 1 from public.rubber_bills x join jsonb_array_elements(input->'days') d
      on x.location_id=(d->>'locationId')::uuid and x.bill_date=(d->>'date')::date
      where x.product_type='cassava' and x.record_status='active' and x.source_rubber_export_id is null
        and (x.net_weight>0 or x.weight>0)) then
    return private.individual_bonus_calculate_before_products(input,p_as_of);
  end if;
  legacy:=input||jsonb_build_object('branches',(select jsonb_agg(v-'cassava') from jsonb_array_elements(input->'branches') v));
  -- A valid placeholder permits a preview that explicitly blocks missing cassava settings.
  cassava_input:=jsonb_set(input,'{branches}',(select jsonb_agg(case when not (v ? 'cassava')
      then jsonb_build_object('locationId',v->'locationId','countRate',0,'rate',0,'lossTarget',1,'ageTarget',1,'lossWeight',0,'ageWeight',100)
      else v->'cassava'||jsonb_build_object('locationId',v->'locationId','countRate',0) end)
      from jsonb_array_elements(input->'branches') v));
  r:=private.individual_bonus_product_calculate(legacy,p_as_of,'rubber');
  c:=private.individual_bonus_product_calculate(cassava_input,p_as_of,'cassava');
  select coalesce(jsonb_agg(distinct v),'[]') into issues from jsonb_array_elements((r->'issues')||(c->'issues')) v;
  for b in select value from jsonb_array_elements(input->'branches') loop
    select v into rb from jsonb_array_elements(r->'branches') v where v->>'locationId'=b->>'locationId';
    select v into cb from jsonb_array_elements(c->'branches') v where v->>'locationId'=b->>'locationId';
    if not (b ? 'cassava') and (cb->>'weight')::numeric>0 then
      issues:=issues||jsonb_build_array('กรุณาตั้งค่าโบนัสมันสำปะหลัง: '||(rb->>'locationName'));
    end if;
    branches:=branches||jsonb_build_array(rb||jsonb_build_object('settings',b,
      'products',jsonb_build_array(rb||jsonb_build_object('productType','rubber'),cb||jsonb_build_object('productType','cassava')),
      'purchases',(rb->'purchases')||(cb->'purchases'),
      'weight',(rb->>'weight')::numeric+(cb->>'weight')::numeric,
      'pendingWeight',(rb->>'pendingWeight')::numeric+(cb->>'pendingWeight')::numeric,
      'base',(rb->>'base')::numeric+(cb->>'base')::numeric,
      'rubberAmount',(rb->>'rubberAmount')::numeric+(cb->>'rubberAmount')::numeric,
      'amount',(rb->>'amount')::numeric+(cb->>'amount')::numeric));
    total:=total+(rb->>'amount')::numeric+(cb->>'amount')::numeric;
  end loop;
  if total>9999999999.99 then issues:=issues||jsonb_build_array('ยอดโบนัสเกินขอบเขตที่รองรับ'); end if;
  result:=(r-array['asOf','fingerprint'])||jsonb_build_object('input',input,'branches',branches,'amount',total,
    'formulaVersion','individual-bonus-products-v1','issues',issues,'canConfirm',issues='[]'::jsonb);
  return result||jsonb_build_object('asOf',p_as_of,'fingerprint',md5(result::text));
end $$;
revoke all on function private.individual_bonus_input(jsonb),private.individual_bonus_product_calculate(jsonb,timestamptz,text),
 private.individual_bonus_calculate(jsonb,timestamptz) from public,anon,authenticated;
