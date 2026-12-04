alter table public.cash_count_sessions add column system_balance_kip numeric(18,0) not null default 0;
alter table public.cash_counts add column system_balance_kip numeric(18,0) not null default 0;
alter table public.cash_counts add column actual_total_kip numeric(18,0) not null default 0;
alter table public.cash_counts add column difference_total_kip numeric(18,0) not null default 0;
grant select(system_balance_kip) on public.cash_count_sessions to authenticated;
grant select(system_balance_kip,actual_total_kip,difference_total_kip) on public.cash_counts to authenticated;

create or replace function private.cash_count_counts_valid(p_counts jsonb) returns boolean language sql immutable set search_path='' as $$
 select coalesce(jsonb_typeof(p_counts)='object' and p_counts ?& array['1','2','5','10','20','50','100','500','1000']
 and (not exists(select 1 from jsonb_object_keys(p_counts) k where k not in ('1','2','5','10','20','50','100','500','1000',
 'kip_500','kip_1000','kip_2000','kip_5000','kip_10000','kip_20000','kip_50000','kip_100000')))
 and (not exists(select 1 from jsonb_object_keys(p_counts) k where k like 'kip_%')
   or p_counts ?& array['kip_500','kip_1000','kip_2000','kip_5000','kip_10000','kip_20000','kip_50000','kip_100000'])
 and not exists(select 1 from jsonb_each(p_counts) e where jsonb_typeof(value)<>'number' or value::text !~ '^\d+$' or value::text::numeric>10000000),false);
$$;
create or replace function private.cash_count_total(p_counts jsonb) returns numeric language sql immutable set search_path='' as $$
 select coalesce(sum(item.key::numeric*item.value::numeric),0) from jsonb_each_text(p_counts) item where item.key not like 'kip_%';
$$;
create function private.cash_count_kip_total(p_counts jsonb) returns numeric language sql immutable set search_path='' as $$
 select coalesce(sum(substring(item.key from 5)::numeric*item.value::numeric),0) from jsonb_each_text(p_counts) item where item.key like 'kip_%';
$$;
revoke all on function private.cash_count_kip_total(jsonb) from public,anon,authenticated;

create function private.capture_cash_count_currency() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='cash_count_sessions' then
  new.system_balance_kip:=coalesce((private.calculate_dashboard_summary(new.location_id)->>'netCashFlowKip')::numeric,0);
 else
  select system_balance_kip into new.system_balance_kip from public.cash_count_sessions where id=new.session_id;
  if new.system_balance_kip<>0 and not new.actual_counts ? 'kip_500' then raise exception 'ต้องนับยอดเงินจริงกีบในรอบนี้'; end if;
  new.actual_total_kip:=private.cash_count_kip_total(new.actual_counts);
  new.difference_total_kip:=new.actual_total_kip-new.system_balance_kip;
 end if;
 return new;
end $$;
revoke all on function private.capture_cash_count_currency() from public,anon,authenticated;
create trigger capture_currency before insert on public.cash_count_sessions for each row execute function private.capture_cash_count_currency();
create trigger capture_currency before insert on public.cash_counts for each row execute function private.capture_cash_count_currency();

alter function public.start_cash_count_session(uuid) rename to start_cash_count_session_before_currency;
create function public.start_cash_count_session(p_location_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; k numeric;
begin
 result:=public.start_cash_count_session_before_currency(p_location_id);
 if result->'session' is not null and result->'session'<>'null'::jsonb then
 select system_balance_kip into k from public.cash_count_sessions where id=(result#>>'{session,id}')::uuid;
 result:=jsonb_set(result,'{session,systemBalanceKip}',to_jsonb(coalesce(k,0)));
 end if; return result;
end $$;
alter function public.get_cash_count_session(uuid) rename to get_cash_count_session_before_currency;
create function public.get_cash_count_session(p_location_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; k numeric;
begin
 result:=public.get_cash_count_session_before_currency(p_location_id);
 if result->'session' is not null and result->'session'<>'null'::jsonb then
 select system_balance_kip into k from public.cash_count_sessions where id=(result#>>'{session,id}')::uuid;
 result:=jsonb_set(result,'{session,systemBalanceKip}',to_jsonb(coalesce(k,0)));
 end if; return result;
end $$;
alter function public.submit_cash_count_v3(uuid,jsonb,uuid[]) rename to submit_cash_count_v3_before_currency;
create function public.submit_cash_count_v3(p_session_id uuid,p_actual_counts jsonb,p_evidence_ids uuid[] default '{}'::uuid[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; c public.cash_counts;
begin
 result:=public.submit_cash_count_v3_before_currency(p_session_id,p_actual_counts,p_evidence_ids);
 select * into c from public.cash_counts where id=(result->>'id')::uuid;
 return result||jsonb_build_object('systemBalanceKip',c.system_balance_kip,'actualTotalKip',c.actual_total_kip,'differenceTotalKip',c.difference_total_kip);
end $$;
revoke all on function public.start_cash_count_session_before_currency(uuid),public.get_cash_count_session_before_currency(uuid),public.submit_cash_count_v3_before_currency(uuid,jsonb,uuid[]) from public,anon,authenticated;
revoke all on function public.start_cash_count_session(uuid),public.get_cash_count_session(uuid),public.submit_cash_count_v3(uuid,jsonb,uuid[]) from public,anon;
grant execute on function public.start_cash_count_session(uuid),public.get_cash_count_session(uuid),public.submit_cash_count_v3(uuid,jsonb,uuid[]) to authenticated;
notify pgrst,'reload schema';
