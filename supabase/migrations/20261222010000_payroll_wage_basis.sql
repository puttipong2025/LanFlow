-- A null monthly amount identifies existing daily workers. Never expose a monthly
-- rate as a daily amount to older clients.
alter type public.financial_transaction_type add value if not exists 'EXTRA_PAY';
alter table public.profiles add column monthly_wage numeric,
  add constraint profiles_monthly_wage_check check (monthly_wage is null or
    (daily_wage = 0 and monthly_wage between 0 and 1000000000 and monthly_wage=trunc(monthly_wage,2)));
grant select(monthly_wage) on public.profiles to authenticated;
revoke update(daily_wage) on public.profiles from authenticated,anon;

create function private.payroll_gross(rate numeric, monthly boolean, paid numeric, period date)
returns numeric language sql immutable strict set search_path='' as $$
  select trunc(rate * paid / case when monthly then
    extract(day from (date_trunc('month',period::timestamp) + interval '1 month - 1 day'))
    else 1 end, 2)
$$;
revoke all on function private.payroll_gross from public,anon,authenticated;

create or replace function pg_temp.patch_payroll(fn regprocedure, variadic pairs text[])
returns void language plpgsql as $$
declare body text := pg_get_functiondef(fn);
begin
  for i in 1..array_length(pairs,1) by 2 loop
    if strpos(body,pairs[i])=0 then raise exception 'Missing payroll anchor % in %', pairs[i],fn; end if;
    body := replace(body,pairs[i],pairs[i+1]);
  end loop;
  execute body;
end;
$$;

