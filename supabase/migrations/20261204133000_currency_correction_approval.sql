-- Once a payment has been explicitly confirmed, correcting its currency split
-- requires approval even if the ordinary amount/date rules do not match.
create function private.currency_correction_requires_approval(payload jsonb,purchase boolean) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare previous jsonb; source_value numeric;
begin
 if payload->>'operation' is distinct from 'update' or not payload ? 'currencyPayment'
  or payload#>>'{currencyPayment,kind}'='exchange' then return false; end if;
 if purchase then
  select b.currency_payment,b.net_total into previous,source_value from public.rubber_bills b
   where b.client_temp_id=payload->>'clientTempId' and b.location_id=(payload->>'locationId')::uuid;
 else
  select e.currency_payment,e.cost into previous,source_value from public.income_expense e
   where e.client_temp_id=payload->>'clientTempId' and e.location_id=(payload->>'locationId')::uuid;
 end if;
 return previous is not null and previous->>'kind'<>'exchange'
  and source_value=(payload->>case when purchase then 'netTotal' else 'cost' end)::numeric
  and (previous->'mode' is distinct from payload#>'{currencyPayment,mode}'
   or previous->'baht' is distinct from payload#>'{currencyPayment,baht}'
   or previous->'kip' is distinct from payload#>'{currencyPayment,kip}');
end $$;
revoke all on function private.currency_correction_requires_approval(jsonb,boolean) from public,anon,authenticated;
grant execute on function private.currency_correction_requires_approval(jsonb,boolean) to postgres;

do $$
declare signature text; definition text; needle text:='if cardinality(v_reasons) = 0 then';
begin
 foreach signature in array array['private.create_income_expense_approval_request_20260805080000(jsonb)','private.sync_rubber_bill_approval_20260823010000(jsonb)'] loop
  definition:=pg_get_functiondef(signature::regprocedure);
  if position(needle in definition)=0 then raise exception 'Approval reasons contract changed'; end if;
  execute replace(definition,needle,
   'if private.currency_correction_requires_approval(payload,'||case when signature like '%rubber%' then 'true' else 'false' end||') then v_reasons:=array_append(v_reasons,''currency_correction''); end if; '||needle);
 end loop;
end $$;
notify pgrst,'reload schema';
