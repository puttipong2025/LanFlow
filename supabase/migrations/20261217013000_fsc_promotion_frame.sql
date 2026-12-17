-- Optional promotion settings travel with the existing notice and bill snapshot.
create or replace function private.valid_fsc_notice(n jsonb) returns boolean
language sql immutable set search_path='' as $$
 select coalesce(jsonb_typeof(n)='object' and
   (select bool_and(coalesce(jsonb_typeof(n->k)='string' and length(btrim(n->>k)) between 1 and lim,false))
    from (values ('headline',120),('intro',120),('documents',1800),('note',200),('deadline',160)) as fields(k,lim))
   and (not (n ? 'promotion') or coalesce(
     jsonb_typeof(n->'promotion')='object'
     and n#>>'{promotion,mode}' in ('calculate','text','hidden')
     and jsonb_typeof(n#>'{promotion,text}')='string'
     and length(n#>>'{promotion,text}')<=500
     and (n#>>'{promotion,mode}'<>'text' or length(btrim(n#>>'{promotion,text}'))>0),false)),false)
$$;
revoke all on function private.valid_fsc_notice(jsonb) from public,anon,authenticated;
