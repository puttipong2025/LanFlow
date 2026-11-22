\set ON_ERROR_STOP on
begin;
create extension if not exists pgtap with schema extensions;
select extensions.plan(10);

select extensions.ok(to_regclass('public.rubber_bill_evidence_reviews') is null,
  'Review decisions are retired');
select extensions.ok(to_regclass('public.rubber_bill_evidence_review_periods') is null,
  'Review periods are retired');
select extensions.ok(to_regclass('private.rubber_bill_evidence_projection') is null,
  'Review projection is retired');
select extensions.is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and
    (p.proname ~ 'rubber_bill_evidence_(review|feed|states|pending|projection)'
     or p.proname ~ 'telegram_evidence|weight_evidence_review|refresh_rubber_evidence')),
  0::bigint, 'Review RPCs, helpers and Telegram scheduler have been removed');
select extensions.is((select count(*) from pg_trigger where not tgisinternal
  and tgname like 'refresh_rubber_evidence_%'), 0::bigint,
  'Business writes no longer refresh review work');
select extensions.is((select count(*) from information_schema.columns
  where table_schema = 'public' and table_name = 'telegram_badge_settings'
    and column_name like 'evidence_%'), 0::bigint,
  'Telegram no longer stores review settings or claims');
select extensions.ok(to_regclass('public.rubber_bill_item_evidence_files') is not null
  and to_regprocedure('public.claim_weight_evidence_completion(uuid,uuid,integer,uuid,integer)') is not null
  and to_regprocedure('public.record_weight_evidence_backup(uuid,uuid,text,uuid,integer,uuid,text,text,text)') is not null
  and to_regprocedure('public.release_weight_evidence_completion(uuid,uuid,integer,uuid)') is not null,
  'Android evidence completion and Drive backup contracts remain');
select extensions.ok(has_function_privilege('authenticated', 'public.save_telegram_badge_config(jsonb)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.save_telegram_badge_config(jsonb)', 'EXECUTE'),
  'Normal Telegram configuration keeps its authenticated boundary');

insert into public.locations (id, name, code, is_active)
values ('e9000000-0000-4000-8000-000000000001', 'Review retirement test', 'PGER', true);
insert into public.profiles (id, phone, name, role, is_active, can_access_super_admin_features)
values ('e9000000-0000-4000-8000-000000000002', '0899100099', 'Review retirement manager', 'admin', true, true);
insert into public.user_locations (user_id, location_id, assigned_by, is_primary)
values ('e9000000-0000-4000-8000-000000000002', 'e9000000-0000-4000-8000-000000000001',
  'e9000000-0000-4000-8000-000000000002', true);
select set_config('request.jwt.claim.sub', 'e9000000-0000-4000-8000-000000000002', true);
select extensions.ok(not (public.get_telegram_badge_config() ?| array['evidenceEnabled', 'evidenceIntervalMinutes'])
  and not exists (select 1 from public.get_actionable_badge_counts() where module_id = 'rubber-evidence'),
  'Current config and composed badges work without review dependencies');
select extensions.ok(not (public.save_telegram_badge_config('{"enabled":false}'::jsonb)
  ?| array['evidenceEnabled', 'evidenceIntervalMinutes']),
  'Normal Telegram settings still save after review columns are removed');

select * from extensions.finish();
rollback;
