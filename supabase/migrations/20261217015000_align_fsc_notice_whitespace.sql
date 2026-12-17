create or replace function private.valid_fsc_notice(n jsonb) returns boolean
language sql immutable set search_path = '' as $$
  -- Match the whitespace that String.trim() removes on the receipt and settings routes.
  with trim_chars(chars) as (
    values (U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
  )
  select coalesce(jsonb_typeof(n) = 'object' and
    (select bool_and(coalesce(jsonb_typeof(n->k) = 'string' and length(btrim(n->>k, chars)) between 1 and lim, false))
      from (values ('headline',120),('intro',120),('documents',1800),('note',200),('deadline',160)) as fields(k,lim))
    and (not (n ? 'promotion') or coalesce(
      jsonb_typeof(n->'promotion') = 'object'
      and n#>>'{promotion,mode}' in ('calculate','text','hidden')
      and jsonb_typeof(n#>'{promotion,text}') = 'string'
      and length(n#>>'{promotion,text}') <= 500
      and (n#>>'{promotion,mode}' <> 'text' or length(btrim(n#>>'{promotion,text}', chars)) > 0), false)), false)
  from trim_chars;
$$;
revoke all on function private.valid_fsc_notice(jsonb) from public, anon, authenticated;