-- Keep the FIFO planner shared by attendance, wage changes, and deletion preview.
select pg_temp.patch_payroll('private.plan_time_tracking_deductions(uuid,numeric,date,boolean)',
  'plan_time_tracking_deductions(', 'plan_payroll_basis(',
  'p_rebuild_open boolean DEFAULT false)', 'p_rebuild_open boolean, p_monthly boolean, p_restore jsonb)',
  'v_old_wage numeric;', 'v_old_wage numeric; v_old_monthly boolean;',
  E'select p.daily_wage\n  into v_old_wage',
  'select coalesce(p.monthly_wage,p.daily_wage),p.monthly_wage is not null into v_old_wage,v_old_monthly',
  'trunc(v_paid_days * p_daily_wage, 2)', 'private.payroll_gross(p_daily_wage,p_monthly,v_paid_days,v_month)',
  'parent.remaining_amount + case when p_rebuild_open', 'parent.remaining_amount + coalesce((p_restore->>parent.id::text)::numeric,0) + case when p_rebuild_open',
  '''noOp'', v_old_wage = p_daily_wage',
  $q$'oldMonthly',v_old_monthly,'newMonthly',p_monthly,
    'noOp', v_old_wage = p_daily_wage and v_old_monthly = p_monthly$q$);
revoke all on function private.plan_payroll_basis from public,anon,authenticated;

create or replace function private.plan_time_tracking_deductions(p_profile_id uuid,p_daily_wage numeric,p_through_month date,p_rebuild_open boolean default false)
returns jsonb language sql stable security definer set search_path='' as $$
  select private.plan_payroll_basis(p_profile_id,coalesce(p.monthly_wage,p_daily_wage),p_through_month,p_rebuild_open,p.monthly_wage is not null,'{}')
  from public.profiles p where p.id=p_profile_id
$$;
select pg_temp.patch_payroll('private.apply_time_tracking_deductions(uuid,date)',
 'select p.daily_wage into','select coalesce(p.monthly_wage,p.daily_wage) into');

-- All four surfaces use the same decimal calculation before final whole-baht rounding.
select pg_temp.patch_payroll('public.get_time_payroll_attendance_month(uuid,text)',
  'v_wage numeric;', 'v_wage numeric; v_monthly boolean;',
  'select p.daily_wage into v_wage','select coalesce(p.monthly_wage,p.daily_wage),p.monthly_wage is not null into v_wage,v_monthly',
  $q$trunc(coalesce((v_summary ->> 'paidDays')::numeric, 0) * coalesce(v_wage, 0), 2)$q$,
  $q$private.payroll_gross(v_wage,v_monthly,coalesce((v_summary->>'paidDays')::numeric,0),v_month)$q$);
select pg_temp.patch_payroll('public.preview_time_tracking_payroll_slip(uuid,text)',
 'v_wage numeric;', 'v_wage numeric; v_monthly boolean;',
 'select daily_wage into v_wage','select coalesce(monthly_wage,daily_wage),monthly_wage is not null into v_wage,v_monthly',
 'trunc(public.calculate_paid_work_days(', 'private.payroll_gross(v_wage,v_monthly,public.calculate_paid_work_days(',
 ') * v_wage, 2);', '),v_month);',
 $q$jsonb_build_object('netPay',$q$,
 $q$jsonb_build_object('grossPay',v_gross,'deductions',least(v_gross,v_used+v_remaining),
    'netBeforeRounding',greatest(v_gross-v_used-v_remaining,0),'netPay',$q$);
select pg_temp.patch_payroll('public.create_time_tracking_payroll_slip_internal_20260901(uuid,text,boolean)',
 'v_daily_wage numeric;', 'v_daily_wage numeric; v_monthly_wage numeric;',
 'select p.daily_wage into v_daily_wage','select p.daily_wage,p.monthly_wage into v_daily_wage,v_monthly_wage',
 'trunc(v_total_days * v_daily_wage, 2)', 'private.payroll_gross(coalesce(v_monthly_wage,v_daily_wage),v_monthly_wage is not null,v_total_days,v_month)',
 $q$'lockedAt', v_snapshot_at$q$, $q$'monthlyWage',v_monthly_wage,'lockedAt', v_snapshot_at$q$);

-- Explicit basis on new calls. Legacy signatures are restricted to daily profiles.
do $$
declare
  fn regprocedure;
  guard text := $q$if not private.is_global_time_payroll_manager() or not private.can_manage_time_payroll_profile(p_profile_id) then raise exception 'Forbidden'; end if;
  if p_monthly is null or (p_monthly and p_daily_wage<>trunc(p_daily_wage,2)) then raise exception 'INVALID_WAGE_PRECISION'; end if;$q$;
begin
  foreach fn in array array['public.preview_time_tracking_wage_recalculation(uuid,numeric)'::regprocedure,
                          'public.commit_time_tracking_wage_recalculation(uuid,numeric,text)'::regprocedure] loop
    perform pg_temp.patch_payroll(fn,
      E')\n RETURNS jsonb', E', p_monthly boolean)\n RETURNS jsonb',
      E'if not private.can_manage_time_payroll_profile(p_profile_id) then\n    raise exception ''Forbidden'';\n  end if;',guard,
      'private.plan_time_tracking_deductions(', 'private.plan_payroll_basis(',
      E'::date,\n    true\n  );', E'::date,\n    true,p_monthly,''{}''\n  );');
  end loop;
end $$;
select pg_temp.patch_payroll('public.commit_time_tracking_wage_recalculation(uuid,numeric,text,boolean)',
 'set daily_wage = p_daily_wage',
 'set daily_wage = case when p_monthly then 0 else p_daily_wage end, monthly_wage=case when p_monthly then p_daily_wage end',
 $q$'dailyWage', v_plan -> 'oldWage'$q$, $q$'monthly',v_plan->'oldMonthly','dailyWage', v_plan -> 'oldWage'$q$,
 $q$'dailyWage', v_plan -> 'newWage'$q$, $q$'monthly',v_plan->'newMonthly','dailyWage', v_plan -> 'newWage'$q$);
revoke all on function public.preview_time_tracking_wage_recalculation(uuid,numeric,boolean),public.commit_time_tracking_wage_recalculation(uuid,numeric,text,boolean) from public,anon;
grant execute on function public.preview_time_tracking_wage_recalculation(uuid,numeric,boolean),public.commit_time_tracking_wage_recalculation(uuid,numeric,text,boolean) to authenticated;
create or replace function public.preview_time_tracking_wage_recalculation(p_profile_id uuid,p_daily_wage numeric)
returns jsonb language sql stable security definer set search_path='' as $$
  select public.preview_time_tracking_wage_recalculation(p_profile_id,p_daily_wage,false)
$$;
create or replace function public.commit_time_tracking_wage_recalculation(p_profile_id uuid,p_daily_wage numeric,p_expected_digest text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not private.is_global_time_payroll_manager() then raise exception 'Forbidden'; end if;
  perform pg_advisory_xact_lock(hashtextextended('time-payroll-attendance:'||p_profile_id::text,0));
  if exists(select from public.profiles where id=p_profile_id and monthly_wage is not null) then raise exception 'WAGE_PREVIEW_REQUIRED'; end if;
  return public.commit_time_tracking_wage_recalculation(p_profile_id,p_daily_wage,p_expected_digest,false);
end $$;
select pg_temp.patch_payroll('public.update_time_tracking_wage(uuid,numeric)',
 'if not private.can_manage_time_payroll_profile(', 'if not private.is_global_time_payroll_manager() or not private.can_manage_time_payroll_profile(',
 'if v_old_wage = p_daily_wage then',
 $q$if exists(select from public.profiles where id=p_profile_id and monthly_wage is not null) then raise exception 'WAGE_PREVIEW_REQUIRED'; end if;
 if v_old_wage = p_daily_wage then$q$);
