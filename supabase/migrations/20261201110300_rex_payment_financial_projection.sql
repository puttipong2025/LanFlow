-- A view allows branch/date/limit predicates to reach the original indexes.
-- A security-definer SETOF function materializes every branch before the caller filters it.
do $$ declare cols text;
begin
  select string_agg(case when a.attname='verified_at'
    then 'case when p.export_id is null then e.verified_at else p.paid_at end as verified_at'
    else format('e.%I',a.attname) end,',' order by a.attnum) into cols
  from pg_attribute a where a.attrelid='public.rubber_exports'::regclass and a.attnum>0 and not a.attisdropped;
  execute 'create view private.rubber_export_financial_source as select '||cols||
    ' from public.rubber_exports e left join public.rubber_export_payments p on p.export_id=e.id
      where p.export_id is null or p.payment_status=''paid''';
end $$;
revoke all on private.rubber_export_financial_source from public,anon,authenticated,service_role;
-- Existing financial serializers call this computed field with the source composite.
create function public.report_lock_no(source_row private.rubber_export_financial_source) returns text
language sql stable security definer set search_path='' as $$
  select private.active_report_no('rubber_export',source_row.id);
$$;
revoke all on function public.report_lock_no(private.rubber_export_financial_source) from public,anon,authenticated,service_role;
do $$ declare f regprocedure; body text;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('private','public') and p.prokind='f'
      and p.prosrc like '%private.rubber_export_financial_rows()%'
  loop
    body:=pg_get_functiondef(f);
    execute replace(body,'private.rubber_export_financial_rows()','private.rubber_export_financial_source');
  end loop;
end $$;
drop function private.rubber_export_financial_rows();

-- Canonicalize zero on a new-contract retry too, without changing legacy zero destinations.
do $$ declare body text;
begin
  body:=pg_get_functiondef('public.verify_rubber_export_atomic(uuid,numeric,numeric,numeric,text,integer)'::regprocedure);
  body:=replace(body,'if not enabled or e.status=''verified'' then',
    'if e.status=''verified'' and exists(select 1 from public.rubber_export_payments where export_id=e.id)
       and round(e.original_weight_total*p_work_rate+p_other_operating_cost,2)=0 then
       p_expense_destination:=''branch'';
     end if;
     if not enabled or e.status=''verified'' then');
  execute body;
end $$;
notify pgrst,'reload schema';
