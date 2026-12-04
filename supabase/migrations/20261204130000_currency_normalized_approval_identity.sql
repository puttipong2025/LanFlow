-- Sale approval normalizes product lines before persisting the request. Bind
-- approval to that exact server-owned snapshot as well as the submitted command.
alter table private.currency_submission_identities add column approval_fingerprint text;
update private.currency_submission_identities identity
set approval_fingerprint=md5(request.requested_payload::text)
from public.income_expense_approval_requests request
where identity.domain='income' and identity.command_key=request.requested_payload->>'idempotencyKey'
 and request.requested_payload ? 'currencyPayment';

create or replace function private.bind_currency_submission(domain text,payload jsonb) returns void language plpgsql security definer set search_path='' as $$
declare saved private.currency_submission_identities; actor uuid; key text:=payload->>'idempotencyKey'; fp text:=md5(payload::text); bypass boolean;
begin
 if not payload ? 'currencyPayment' then return; end if;
 actor:=case when domain='purchase' then private.rubber_execution_actor() else auth.uid() end;
 bypass:=domain='income' and coalesce(current_setting('app.bypass_income_expense_approval',true),'false')='true';
 if actor is null or key is null or key='' then raise exception 'ข้อมูลคำสั่งไม่ถูกต้อง'; end if;
 if not bypass then perform pg_advisory_xact_lock(hashtextextended('currency:'||domain||':'||key,0)); end if;
 select * into saved from private.currency_submission_identities s where s.domain=bind_currency_submission.domain and s.command_key=key;
 if found then
  if (saved.fingerprint<>fp and not (bypass and saved.approval_fingerprint is not distinct from fp))
    or (saved.actor_id<>actor and not bypass) then raise exception 'ข้อมูลคำขอไม่ตรงกับคำขอเดิม'; end if;
 elsif not bypass then
  insert into private.currency_submission_identities(domain,command_key,actor_id,fingerprint) values(domain,key,actor,fp);
 end if;
end $$;

create or replace function private.finish_currency_submission(p_domain text,payload jsonb,result jsonb) returns void language plpgsql security definer set search_path='' as $$
declare normalized text;
begin
 if not payload ? 'currencyPayment' then return; end if;
 if result->>'status' in ('synced','pending_approval','pending') then
  if p_domain='income' and result ? 'requestId' then
   select md5(request.requested_payload::text) into normalized
   from public.income_expense_approval_requests request
   where request.id=(result->>'requestId')::uuid
    and request.requested_payload->>'idempotencyKey'=payload->>'idempotencyKey';
  end if;
  update private.currency_submission_identities set accepted=true,
   approval_fingerprint=coalesce(normalized,approval_fingerprint)
  where domain=p_domain and command_key=payload->>'idempotencyKey';
 else
  delete from private.currency_submission_identities where domain=p_domain and command_key=payload->>'idempotencyKey' and not accepted;
 end if;
end $$;
notify pgrst,'reload schema';
