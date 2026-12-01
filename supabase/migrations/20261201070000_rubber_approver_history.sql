create index rubber_approver_history_idx on public.rubber_bill_approval_requests
  (approved_at desc, approved_by_user_id, id) where request_status='approved';

create function public.get_rubber_approver_history(
  p_page integer default 1,p_actor uuid default null,p_location_id uuid default null,
  p_date date default null,p_action text default 'all',p_search text default ''
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare days integer:=private.history_retention_days();
  first_day date:=private.history_retention_cutoff_date(days);
  today date:=(current_timestamp at time zone 'Asia/Bangkok')::date;
begin
  if not private.is_active_user() or not private.can_access_super_admin_features() then
    raise exception 'History access denied' using errcode='42501';
  end if;
  if p_location_id is not null and not private.can_access_location(p_location_id) then
    raise exception 'Location access denied' using errcode='42501';
  end if;
  if p_page is null or p_page<1 or p_page>1000000 or p_action is null or p_action not in ('all','create','update','delete')
    or p_search is null or char_length(p_search)>100 or (p_date is not null and p_date not between first_day and today) then
    raise exception 'Invalid history filters' using errcode='22023';
  end if;
  return (
    with scoped as materialized (
      select r.id,r.approved_by_user_id as actor_id,coalesce(p.name,r.approved_by_name,'ไม่ระบุชื่อ') as current_name,
        r.approved_by_name as historical_name,r.approved_at,r.operation,r.location_id,l.name as location_name,
        r.bill_id,r.created_bill_id,r.proposed_payload
      from public.rubber_bill_approval_requests r
      join public.locations l on l.id=r.location_id
      left join public.profiles p on p.id=r.approved_by_user_id
      where r.request_status='approved' and r.approved_by_user_id is not null
        and r.approved_at>=first_day::timestamp at time zone 'Asia/Bangkok'
        and r.approved_at<(today+1)::timestamp at time zone 'Asia/Bangkok'
        and private.can_access_location(r.location_id)
    ), filtered as materialized (
      select * from scoped where (p_location_id is null or location_id=p_location_id)
        and (p_date is null or approved_at>=p_date::timestamp at time zone 'Asia/Bangkok'
          and approved_at<(p_date+1)::timestamp at time zone 'Asia/Bangkok')
        and (p_search='' or position(lower(p_search) in lower(current_name||' '||actor_id::text))>0)
    ), people as (
      select actor_id,current_name,count(*) as total,count(*) filter(where operation='create') as creates,
        count(*) filter(where operation='update') as updates,count(*) filter(where operation='delete') as deletes,
        max(approved_at) as latest from filtered group by actor_id,current_name
    ), page_people as (
      select * from people order by total desc,actor_id limit 10 offset (p_page::bigint-1)*10
    ), actor_rows as materialized (
      select * from filtered where actor_id=p_actor and (p_action='all' or operation=p_action)
    ), page_rows as (
      select * from actor_rows order by approved_at desc,id desc limit 10 offset (p_page::bigint-1)*10
    )
    select jsonb_build_object('retentionDays',days,'availableFrom',first_day,'availableTo',today,
      'totalPeople',(select count(*) from people),'totalRows',(select count(*) from actor_rows),
      'totals',jsonb_build_object('all',(select count(*) from filtered),
        'create',(select count(*) from filtered where operation='create'),
        'update',(select count(*) from filtered where operation='update'),
        'delete',(select count(*) from filtered where operation='delete')),
      'actor',case when p_actor is null then null else (select jsonb_build_object('id',actor_id,'name',current_name,
        'total',total,'create',creates,'update',updates,'delete',deletes,'latestAt',latest) from people where actor_id=p_actor) end,
      'people',case when p_actor is null then coalesce((select jsonb_agg(jsonb_build_object('id',actor_id,
        'name',current_name,'total',total,'create',creates,'update',updates,'delete',deletes,'latestAt',latest)
        order by total desc,actor_id) from page_people),'[]'::jsonb) else '[]'::jsonb end,
      'locations',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by name,id)
        from (select distinct location_id as id,location_name as name from scoped) locations),'[]'::jsonb),
      'rows',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'approvedAt',r.approved_at,'operation',r.operation,
        'locationId',r.location_id,'locationName',r.location_name,'actorName',coalesce(r.historical_name,''),
        'billNo',coalesce(b.server_bill_no,b.local_bill_no,r.proposed_payload->>'localBillNo',r.id::text))
        order by r.approved_at desc,r.id desc)
        from page_rows r left join public.rubber_bills b on b.id=coalesce(r.created_bill_id,r.bill_id)), '[]'::jsonb)
    )
  );
end $$;
revoke all on function public.get_rubber_approver_history(integer,uuid,uuid,date,text,text) from public,anon;
grant execute on function public.get_rubber_approver_history(integer,uuid,uuid,date,text,text) to authenticated;
notify pgrst,'reload schema';
