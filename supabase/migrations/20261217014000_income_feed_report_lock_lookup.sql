-- Daily purchase rows looked up a report through two SECURITY DEFINER calls
-- for every bill before grouping. Inline the identical indexed lookup within
-- the already-authorized feed; retain the latest active report per bill.
do $migration$
declare
  signature text;
  body text;
  lookup text;
  expected_lookup text := $expected$
    select b.report_no
    from public.report_items i
    join public.report_batches b on b.id = i.report_id
    where i.entity_type = p_entity_type
      and i.entity_id = p_entity_id
      and i.active = true
      and b.status = 'active'
    order by b.created_at desc, b.id desc
    limit 1;
  $expected$;
  joined_source text := $join$
    from public.rubber_bills b
    left join lateral (
      select report.report_no
      from public.report_items item
      join public.report_batches report on report.id = item.report_id
      where item.entity_type = 'rubber_bill'
        and item.entity_id = b.id
        and item.active = true
        and report.status = 'active'
      order by report.created_at desc, report.id desc
      limit 1
    ) feed_report_lock on true
  $join$;
begin
  select prosrc into lookup from pg_proc
    where oid = 'private.active_report_no(text,uuid)'::regprocedure;
  if regexp_replace(btrim(lookup), '\s+', ' ', 'g')
    is distinct from regexp_replace(btrim(expected_lookup), '\s+', ' ', 'g') then
    raise exception 'Report lock contract changed; review before optimizing the feed';
  end if;

  foreach signature in array array[
    'public.get_income_expense_operational_feed_on_demand(uuid,text,text,text)',
    'private.income_expense_operational_row_before_currency(uuid,text,uuid,date)'
  ] loop
    body := pg_get_functiondef(signature::regprocedure);
    if (length(body) - length(replace(body, 'max(public.report_lock_no(b))', '')))
        <> length('max(public.report_lock_no(b))')
      or (length(body) - length(replace(body, 'from public.rubber_bills b', '')))
        <> length('from public.rubber_bills b') then
      raise exception 'Unexpected daily purchase feed definition: %', signature;
    end if;
    body := replace(body, 'max(public.report_lock_no(b))', 'max(feed_report_lock.report_no)');
    body := replace(body, 'from public.rubber_bills b', joined_source);
    execute body;
  end loop;
end;
$migration$;

notify pgrst, 'reload schema';
