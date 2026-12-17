-- Keep legacy snapshots without a phone valid; validate optional contact text at every RPC entry.
create or replace function private.assert_fsc_purchase(payload jsonb) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare f jsonb:=nullif(payload->'purchaseFsc','null'::jsonb); old_f jsonb; cfg jsonb; loc uuid:=(payload->>'locationId')::uuid;
 j private.rubber_queue_jobs; cap numeric; docs jsonb; expected_price numeric;
begin
 select purchase_fsc into old_f from public.rubber_bills where client_temp_id=payload->>'clientTempId' and location_id=loc;
 if payload->>'operation'='delete' then return false; end if;
 if old_f->>'kind'='fsc' and f is distinct from old_f then raise exception 'FSC_SNAPSHOT_IMMUTABLE'; end if;
 if f is null then return false; end if;
 if f ? 'contactPhone' and (
   jsonb_typeof(f->'contactPhone') is distinct from 'string'
   or length(f->>'contactPhone')<>10
   or (f->>'contactPhone') !~ '^[0-9]{10}$'
 ) then raise exception 'FSC_INVALID'; end if;
 if private.purchase_product()<>'rubber' or coalesce(payload->>'productType','rubber')<>'rubber' or jsonb_typeof(f)<>'object'
   or coalesce(f->>'kind','') not in ('legacy','normal','fsc') then raise exception 'FSC_INVALID'; end if;
 if not private.valid_fsc_notice(f->'notice') or jsonb_typeof(f->'sixCuts') is distinct from 'boolean'
   or jsonb_typeof(f->'documents') is distinct from 'array'
   or jsonb_typeof(f->'settingsRevision') is distinct from 'number'
   or exists(select 1 from unnest(array['basePrice','rate','price']) k
      where jsonb_typeof(f->k) is distinct from 'number') then raise exception 'FSC_INVALID'; end if;
 if (f->>'settingsRevision')::numeric not between 0 and 2147483647
   or trunc((f->>'settingsRevision')::numeric)<>(f->>'settingsRevision')::numeric
   or exists(select 1 from unnest(array['basePrice','rate','price']) k
      where (f->>k)::numeric not between 0 and 9999999.99 or round((f->>k)::numeric,2)<>(f->>k)::numeric)
   or (f->>'basePrice')::numeric+(f->>'rate')::numeric<>(f->>'price')::numeric then raise exception 'FSC_INVALID'; end if;
 if f->>'kind'<>'fsc' then
  if jsonb_array_length(f->'documents')>4
    or exists(select 1 from jsonb_array_elements(f->'documents') d where d not in ('1'::jsonb,'2'::jsonb,'3'::jsonb,'4'::jsonb))
    or (select count(distinct d) from jsonb_array_elements(f->'documents') d)<>jsonb_array_length(f->'documents')
    then raise exception 'FSC_INVALID'; end if;
  return false;
 end if;
 if not private.rubber_actor_location(loc) then raise exception 'FSC_FORBIDDEN'; end if;
 docs:=f->'documents';
 if jsonb_array_length(docs)<2 or jsonb_array_length(docs)>4 or f->'sixCuts' is distinct from 'true'::jsonb
   or exists(select 1 from jsonb_array_elements(docs) d where d not in ('1'::jsonb,'2'::jsonb,'3'::jsonb,'4'::jsonb))
   or (select count(distinct d) from jsonb_array_elements(docs) d)<>jsonb_array_length(docs)
   or coalesce((payload->>'priceAdjustmentTarget')::numeric,0)<>0
   then raise exception 'FSC_DOCUMENTS_INVALID'; end if;
 if old_f->>'kind' is distinct from 'fsc' then
  j:=private.rubber_execution_job();
  if j.command_id is not null and j.location_id=loc then cfg:=j.policy->'fsc';
  else
    select jsonb_build_object('mode',rubber_bill_mode,'rate',fsc_rate,'revision',fsc_coupon_revision)
      into cfg from public.locations where id=loc and is_active;
  end if;
  select effective_price_cap into cap from private.resolve_rubber_bill_price_policy_without_quota(loc);
  if cfg->>'mode' is distinct from 'choice' or f->'settingsRevision' is distinct from cfg->'revision'
    or f->'basePrice' is distinct from to_jsonb(cap) or f->'rate' is distinct from cfg->'rate'
    then raise exception 'FSC_SETTINGS_CHANGED'; end if;
 end if;
 expected_price:=(f->>'basePrice')::numeric+(f->>'rate')::numeric;
 if expected_price is null or expected_price<=0 or round(expected_price,2)<>expected_price
   or f->'price' is distinct from to_jsonb(expected_price)
   or not exists(select 1 from jsonb_array_elements(payload->'items') i where i->>'itemType'='weigh')
   or exists(select 1 from jsonb_array_elements(payload->'items') i where i->>'itemType'='weigh'
      and (i->>'unitPrice')::numeric is distinct from expected_price)
   then raise exception 'FSC_PRICE_INVALID'; end if;
 return true;
end $$;
revoke all on function private.assert_fsc_purchase(jsonb) from public,anon,authenticated;
