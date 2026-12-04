alter table private.currency_submission_identities add column accepted boolean not null default false;

create or replace function private.bind_currency_submission(domain text,payload jsonb) returns void language plpgsql security definer set search_path='' as $$
declare saved private.currency_submission_identities; actor uuid; key text:=payload->>'idempotencyKey'; fp text:=md5(payload::text); bypass boolean;
begin
 if not payload ? 'currencyPayment' then return; end if;
 actor:=case when domain='purchase' then private.rubber_execution_actor() else auth.uid() end;
 bypass:=domain='income' and coalesce(current_setting('app.bypass_income_expense_approval',true),'false')='true';
 if actor is null or key is null or key='' then raise exception 'ข้อมูลคำสั่งไม่ถูกต้อง'; end if;
 -- Approval owns the request row already: read immutable identity without taking
 -- the submit lock in reverse order. The request's original payload is authoritative.
 if not bypass then perform pg_advisory_xact_lock(hashtextextended('currency:'||domain||':'||key,0)); end if;
 select * into saved from private.currency_submission_identities s where s.domain=bind_currency_submission.domain and s.command_key=key;
 if found then
  if saved.fingerprint<>fp or (saved.actor_id<>actor and not bypass) then raise exception 'ข้อมูลคำขอไม่ตรงกับคำขอเดิม'; end if;
 elsif not bypass then insert into private.currency_submission_identities(domain,command_key,actor_id,fingerprint) values(domain,key,actor,fp);
 end if;
end $$;

create function private.finish_currency_submission(p_domain text,payload jsonb,result jsonb) returns void language plpgsql security definer set search_path='' as $$
begin
 if not payload ? 'currencyPayment' then return; end if;
 if result->>'status' in ('synced','pending_approval','pending') then
  update private.currency_submission_identities set accepted=true where domain=p_domain and command_key=payload->>'idempotencyKey';
 else delete from private.currency_submission_identities where domain=p_domain and command_key=payload->>'idempotencyKey' and not accepted;
 end if;
end $$;
revoke all on function private.finish_currency_submission(text,jsonb,jsonb) from public,anon,authenticated;

create or replace function public.sync_income_expense(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; previous text:=current_setting('app.currency_payment_payload',true);
begin
 if not coalesce(private.is_active_user(),false) or not public.can_access_location((payload->>'locationId')::uuid) then
  return jsonb_build_object('status','failed','errorMessage','Location access denied'); end if;
 perform private.bind_currency_submission('income',payload);
 perform set_config('app.currency_payment_payload',payload::text,true);
 result:=public.sync_income_expense_before_currency(payload);
 perform private.finish_currency_submission('income',payload,result);
 perform set_config('app.currency_payment_payload',coalesce(previous,''),true); return result;
exception when raise_exception then
 perform set_config('app.currency_payment_payload',coalesce(previous,''),true);
 return jsonb_build_object('status','conflict','errorMessage',sqlerrm);
end $$;
create or replace function public.create_income_expense_approval_request(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if not coalesce(private.is_active_user(),false) or not public.can_access_location((payload->>'locationId')::uuid) then
  return jsonb_build_object('status','failed','errorMessage','Location access denied'); end if;
 perform private.bind_currency_submission('income',payload);
 result:=public.create_income_expense_approval_before_currency(payload);
 perform private.finish_currency_submission('income',payload,result); return result;
exception when raise_exception then return jsonb_build_object('status','failed','errorMessage',sqlerrm);
end $$;

create or replace function public.sync_rubber_bill(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; previous text:=current_setting('app.currency_payment_payload',true);
begin
 if not private.rubber_actor_location((payload->>'locationId')::uuid) then
  return jsonb_build_object('status','failed','errorMessage','ไม่มีสิทธิ์ทำรายการบิลยาง'); end if;
 perform private.bind_currency_submission('purchase',payload);
 perform set_config('app.currency_payment_payload',payload::text,true);
 result:=public.sync_rubber_bill_before_currency(payload);
 perform private.finish_currency_submission('purchase',payload,result);
 perform set_config('app.currency_payment_payload',coalesce(previous,''),true); return result;
exception when raise_exception then
 perform set_config('app.currency_payment_payload',coalesce(previous,''),true);
 return jsonb_build_object('status','conflict','errorMessage',sqlerrm);
end $$;
notify pgrst,'reload schema';
