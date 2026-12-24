create table public.receipt_spacing_settings (
  singleton boolean primary key default true check (singleton),
  spacing_mm integer not null default 40 check (spacing_mm between 10 and 50),
  revision integer not null default 0 check (revision >= 0),
  updated_at timestamptz not null default now()
);
insert into public.receipt_spacing_settings(singleton) values(true);
alter table public.receipt_spacing_settings enable row level security;
revoke all on public.receipt_spacing_settings from public, anon, authenticated;

create function public.get_receipt_spacing() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if not private.is_active_user() then raise exception using errcode='42501', message='FORBIDDEN'; end if;
  return (select jsonb_build_object('spacingMm',spacing_mm,'revision',revision)
    from public.receipt_spacing_settings where singleton);
end $$;
create function public.save_receipt_spacing(p_spacing_mm numeric,p_revision numeric) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result public.receipt_spacing_settings;
begin
  if not private.is_active_user() or not private.can_access_super_admin_features() then
    raise exception using errcode='42501',message='FORBIDDEN';
  end if;
  if p_spacing_mm is null or p_spacing_mm not between 10 and 50 or trunc(p_spacing_mm)<>p_spacing_mm
    or p_revision is null or p_revision not between 0 and 2147483646 or trunc(p_revision)<>p_revision then
    raise exception using errcode='22023',message='RECEIPT_SPACING_INVALID';
  end if;
  update public.receipt_spacing_settings set spacing_mm=p_spacing_mm::integer,
    revision=revision+1,updated_at=clock_timestamp()
    where singleton and revision=p_revision returning * into result;
  if not found then raise exception using errcode='40001',message='RECEIPT_SPACING_CONFLICT'; end if;
  return jsonb_build_object('spacingMm',result.spacing_mm,'revision',result.revision);
end $$;
revoke all on function public.get_receipt_spacing() from public,anon;
revoke all on function public.save_receipt_spacing(numeric,numeric) from public,anon;
grant execute on function public.get_receipt_spacing() to authenticated;
grant execute on function public.save_receipt_spacing(numeric,numeric) to authenticated;

create or replace function private.valid_fsc_notice(n jsonb) returns boolean
language sql immutable set search_path = '' as $$
  -- Match the whitespace that String.trim() removes on the receipt and settings routes.
  with trim_chars(chars) as (
    values (U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
  )
  select coalesce(jsonb_typeof(n) = 'object' and
    (select bool_and(coalesce(jsonb_typeof(n->k) = 'string' and length(btrim(n->>k, chars)) between 0 and lim, false))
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
