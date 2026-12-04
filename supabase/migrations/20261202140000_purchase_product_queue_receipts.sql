-- Product identity must survive admission, correction, retry and history compaction.
-- Keep the existing signatures, actor checks, locks, versions and terminal receipts.
create or replace function public.get_rubber_queue(p_location_id uuid, p_command_id uuid default null,
 p_limit integer default 50, p_before timestamptz default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare rows jsonb; counts jsonb;
begin
  if not private.rubber_actor_location(p_location_id) then raise exception 'FORBIDDEN'; end if;
  if p_command_id is not null then
    select private.rubber_queue_view(j) into rows from private.rubber_queue_jobs j
      where command_id=p_command_id and location_id=p_location_id
        and product_type=(select private.purchase_product());
    return rows;
  end if;
  select coalesce(jsonb_agg(private.rubber_queue_view(j) order by j.accepted_at desc,j.command_id),'[]') into rows
    from (select * from private.rubber_queue_jobs where location_id=p_location_id
      and product_type=(select private.purchase_product())
      and (p_before is null or accepted_at<p_before)
      order by accepted_at desc,command_id limit greatest(1,least(coalesce(p_limit,50),100))) j;
  select jsonb_build_object('pending',count(*) filter(where state in ('queued','retry_wait','paused','correction_required')),
    'attention',count(*) filter(where state in ('paused','correction_required')),
    'oldestAcceptedAt',min(accepted_at) filter(where state<>'done')) into counts
    from private.rubber_queue_jobs where location_id=p_location_id
      and product_type=(select private.purchase_product());
  return jsonb_build_object('rows',rows,'counts',counts);
end $$;

create or replace function public.get_rubber_queue_draft(p_command_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare j private.rubber_queue_jobs;
begin
  select * into j from private.rubber_queue_jobs where command_id=p_command_id
    and product_type=(select private.purchase_product()) and state='correction_required' and action='create';
  if j.command_id is null or not private.rubber_actor_location(j.location_id) then raise exception 'FORBIDDEN'; end if;
  return jsonb_build_object('commandId',j.command_id,'locationId',j.location_id,'clientTempId',j.client_temp_id,
    'actorUserId',j.actor_user_id,'payload',j.payload);
end $$;

create or replace function public.manage_rubber_queue(p_command_id uuid, p_version bigint, p_action text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j private.rubber_queue_jobs;
begin
  select * into j from private.rubber_queue_jobs where command_id=p_command_id
    and product_type=(select private.purchase_product());
  if j.command_id is null or not private.rubber_actor_location(j.location_id) then raise exception 'FORBIDDEN'; end if;
  perform pg_advisory_xact_lock(hashtextextended(j.location_id::text,0));
  select * into j from private.rubber_queue_jobs where command_id=p_command_id for update;
  if j.version<>p_version or j.state='done' then raise exception 'QUEUE_CHANGED'; end if;
  if p_action='retry' and j.state<>'correction_required' then
    update private.rubber_queue_jobs set state='queued',next_attempt_at=clock_timestamp(),version=version+1
      where command_id=p_command_id returning * into j;
  elsif p_action='retire' and private.rubber_actor_manager()
    and not exists(select 1 from auth.users where id=j.actor_user_id) then
    update private.rubber_queue_jobs set state='done',payload=null,retired_by=auth.uid(),completed_at=clock_timestamp(),
      version=version+1,error_code='ACCOUNT_CLOSED',result=jsonb_build_object('status','discarded','commandId',command_id,
        'operation',action,'clientTempId',client_temp_id,'errorCode','ACCOUNT_CLOSED')
      where command_id=p_command_id returning * into j;
  else raise exception 'FORBIDDEN_ACTION'; end if;
  return private.rubber_queue_view(j);
end $$;
