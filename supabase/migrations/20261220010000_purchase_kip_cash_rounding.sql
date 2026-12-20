-- Purchase-only cash rounding. Unmarked queued/approved receipts retain 500.
create function private.validate_purchase_currency_payment(p jsonb,base numeric,loc uuid,tx_type text,is_bill boolean,old_payment jsonb,purchase boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare before_k numeric; actual_k numeric; legacy_k numeric; validated jsonb;
begin
 if not coalesce(p ? 'kipRoundingStep',false) then
  if old_payment->'kipRoundingStep'='5000'::jsonb and p->>'mode'<>'baht' then
   raise exception 'ต้องคงกติกาปัดยอดกีบของรายการ';
  end if;
  return private.validate_currency_payment(p,base,loc,tx_type,is_bill,old_payment);
 end if;
 if not purchase or not is_bill or tx_type<>'expense' or p->>'kind' is distinct from 'bill'
  or p->'kipRoundingStep' is distinct from '5000'::jsonb or coalesce(p->>'mode','') not in ('kip','mixed') then
  raise exception 'กติกาปัดยอดกีบใช้ได้เฉพาะบิลรับซื้อ';
 end if;
 before_k:=(base-(p->>'baht')::numeric)*(p->>'rate')::numeric;
 actual_k:=round(before_k/5000)*5000;
 if actual_k is null or actual_k<=0 then raise exception 'ยอดกีบหลังปัดต้องมากกว่า 0'; end if;
 if actual_k>999999999999 or (p->>'kip')::numeric is distinct from actual_k
  or p->>'kipBeforeRounding' is null or p->>'roundingDifference' is null
  or abs((p->>'kipBeforeRounding')::numeric-before_k)>0.0002
  or abs((p->>'roundingDifference')::numeric-(actual_k-before_k))>0.0002 then
  raise exception 'ยอดรับ–จ่ายหรือส่วนต่างไม่ตรงกับการคำนวณ';
 end if;
 -- Reuse the established amount, branch-rate and immutable-rate validation.
 legacy_k:=round(before_k/500)*500;
 validated:=private.validate_currency_payment((p-'kipRoundingStep')||jsonb_build_object(
  'kip',legacy_k,'kipBeforeRounding',before_k,'roundingDifference',legacy_k-before_k),base,loc,tx_type,is_bill,old_payment);
 return validated||jsonb_build_object('kipRoundingStep',5000,'kip',actual_k,
  'kipBeforeRounding',before_k,'roundingDifference',actual_k-before_k);
end $$;
revoke all on function private.validate_purchase_currency_payment(jsonb,numeric,uuid,text,boolean,jsonb,boolean) from public,anon,authenticated;

do $$
declare body text; needle text;
begin
 body:=pg_get_functiondef('private.apply_currency_payment()'::regprocedure);
 needle:='is_bill or coalesce(to_jsonb(new)->>''bill_option'','''')=''บิลขาย'',old_p)';
 if position(needle in body)=0 then raise exception 'Currency write contract changed'; end if;
 body:=replace(body,'private.validate_currency_payment(', 'private.validate_purchase_currency_payment(');
 execute replace(body,needle,'is_bill or coalesce(to_jsonb(new)->>''bill_option'','''')=''บิลขาย'',old_p,is_bill)');

 body:=pg_get_functiondef('private.validate_currency_approval_payload()'::regprocedure);
 needle:='coalesce(is_bill,false),prior)';
 if position(needle in body)=0 then raise exception 'Currency approval contract changed'; end if;
 body:=replace(body,'private.validate_currency_payment(', 'private.validate_purchase_currency_payment(');
 execute replace(body,needle,'coalesce(is_bill,false),prior,tg_table_name=''rubber_bill_approval_requests'')');
end $$;
notify pgrst,'reload schema';
