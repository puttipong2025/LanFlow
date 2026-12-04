-- Bind the payment too, before an approval or source receipt can be replayed.
create table private.currency_submission_identities (
 domain text not null, command_key text not null, actor_id uuid not null, fingerprint text not null,
 primary key(domain,command_key)
);
revoke all on private.currency_submission_identities from public,anon,authenticated;
create function private.bind_currency_submission(domain text,payload jsonb) returns void language plpgsql security definer set search_path='' as $$
declare saved private.currency_submission_identities; actor uuid; key text:=payload->>'idempotencyKey'; fp text:=md5(payload::text); bypass boolean;
begin
 if not payload ? 'currencyPayment' then return; end if;
 actor:=case when domain='purchase' then private.rubber_execution_actor() else auth.uid() end;
 bypass:=domain='income' and coalesce(current_setting('app.bypass_income_expense_approval',true),'false')='true';
 if actor is null or key is null or key='' then raise exception 'ข้อมูลคำสั่งไม่ถูกต้อง'; end if;
 perform pg_advisory_xact_lock(hashtextextended('currency:'||domain||':'||key,0));
 select * into saved from private.currency_submission_identities s where s.domain=bind_currency_submission.domain and s.command_key=key;
 if found then
  if saved.fingerprint<>fp or (saved.actor_id<>actor and not bypass) then raise exception 'ข้อมูลคำขอไม่ตรงกับคำขอเดิม'; end if;
 else insert into private.currency_submission_identities values(domain,key,actor,fp); end if;
end $$;
revoke all on function private.bind_currency_submission(text,jsonb) from public,anon,authenticated;

-- Inject at the outer sync entrypoints, retaining the established owner logic.
do $$ declare definition text; signature text; needle text;
begin
 foreach signature in array array['public.sync_income_expense(jsonb)','public.sync_rubber_bill(jsonb)'] loop
  definition:=pg_get_functiondef(signature::regprocedure);
  needle:='perform set_config(''app.currency_payment_payload'',payload::text,true);';
  if position(needle in definition)=0 then raise exception 'Currency sync wrapper contract changed'; end if;
  execute replace(definition,needle,'perform private.bind_currency_submission('||quote_literal(case when signature like '%rubber%' then 'purchase' else 'income' end)||',payload); '||needle);
 end loop;
end $$;

alter function public.create_income_expense_approval_request(jsonb) rename to create_income_expense_approval_before_currency;
create function public.create_income_expense_approval_request(payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not coalesce(private.is_active_user(),false) or not public.can_access_location((payload->>'locationId')::uuid) then
  return jsonb_build_object('status','failed','errorMessage','Location access denied'); end if;
 perform private.bind_currency_submission('income',payload);
 return public.create_income_expense_approval_before_currency(payload);
end $$;
revoke all on function public.create_income_expense_approval_before_currency(jsonb) from public,anon,authenticated;
revoke all on function public.create_income_expense_approval_request(jsonb) from public,anon;
grant execute on function public.create_income_expense_approval_request(jsonb) to authenticated;

alter function public.approve_rubber_bill_approval_request(uuid) rename to approve_rubber_bill_before_currency;
create function public.approve_rubber_bill_approval_request(p_request_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare payload jsonb; result jsonb; previous text:=current_setting('app.currency_payment_payload',true);
begin
 if not private.rubber_actor_active() or not private.rubber_actor_approves_request(p_request_id) then raise exception 'ไม่มีสิทธิ์อนุมัติคำขอบิลยาง'; end if;
 select proposed_payload into payload from public.rubber_bill_approval_requests where id=p_request_id;
 perform set_config('app.currency_payment_payload',payload::text,true);
 result:=public.approve_rubber_bill_before_currency(p_request_id);
 perform set_config('app.currency_payment_payload',coalesce(previous,''),true); return result;
exception when others then perform set_config('app.currency_payment_payload',coalesce(previous,''),true); raise;
end $$;
revoke all on function public.approve_rubber_bill_before_currency(uuid) from public,anon,authenticated;
revoke all on function public.approve_rubber_bill_approval_request(uuid) from public,anon;
grant execute on function public.approve_rubber_bill_approval_request(uuid) to authenticated,service_role;

alter function public.get_rubber_bill_operational_feed_v2(uuid,text,text,text,timestamptz,text,integer) rename to get_rubber_bill_feed_before_currency;
create function public.get_rubber_bill_operational_feed_v2(p_location_id uuid,p_mode text default 'latest',p_document_status text default 'any',
 p_search text default '',p_cursor_sort_at timestamptz default null,p_cursor_work_identity text default null,p_page_size integer default 50)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; rows jsonb;
begin
 result:=public.get_rubber_bill_feed_before_currency(p_location_id,p_mode,p_document_status,p_search,p_cursor_sort_at,p_cursor_work_identity,p_page_size);
 select coalesce(jsonb_agg(e.value||case when b.currency_payment is null then '{}'::jsonb else jsonb_build_object('currency_payment',b.currency_payment) end order by e.ordinality),'[]'::jsonb)
 into rows from jsonb_array_elements(result->'rows') with ordinality e(value,ordinality)
 left join public.rubber_bills b on b.id::text=e.value->>'id' and b.location_id=p_location_id;
 return jsonb_set(result,'{rows}',rows);
end $$;
revoke all on function public.get_rubber_bill_feed_before_currency(uuid,text,text,text,timestamptz,text,integer) from public,anon,authenticated;
revoke all on function public.get_rubber_bill_operational_feed_v2(uuid,text,text,text,timestamptz,text,integer) from public,anon;
grant execute on function public.get_rubber_bill_operational_feed_v2(uuid,text,text,text,timestamptz,text,integer) to authenticated;

-- Exchange money is not a business expense in branch bonus source calculations.
do $$ declare definition text; needle text:='e.cost > 0::numeric';
begin
 definition:=pg_get_viewdef('private.branch_bonus_source_rows'::regclass,true);
 if position(needle in definition)=0 then raise exception 'Branch bonus expense contract changed'; end if;
 execute 'create or replace view private.branch_bonus_source_rows as '||replace(definition,needle,needle||' AND coalesce(e.currency_payment->>''kind'','''')<>''exchange''');
end $$;
notify pgrst,'reload schema';
