-- bool_and ignores NULL inputs. Every required notice field must pass on its own.
create or replace function private.valid_fsc_notice(n jsonb) returns boolean
language sql immutable set search_path='' as $$
 select coalesce(jsonb_typeof(n)='object' and
   (select bool_and(coalesce(jsonb_typeof(n->k)='string' and length(btrim(n->>k)) between 1 and lim,false))
    from (values ('headline',120),('intro',120),('documents',1800),('note',200),('deadline',160)) as fields(k,lim)),false)
$$;
revoke all on function private.valid_fsc_notice(jsonb) from public,anon,authenticated;
