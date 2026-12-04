-- Native cash may be positive even when its THB reference rounds to zero.
-- Computed metadata is canonical PostgreSQL decimal arithmetic; tolerate only
-- binary transport noise (less than 0.0002 LAK at the 1e12 LAK boundary).
do $$
declare definition text; old_check text;
begin
 definition:=pg_get_functiondef('private.validate_currency_payment(jsonb,numeric,uuid,text,boolean,jsonb)'::regprocedure);
 old_check:='or b+k<=0';
 if position(old_check in definition)=0 then raise exception 'Currency amount contract changed'; end if;
 definition:=replace(definition,old_check,'or (b+k<=0 and not (is_bill and kind=''bill'' and mode=''baht'' and base=0))');
 definition:=replace(definition,
  'if base is distinct from expected_base or k<>expected_k or (p->>''kipBeforeRounding'')::numeric is distinct from before_k
    or (p->>''roundingDifference'')::numeric is distinct from k-before_k then',
  'if base is distinct from expected_base or base>999999999.99 or k<>expected_k
    or p->>''kipBeforeRounding'' is null or p->>''roundingDifference'' is null
    or abs((p->>''kipBeforeRounding'')::numeric-before_k)>0.0002
    or abs((p->>''roundingDifference'')::numeric-(k-before_k))>0.0002 then');
 if position('base>999999999.99' in definition)=0 then raise exception 'Currency metadata contract changed'; end if;
 definition:=replace(definition,'return p;','return p||jsonb_build_object(''kipBeforeRounding'',before_k,''roundingDifference'',k-before_k);');
 execute definition;
end $$;

create function private.has_zero_reference_currency(payload jsonb) returns boolean language plpgsql stable security definer set search_path='' as $$
begin
 if (payload->>'cost')::numeric is distinct from 0 or payload#>>'{currencyPayment,kind}' is distinct from 'direct' then return false; end if;
 return private.validate_currency_payment(payload->'currencyPayment',0,(payload->>'locationId')::uuid,payload->>'type',false,null) is not null;
exception when others then return false;
end $$;
revoke all on function private.has_zero_reference_currency(jsonb) from public,anon,authenticated;

do $$
declare definition text; needle text;
begin
 definition:=pg_get_functiondef('public.sync_income_expense_core(jsonb)'::regprocedure);
 needle:='if v_cost is null or v_cost <= 0 then';
 if position(needle in definition)=0 then raise exception 'Income expense zero-value contract changed'; end if;
 execute replace(definition,needle,'if v_cost is null or v_cost < 0 or (v_cost=0 and not private.has_zero_reference_currency(payload)) then');
 definition:=pg_get_functiondef('private.create_income_expense_approval_request_20260805080000(jsonb)'::regprocedure);
 needle:='(v_bill_option is distinct from ''บิลขาย'' and v_cost = 0)';
 if position(needle in definition)=0 then raise exception 'Income expense approval zero-value contract changed'; end if;
 execute replace(definition,needle,'(v_bill_option is distinct from ''บิลขาย'' and v_cost=0 and not private.has_zero_reference_currency(payload))');
end $$;
notify pgrst,'reload schema';
